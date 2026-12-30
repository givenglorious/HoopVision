export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type HandSide = 'Left' | 'Right';

export interface HandLandmark {
  x: number; // Mirrored normalized [0..1] (0 = player's left, 1 = player's right)
  y: number; // Normalized [0..1] (0 = top, 1 = bottom)
  z: number; // Relative depth from MediaPipe
}

export interface TrackedHand {
  side: HandSide;
  landmarks: HandLandmark[]; // 21 MediaPipe landmarks (mirrored x)
  palmCenter: Vec2; // Smoothed palm centroid in mirrored normalized [0..1]
  wrist: Vec2;
  scale: number; // Wrist-to-middle-MCP distance (depth proxy)
  openness: number; // 0 (closed fist) .. 1 (open palm)
  fingerUpRatio?: number; // (mcpY - tipY)/scale: high (+0.6..+1.3) when cocked/aiming, drops sharply on gooseneck wrist flick
  confidence: number;
  timestampMs: number;
}

export interface HandTrackingFrame {
  left: TrackedHand | null;
  right: TrackedHand | null;
  handCount: 0 | 1 | 2;
  timestampMs: number;
  fps: number;
}

export interface CalibrationProfile {
  centerX: number; // Neutral midpoint X between both hands [0..1]
  centerY: number; // Neutral midpoint Y at comfortable chest holding level [0..1]
  baselineSpan: number; // Neutral distance between palms
  baselineScale: number; // Neutral average hand scale (depth baseline)
  isCalibrated: boolean;
}

export type WebcamStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'error';

export type WebcamErrorCode =
  | 'PERMISSION_DENIED'
  | 'NO_CAMERA'
  | 'CAMERA_IN_USE'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface WebcamError {
  code: WebcamErrorCode;
  message: string;
  hint: string;
}

export type TrackerStatus =
  | 'idle'
  | 'loading_model'
  | 'ready'
  | 'error';

export type GestureState =
  | 'WAITING_FOR_HANDS'
  | 'HOLDING'
  | 'AIMING'
  | 'SHOOTING'
  | 'COOLDOWN'
  | 'RESET';

export interface ShotImpulse {
  shotId: number;
  releasePosition: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  powerNormalized: number; // 0..1
  releaseQuality?: number; // 0..100 shot timing + aim perfection score
  isGreenRelease?: boolean; // True when releaseQuality >= 88 (perfect / near-100 green release)
  aimYawDeg: number;
  launchPitchDeg: number;
}

export interface GestureOutput {
  state: GestureState;
  aimOffset: Vec2; // Calibrated normalized offset: x in [-1, 1], y in [-1, 1] (up positive)
  targetX: number; // Exact horizontal target X on the hoop plane (meters) — 1-to-1 with AimGuide
  depthOffset: number; // Forward push proxy
  livePower: number; // 0..1 live upward momentum or charge indicator
  lastShotPower: number; // 0..1 locked power of last shot
  upwardVelocity: number; // Measured normalized units/sec upward
  forwardPushVelocity: number; // Measured normalized forward extension speed
  wristSnapProgress?: number; // 0 (cocked aiming set-point) .. 1 (snapped gooseneck follow-through)
  shootingSide: HandSide; // Locked dominant shooting hand
  cooldownProgress: number; // 0..1
  resetProgress: number; // 0..1
  triggeredShot: ShotImpulse | null;
  handsCenter3D: Vec3; // World-space target for holding hands & ball
  handSpanWorld: number; // Distance between virtual hands in meters
}

export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1], [1, 2], [2, 3], [3, 4],
  // Index
  [0, 5], [5, 6], [6, 7], [7, 8],
  // Middle
  [0, 9], [9, 10], [10, 11], [11, 12],
  // Ring
  [0, 13], [13, 14], [14, 15], [15, 16],
  // Pinky
  [0, 17], [17, 18], [18, 19], [19, 20],
  // Palm bridge
  [5, 9], [9, 13], [13, 17],
];
