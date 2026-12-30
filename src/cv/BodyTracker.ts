import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { OneEuroFilter } from './OneEuroFilter';

const LOCAL_MEDIAPIPE_WASM_URL = '/mediapipe/wasm';
const LOCAL_FACE_MODEL_URL = '/mediapipe/face_landmarker.task';
const CDN_MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const CDN_FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export interface HeadBaseline {
  yaw: number;
  pitch: number;
  roll: number;
  tx: number;
  ty: number;
  tz: number;
  isCalibrated: boolean;
}

export interface BodyGyroPose {
  detected: boolean;
  leanX: number; // [-1..1], + = leaning right
  heightY: number; // [-1..1], + = rising up, - = dipping down
  leanZ: number; // [-1..1], + = leaning closer to hoop
  turnYawRad: number; // Three.js +Y yaw (+ = looking left, - = looking right)
  lookPitchRad: number; // Three.js +X pitch (+ = looking up, - = looking down)
  tiltRollRad: number; // Three.js +Z roll (- = tilting right, + = tilting left)
  timestampMs: number;
}

export const NEUTRAL_BODY_POSE: BodyGyroPose = {
  detected: false,
  leanX: 0,
  heightY: 0,
  leanZ: 0,
  turnYawRad: 0,
  lookPitchRad: 0,
  tiltRollRad: 0,
  timestampMs: 0,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function applyDeadzone(v: number, dz: number): number {
  if (Math.abs(v) <= dz) return 0;
  return (v < 0 ? -1 : 1) * ((Math.abs(v) - dz) / (1 - dz));
}

/**
 * Extracts exact 6-DOF head gyro rotation & translation from MediaPipe FaceLandmarker's
 * column-major 4x4 facialTransformationMatrix (OpenGL / Three.js camera-space convention).
 */
export function extractHeadGyroFromMatrix(
  m: ArrayLike<number>,
  baseline: HeadBaseline,
  mirrorX = true,
): {
  pose: Omit<BodyGyroPose, 'timestampMs'>;
  rawSnapshot: HeadBaseline;
} | null {
  if (!m || m.length < 16) return null;

  // Auto-handle column-major (tz at m[14]) vs row-major (tz at m[11]) MediaPipe matrix layouts
  const isRowMajor = Math.abs(m[11]) > Math.abs(m[14]) + 0.5;
  const fx = isRowMajor ? m[2] : m[8];
  const fy = isRowMajor ? m[6] : m[9];
  const fz = Math.max(0.05, Math.abs(m[10]));
  const ux = isRowMajor ? m[1] : m[4];
  const uy = Math.max(0.05, m[5]);
  const tx = isRowMajor ? m[3] : m[12];
  const ty = isRowMajor ? m[7] : m[13];
  const tz = isRowMajor ? m[11] : m[14];

  const signX = mirrorX ? 1 : -1;
  // Turn LEFT -> fx > 0 -> Three.js +Y yaw; Look UP -> fy > 0 -> Three.js +X pitch; Tilt RIGHT -> ux < 0 -> Three.js -Z roll
  const rawYaw = signX * Math.atan2(fx, fz);
  const rawPitch = Math.atan2(fy, Math.hypot(fx, fz));
  const rawRoll = signX * Math.atan2(ux, uy);

  const rawSnapshot: HeadBaseline = {
    yaw: rawYaw,
    pitch: rawPitch,
    roll: rawRoll,
    tx,
    ty,
    tz,
    isCalibrated: true,
  };
  const ref = baseline.isCalibrated ? baseline : rawSnapshot;

  // Amplify comfortable monitor-facing head turns (~18 deg neck turn => ~28 deg smooth arena look)
  const dYaw = applyDeadzone(clamp((rawYaw - ref.yaw) * 1.55, -0.75, 0.75), 0.025);
  const dPitch = applyDeadzone(clamp((rawPitch - ref.pitch) * 1.35, -0.46, 0.52), 0.025);
  const dRoll = applyDeadzone(clamp((rawRoll - ref.roll) * 0.4, -0.14, 0.14), 0.02);

  // Translation in cm (raw +X is viewer's left in selfie mirror, so negate tx for leanRight +X)
  const leanX = applyDeadzone(clamp((-signX * (tx - ref.tx)) / 14, -1, 1), 0.06);
  const heightY = applyDeadzone(clamp((ty - ref.ty) / 12, -1, 1), 0.06);
  const leanZ = applyDeadzone(clamp((tz - ref.tz) / 16, -1, 1), 0.08);

  return {
    pose: {
      detected: true,
      leanX,
      heightY,
      leanZ,
      turnYawRad: dYaw,
      lookPitchRad: dPitch,
      tiltRollRad: dRoll,
    },
    rawSnapshot,
  };
}

/**
 * True 6-DOF webcam Head Gyro Tracker powered by MediaPipe FaceLandmarker's
 * 3D facial transformation matrix (3.7MB local model, works cleanly up close on laptops).
 */
export class BodyTracker {
  private landmarker: FaceLandmarker | null = null;
  private isReady = false;
  private isInitializing = false;
  private mirrorX = true;
  private lastDetectMs = 0;
  private lastSeenMs = -10000;

  private baseline: HeadBaseline = {
    yaw: 0,
    pitch: 0,
    roll: 0,
    tx: 0,
    ty: 0,
    tz: -55,
    isCalibrated: false,
  };
  private latestRawSnapshot: HeadBaseline | null = null;
  private latestPose: BodyGyroPose = { ...NEUTRAL_BODY_POSE };

  private readonly fLeanX = new OneEuroFilter(1.2, 0.05);
  private readonly fHeightY = new OneEuroFilter(1.2, 0.05);
  private readonly fLeanZ = new OneEuroFilter(1.0, 0.04);
  private readonly fYaw = new OneEuroFilter(1.5, 0.08);
  private readonly fPitch = new OneEuroFilter(1.4, 0.07);
  private readonly fRoll = new OneEuroFilter(1.1, 0.04);

  public setMirrorX(mirror: boolean): void {
    if (this.mirrorX !== mirror) {
      this.mirrorX = mirror;
      this.recenter();
    }
  }

  public recenter(): void {
    if (this.latestRawSnapshot) {
      this.baseline = { ...this.latestRawSnapshot, isCalibrated: true };
    } else {
      this.baseline.isCalibrated = false;
    }
    this.fLeanX.reset();
    this.fHeightY.reset();
    this.fLeanZ.reset();
    this.fYaw.reset();
    this.fPitch.reset();
    this.fRoll.reset();
  }

  public getIsReady(): boolean {
    return this.isReady;
  }

  public getLatestPose(): BodyGyroPose {
    return this.latestPose;
  }

  public async initialize(): Promise<void> {
    if (this.isReady || this.isInitializing) return;
    this.isInitializing = true;

    try {
      let vision;
      let modelPath = LOCAL_FACE_MODEL_URL;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_MEDIAPIPE_WASM_URL);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_MEDIAPIPE_WASM_URL);
        modelPath = CDN_FACE_MODEL_URL;
      }

      const createFace = async (assetPath: string, delegate: 'GPU' | 'CPU') =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: assetPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFacialTransformationMatrixes: true,
          outputFaceBlendshapes: false,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });

      try {
        this.landmarker = await createFace(modelPath, 'GPU');
      } catch {
        try {
          this.landmarker = await createFace(modelPath, 'CPU');
        } catch {
          this.landmarker = await createFace(CDN_FACE_MODEL_URL, 'CPU');
        }
      }

      this.isReady = true;
    } catch {
      this.isReady = false;
    } finally {
      this.isInitializing = false;
    }
  }

  /** Runs at ~6Hz (160ms interval) while dribbling — camera lerps smoothly at 60fps with minimal GPU stalls. */
  public detect(video: HTMLVideoElement, nowMs: number = performance.now()): BodyGyroPose {
    if (!this.landmarker || !this.isReady) {
      return this.latestPose;
    }
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return this.latestPose;
    }

    if (nowMs - this.lastDetectMs < 155) {
      return this.latestPose;
    }
    this.lastDetectMs = nowMs;

    const result = this.landmarker.detectForVideo(video, nowMs);
    const matData = result.facialTransformationMatrixes?.[0]?.data;

    if (matData && matData.length >= 16) {
      const computed = extractHeadGyroFromMatrix(matData, this.baseline, this.mirrorX);
      if (computed) {
        this.latestRawSnapshot = computed.rawSnapshot;

        if (!this.baseline.isCalibrated) {
          this.baseline = { ...computed.rawSnapshot, isCalibrated: true };
        }

        const tSec = nowMs / 1000;
        this.latestPose = {
          detected: true,
          leanX: this.fLeanX.filter(computed.pose.leanX, tSec),
          heightY: this.fHeightY.filter(computed.pose.heightY, tSec),
          leanZ: this.fLeanZ.filter(computed.pose.leanZ, tSec),
          turnYawRad: this.fYaw.filter(computed.pose.turnYawRad, tSec),
          lookPitchRad: this.fPitch.filter(computed.pose.lookPitchRad, tSec),
          tiltRollRad: this.fRoll.filter(computed.pose.tiltRollRad, tSec),
          timestampMs: nowMs,
        };
        this.lastSeenMs = nowMs;
        return this.latestPose;
      }
    }

    if (nowMs - this.lastSeenMs > 450) {
      this.latestPose = {
        detected: false,
        leanX: this.latestPose.leanX * 0.88,
        heightY: this.latestPose.heightY * 0.88,
        leanZ: this.latestPose.leanZ * 0.88,
        turnYawRad: this.latestPose.turnYawRad * 0.88,
        lookPitchRad: this.latestPose.lookPitchRad * 0.88,
        tiltRollRad: this.latestPose.tiltRollRad * 0.88,
        timestampMs: nowMs,
      };
    }

    return this.latestPose;
  }

  public dispose(): void {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.isReady = false;
    this.latestPose = { ...NEUTRAL_BODY_POSE };
  }
}
