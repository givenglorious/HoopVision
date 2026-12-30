import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { HandFilterBank } from './OneEuroFilter';
import type {
  HandLandmark,
  HandSide,
  HandTrackingFrame,
  TrackedHand,
  TrackerStatus,
  Vec2,
} from './types';

const LOCAL_MEDIAPIPE_WASM_URL = '/mediapipe/wasm';
const LOCAL_HAND_LANDMARKER_MODEL_URL = '/mediapipe/hand_landmarker.task';
const CDN_MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const CDN_HAND_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const PALM_INDICES = [0, 5, 9, 13, 17] as const;
const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;
// Keep a dropped hand alive briefly during motion-blur / edge-on shooting grip occlusion
const DROPOUT_PERSIST_MS = 280;

export function computeHandMetrics(
  rawLandmarks: ReadonlyArray<{ x: number; y: number; z: number }>,
  mirrorX = true,
): {
  landmarks: HandLandmark[];
  palmCenter: Vec2;
  wrist: Vec2;
  scale: number;
  openness: number;
  fingerUpRatio: number;
} {
  const landmarks: HandLandmark[] = rawLandmarks.map((lm) => ({
    x: mirrorX ? 1 - lm.x : lm.x,
    y: lm.y,
    z: lm.z,
  }));

  let px = 0;
  let py = 0;
  for (const idx of PALM_INDICES) {
    px += landmarks[idx].x;
    py += landmarks[idx].y;
  }
  const palmCenter: Vec2 = {
    x: px / PALM_INDICES.length,
    y: py / PALM_INDICES.length,
  };

  const wrist: Vec2 = { x: landmarks[0].x, y: landmarks[0].y };
  const middleMcp = landmarks[9];
  const scale = Math.max(
    0.02,
    Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y),
  );

  let tipDistSum = 0;
  for (const idx of FINGERTIP_INDICES) {
    const tip = landmarks[idx];
    tipDistSum += Math.hypot(tip.x - palmCenter.x, tip.y - palmCenter.y);
  }
  const avgTipRatio = tipDistSum / FINGERTIP_INDICES.length / scale;
  const openness = Math.max(0, Math.min(1, (avgTipRatio - 0.55) / 0.9));

  // Shooting fingers (index 8, middle 12, ring 16) posture relative to knuckles (5, 9, 13):
  // Combines 2D vertical drop AND 3D forward Z-pitch toward the webcam so gooseneck flicks
  // register cleanly even on low-angle laptop webcams where fingertips snap toward the lens!
  const mcpMidY = (landmarks[5].y + landmarks[9].y + landmarks[13].y) / 3;
  const tipMidY = (landmarks[8].y + landmarks[12].y + landmarks[16].y) / 3;
  const mcpMidZ = (landmarks[5].z + landmarks[9].z + landmarks[13].z) / 3;
  const tipMidZ = (landmarks[8].z + landmarks[12].z + landmarks[16].z) / 3;
  const zForwardSnap = Math.max(0, mcpMidZ - tipMidZ - scale * 0.12) * 1.15;
  const fingerUpRatio = Math.max(
    -1.6,
    Math.min(1.8, (mcpMidY - tipMidY - zForwardSnap) / scale),
  );

  return { landmarks, palmCenter, wrist, scale, openness, fingerUpRatio };
}

export function smoothHand(
  prev: TrackedHand | null,
  next: TrackedHand,
  alpha = 0.52,
): TrackedHand {
  if (!prev) return next;
  const inv = 1 - alpha;
  const landmarks: HandLandmark[] = next.landmarks.map((lm, i) => {
    const p = prev.landmarks[i] ?? lm;
    return {
      x: p.x * inv + lm.x * alpha,
      y: p.y * inv + lm.y * alpha,
      z: p.z * inv + lm.z * alpha,
    };
  });

  return {
    ...next,
    landmarks,
    palmCenter: {
      x: prev.palmCenter.x * inv + next.palmCenter.x * alpha,
      y: prev.palmCenter.y * inv + next.palmCenter.y * alpha,
    },
    wrist: {
      x: prev.wrist.x * inv + next.wrist.x * alpha,
      y: prev.wrist.y * inv + next.wrist.y * alpha,
    },
    scale: prev.scale * inv + next.scale * alpha,
    openness: prev.openness * inv + next.openness * alpha,
  };
}

export function resolveMirroredHandSide(
  categoryName: string | undefined,
  mirrorX = true,
): HandSide {
  const isRight = categoryName === 'Right';
  if (mirrorX) {
    return isRight ? 'Right' : 'Left';
  }
  return isRight ? 'Left' : 'Right';
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private status: TrackerStatus = 'idle';
  private errorMessage: string | null = null;
  private lastVideoTime = -1;
  private prevLeft: TrackedHand | null = null;
  private prevRight: TrackedHand | null = null;
  private lastLeftSeenMs = -10000;
  private lastRightSeenMs = -10000;
  private readonly leftFilter = new HandFilterBank();
  private readonly rightFilter = new HandFilterBank();
  private lastFrameTs = 0;
  private lastDetectCostMs = 8;
  private smoothedFps = 0;
  private mirrorX = true;

  public setMirrorX(mirror: boolean): void {
    if (this.mirrorX !== mirror) {
      this.mirrorX = mirror;
      this.prevLeft = null;
      this.prevRight = null;
      this.leftFilter.reset();
      this.rightFilter.reset();
    }
  }

  public getMirrorX(): boolean {
    return this.mirrorX;
  }

  public getStatus(): TrackerStatus {
    return this.status;
  }

  public getErrorMessage(): string | null {
    return this.errorMessage;
  }

  public async initialize(): Promise<void> {
    if (this.landmarker && this.status === 'ready') return;
    this.status = 'loading_model';
    this.errorMessage = null;

    try {
      let vision;
      let modelPath = LOCAL_HAND_LANDMARKER_MODEL_URL;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_MEDIAPIPE_WASM_URL);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_MEDIAPIPE_WASM_URL);
        modelPath = CDN_HAND_LANDMARKER_MODEL_URL;
      }

      const createWithOptions = async (assetPath: string, delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: assetPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.22,
          minHandPresenceConfidence: 0.22,
          minTrackingConfidence: 0.25,
        });

      try {
        this.landmarker = await createWithOptions(modelPath, 'GPU');
      } catch {
        try {
          this.landmarker = await createWithOptions(modelPath, 'CPU');
        } catch {
          this.landmarker = await createWithOptions(CDN_HAND_LANDMARKER_MODEL_URL, 'CPU');
        }
      }

      this.status = 'ready';
    } catch (err) {
      this.status = 'error';
      this.errorMessage =
        err instanceof Error
          ? err.message
          : 'Failed to load MediaPipe Hand Landmarker model.';
      throw new Error(this.errorMessage);
    }
  }

  private applyFilter(
    hand: TrackedHand,
    prev: TrackedHand | null,
    filter: HandFilterBank,
    nowMs: number,
  ): TrackedHand {
    const filtered = filter.filterMetrics(
      hand.palmCenter.x,
      hand.palmCenter.y,
      hand.wrist.x,
      hand.wrist.y,
      hand.scale,
      hand.openness,
      hand.fingerUpRatio ?? 0.8,
      nowMs,
    );

    // Lightly smooth skeleton landmarks for crisp radar rendering
    const alpha = 0.58;
    const landmarks: HandLandmark[] = prev
      ? hand.landmarks.map((lm, i) => {
          const p = prev.landmarks[i] ?? lm;
          return {
            x: p.x * (1 - alpha) + lm.x * alpha,
            y: p.y * (1 - alpha) + lm.y * alpha,
            z: p.z * (1 - alpha) + lm.z * alpha,
          };
        })
      : hand.landmarks;

    return {
      ...hand,
      landmarks,
      palmCenter: filtered.palmCenter,
      wrist: filtered.wrist,
      scale: filtered.scale,
      openness: filtered.openness,
      fingerUpRatio: filtered.fingerUpRatio,
    };
  }

  public detect(
    video: HTMLVideoElement,
    nowMs: number = performance.now(),
  ): HandTrackingFrame | null {
    if (!this.landmarker || this.status !== 'ready') return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    if (video.currentTime === this.lastVideoTime) {
      return null;
    }
    // Self-tuning FPS-first adaptive cadence:
    // - Hands visible: ~18-21Hz (48ms floor, scales with hardware detect cost to keep Three.js near 60 FPS!)
    // - Idle (0 hands): ~11-12Hz (85ms) -> responsive hand pickup while leaving main thread wide open
    const hadHands = Boolean(this.prevLeft || this.prevRight);
    const minGapMs = hadHands
      ? Math.max(48, Math.min(82, this.lastDetectCostMs * 2.6))
      : Math.max(85, Math.min(140, this.lastDetectCostMs * 3.4));
    if (this.lastFrameTs > 0 && nowMs - this.lastFrameTs < minGapMs) {
      return null;
    }
    this.lastVideoTime = video.currentTime;

    const rawGapMs = this.lastFrameTs > 0 ? nowMs - this.lastFrameTs : 44;
    // Reset stale One-Euro filters after ball-flight CV pause or tab switch (>350ms gap)
    // so resuming hand tracking never injects a fake velocity/derivative spike on frame 1.
    if (this.lastFrameTs > 0 && rawGapMs > 350) {
      this.prevLeft = null;
      this.prevRight = null;
      this.leftFilter.reset();
      this.rightFilter.reset();
    }
    const dtMs = this.lastFrameTs > 0 ? Math.max(1, Math.min(200, rawGapMs)) : 44;
    this.lastFrameTs = nowMs;
    const instantFps = 1000 / dtMs;
    this.smoothedFps =
      this.smoothedFps === 0 ? instantFps : this.smoothedFps * 0.85 + instantFps * 0.15;

    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(video, nowMs);
    const costMs = performance.now() - t0;
    this.lastDetectCostMs = this.lastDetectCostMs * 0.75 + costMs * 0.25;
    const rawHands: TrackedHand[] = [];

    const count = result.landmarks?.length ?? 0;
    for (let i = 0; i < count; i++) {
      const lms: NormalizedLandmark[] = result.landmarks[i];
      if (!lms || lms.length < 21) continue;

      const handednessEntry = result.handedness?.[i]?.[0];
      const side = resolveMirroredHandSide(handednessEntry?.categoryName, this.mirrorX);
      const confidence = handednessEntry?.score ?? 0.7;
      const metrics = computeHandMetrics(lms, this.mirrorX);

      rawHands.push({
        side,
        landmarks: metrics.landmarks,
        palmCenter: metrics.palmCenter,
        wrist: metrics.wrist,
        scale: metrics.scale,
        openness: metrics.openness,
        fingerUpRatio: metrics.fingerUpRatio,
        confidence,
        timestampMs: nowMs,
      });
    }

    let rawLeft: TrackedHand | null = null;
    let rawRight: TrackedHand | null = null;

    if (rawHands.length === 2) {
      // Spatial ordering guarantees left-side hand is ALWAYS Left and right-side hand is ALWAYS Right
      const sorted = [...rawHands].sort((a, b) => a.palmCenter.x - b.palmCenter.x);
      rawLeft = { ...sorted[0], side: 'Left' };
      rawRight = { ...sorted[1], side: 'Right' };
    } else if (rawHands.length === 1) {
      const single = rawHands[0];
      // Hysteresis matching: if we recently saw both hands, match to whichever previous palm is closer
      const recentLeft = this.prevLeft && nowMs - this.lastLeftSeenMs < 650 ? this.prevLeft : null;
      const recentRight =
        this.prevRight && nowMs - this.lastRightSeenMs < 650 ? this.prevRight : null;

      if (recentLeft && recentRight) {
        const dL = Math.hypot(
          single.palmCenter.x - recentLeft.palmCenter.x,
          single.palmCenter.y - recentLeft.palmCenter.y,
        );
        const dR = Math.hypot(
          single.palmCenter.x - recentRight.palmCenter.x,
          single.palmCenter.y - recentRight.palmCenter.y,
        );
        if (dL < dR) {
          rawLeft = { ...single, side: 'Left' };
        } else {
          rawRight = { ...single, side: 'Right' };
        }
      } else if (single.side === 'Left') {
        rawLeft = single;
      } else {
        rawRight = single;
      }
    }

    // Apply One-Euro filter + brief dropout persistence so 1-3 frame glitches don't destabilize hands
    let finalLeft: TrackedHand | null = null;
    if (rawLeft) {
      finalLeft = this.applyFilter(rawLeft, this.prevLeft, this.leftFilter, nowMs);
      this.prevLeft = finalLeft;
      this.lastLeftSeenMs = nowMs;
    } else if (this.prevLeft && nowMs - this.lastLeftSeenMs <= DROPOUT_PERSIST_MS) {
      finalLeft = { ...this.prevLeft, timestampMs: nowMs, confidence: this.prevLeft.confidence * 0.85 };
    } else {
      this.prevLeft = null;
      this.leftFilter.reset();
    }

    let finalRight: TrackedHand | null = null;
    if (rawRight) {
      finalRight = this.applyFilter(rawRight, this.prevRight, this.rightFilter, nowMs);
      this.prevRight = finalRight;
      this.lastRightSeenMs = nowMs;
    } else if (this.prevRight && nowMs - this.lastRightSeenMs <= DROPOUT_PERSIST_MS) {
      finalRight = {
        ...this.prevRight,
        timestampMs: nowMs,
        confidence: this.prevRight.confidence * 0.85,
      };
    } else {
      this.prevRight = null;
      this.rightFilter.reset();
    }

    const handCount = ((finalLeft ? 1 : 0) + (finalRight ? 1 : 0)) as 0 | 1 | 2;

    return {
      left: finalLeft,
      right: finalRight,
      handCount,
      timestampMs: nowMs,
      fps: Math.round(this.smoothedFps),
    };
  }

  public dispose(): void {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.prevLeft = null;
    this.prevRight = null;
    this.leftFilter.reset();
    this.rightFilter.reset();
    this.lastVideoTime = -1;
    this.status = 'idle';
  }
}
