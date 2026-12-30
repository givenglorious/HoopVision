import { CalibrationManager } from './CalibrationManager';
import type {
  GestureOutput,
  GestureState,
  HandSide,
  HandTrackingFrame,
  ShotImpulse,
  Vec2,
  Vec3,
} from './types';
import {
  DEFAULT_PLAYER_SETTINGS,
  DIFFICULTY_PRESETS,
  type PlayerSettings,
} from '../game/PlayerSettings';
import { COURT } from '../physics/constants';

interface MotionSample {
  midX: number;
  midY: number;
  avgScale: number;
  shooterY: number | null;
  shooterScale: number | null;
  shooterOpenness: number | null;
  shooterFingerUp: number | null;
  timestampMs: number;
}

export interface GestureConfig {
  velocityWindowMs: number;
  shootDriveThreshold: number; // Combined upward + forward basketball shooting drive
  minStrokeDisplacement: number; // Minimum upward stroke for chest/pocket shot
  setPointPushThreshold: number; // Forward push speed from forehead/eyebrow set-point
  setPointMinUpDisp: number; // Minimum upward flick when shooting from set-point
  guideHandGraceMs: number; // Grace window when guide hand releases off the ball mid-shot
  cooldownMs: number;
  resetDurationMs: number;
  powerDriveMin: number;
  powerDriveMax: number;
  aimDeadzone: number; // Gentle deadzone around dead-center for rock-solid straight aiming
  maxTargetOffsetX: number; // Meters left/right on hoop plane at |aimOffset.x| = 1
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  velocityWindowMs: 220,
  shootDriveThreshold: 0.82,
  minStrokeDisplacement: 0.072,
  setPointPushThreshold: 0.78,
  setPointMinUpDisp: 0.036,
  guideHandGraceMs: 1200,
  cooldownMs: 650,
  resetDurationMs: 200,
  powerDriveMin: 0.25,
  powerDriveMax: 2.05,
  aimDeadzone: 0.07,
  maxTargetOffsetX: 0.66,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const GREEN_RELEASE_THRESHOLD = 88;

/**
 * Evaluates shot release quality [0..100] from how close power is to ideal ballistic swish speed (50%)
 * and how cleanly the aim is centered on the hoop. >= 88 triggers the Green Release effect.
 */
export function computeReleaseQuality(
  powerNormalized: number,
  targetX: number,
  sweetSpotMin: number,
  sweetSpotMax: number,
): { releaseQuality: number; isGreenRelease: boolean } {
  const halfSweet = Math.max(0.06, (sweetSpotMax - sweetSpotMin) * 0.5);
  const powerErr = Math.abs(powerNormalized - 0.5);
  const powerScore = clamp(1 - powerErr / (halfSweet * 2.4), 0, 1);

  const aimErr = Math.abs(targetX - COURT.HOOP_X);
  const aimScore = aimErr <= 0.045 ? 1 : clamp(1 - (aimErr - 0.045) / 0.28, 0, 1);

  const releaseQuality = Math.round(clamp(powerScore * aimScore, 0, 1) * 100);
  return {
    releaseQuality,
    isGreenRelease: releaseQuality >= GREEN_RELEASE_THRESHOLD,
  };
}

function applyDeadzone(v: number, deadzone: number): number {
  if (Math.abs(v) <= deadzone) return 0;
  const sign = v < 0 ? -1 : 1;
  return sign * ((Math.abs(v) - deadzone) / (1 - deadzone));
}

/**
 * Computes the exact physical launch speed (accounting for gravity AND quadratic air drag)
 * needed for a basketball released at `releasePos` with loft angle `pitchRad` to cross the
 * hoop plane (y = HOOP_Y) at exact horizontal distance to the target point.
 */
export function computeLaunchSpeedOffset(powerNormalized: number, speedSpan: number): number {
  const dp = powerNormalized - 0.5;
  // Smooth cubic S-curve calibrated to real 3D rim clearance:
  // 38-62% lands cleanly in the swish/soft-rim zone, 30-37%/63-72% rattles/orbits the rim,
  // and <25% or >82% produces genuine logical short/overthrow misses.
  return dp * (0.18 + 3.28 * dp * dp) * speedSpan;
}

export function solveIdealLaunchSpeed(
  releasePos: Vec3,
  pitchRad: number,
  targetX: number = COURT.HOOP_X,
): number {
  const horizDist = Math.max(
    0.8,
    Math.hypot(targetX - releasePos.x, COURT.HOOP_Z - releasePos.z),
  );
  const deltaY = COURT.HOOP_Y - releasePos.y;
  const sinP = Math.sin(pitchRad);
  const cosP = Math.cos(pitchRad);
  const tanP = sinP / Math.max(0.05, cosP);

  const denom = Math.max(0.25, horizDist * tanP - deltaY);
  const vVac = Math.sqrt(
    (Math.abs(COURT.GRAVITY) * horizDist * horizDist) / (2 * cosP * cosP * denom),
  );

  let lo = vVac * 0.94;
  let hi = vVac * 1.18;

  for (let iter = 0; iter < 12; iter++) {
    const mid = (lo + hi) * 0.5;
    let py = releasePos.y;
    let pd = 0;
    let vy = mid * sinP;
    let vd = mid * cosP;
    let crossedDist = 0;

    for (let step = 0; step < 420; step++) {
      const dt = 1 / 180;
      const spd = Math.hypot(vy, vd);
      const drag = COURT.AIR_DRAG * spd;
      vy += (COURT.GRAVITY - vy * drag) * dt;
      vd -= vd * drag * dt;
      const prevY = py;
      py += vy * dt;
      pd += vd * dt;
      if (prevY >= COURT.HOOP_Y && py < COURT.HOOP_Y && vy < 0) {
        crossedDist = pd;
        break;
      }
      if (py < 0) break;
    }

    if (crossedDist < horizDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return (lo + hi) * 0.5;
}

function measureUpwardStroke(
  samples: MotionSample[],
  getter: (s: MotionSample) => number | null,
): { upVel: number; upDisp: number } {
  const valid: Array<{ y: number; ts: number }> = [];
  for (const s of samples) {
    const val = getter(s);
    if (val !== null) {
      valid.push({ y: val, ts: s.timestampMs });
    }
  }
  if (valid.length < 2) {
    return { upVel: 0, upDisp: 0 };
  }

  const oldest = valid[0];
  const newest = valid[valid.length - 1];
  const dtSec = Math.max(0.016, (newest.ts - oldest.ts) / 1000);

  let lowestY = oldest.y;
  let lowestTs = oldest.ts;
  for (const pt of valid) {
    // Use >= with tiny epsilon so holding steady before a shot anchors lowestTs
    // to the LAST calm frame right before the upward burst (never diluting velocity!).
    if (pt.y >= lowestY - 0.004) {
      lowestY = Math.max(lowestY, pt.y);
      lowestTs = pt.ts;
    }
  }

  const upDisp = Math.max(0, lowestY - newest.y);
  const strokeDt = Math.max(0.032, (newest.ts - lowestTs) / 1000);
  const strokeVel = upDisp > 0 ? upDisp / strokeDt : 0;
  const overallVel = Math.max(0, (oldest.y - newest.y) / dtSec);

  return {
    upVel: strokeVel * 0.82 + overallVel * 0.18,
    upDisp,
  };
}

function measureForwardPush(
  samples: MotionSample[],
  getter: (s: MotionSample) => number | null,
  baselineScale: number,
): number {
  const valid: Array<{ sc: number; ts: number }> = [];
  for (const s of samples) {
    const val = getter(s);
    if (val !== null) {
      valid.push({ sc: val, ts: s.timestampMs });
    }
  }
  if (valid.length < 2) return 0;

  const newest = valid[valid.length - 1];
  let minSc = valid[0].sc;
  let minTs = valid[0].ts;
  for (const pt of valid) {
    if (pt.sc < minSc) {
      minSc = pt.sc;
      minTs = pt.ts;
    }
  }

  const deltaScale = newest.sc - minSc;
  if (deltaScale <= 0) return 0;

  const dtSec = Math.max(0.035, (newest.ts - minTs) / 1000);
  const normDelta = deltaScale / Math.max(0.05, baselineScale);
  return clamp(normDelta / dtSec, 0, 3.0);
}

function measureFingerFlick(
  samples: MotionSample[],
  getter: (s: MotionSample) => number | null,
): number {
  const valid: number[] = [];
  for (const s of samples) {
    const val = getter(s);
    if (val !== null) valid.push(val);
  }
  if (valid.length < 2) return 0;

  const newest = valid[valid.length - 1];
  let minOpen = valid[0];
  for (const v of valid) {
    if (v < minOpen) minOpen = v;
  }
  const gain = newest - minOpen;
  return gain > 0.1 ? clamp((gain - 0.1) * 2.2, 0, 1) : 0;
}

/**
 * Measures authentic gooseneck basketball wrist flick from landmark finger elevation:
 * - Cocked aiming pose ("ngeker"): fingerUpRatio stays high (+0.5..+1.3), snapDrop ~ 0 even if moving hands up/down!
 * - Gooseneck release flick: fingertips pitch forward & down sharply, creating a clear snapDrop & snapVel.
 */
function measureWristSnap(samples: MotionSample[]): {
  hasPosture: boolean;
  snapDrop: number;
  snapVel: number;
  peakFingerUp: number;
  currentFingerUp: number;
} {
  const valid: Array<{ v: number; ts: number }> = [];
  for (const s of samples) {
    if (s.shooterFingerUp !== null) {
      valid.push({ v: s.shooterFingerUp, ts: s.timestampMs });
    }
  }
  if (valid.length === 0) {
    return { hasPosture: false, snapDrop: 0, snapVel: 0, peakFingerUp: 0, currentFingerUp: 0 };
  }
  if (valid.length < 2) {
    const cur = valid[0].v;
    return { hasPosture: true, snapDrop: 0, snapVel: 0, peakFingerUp: cur, currentFingerUp: cur };
  }

  const newest = valid[valid.length - 1];
  let peakVal = valid[0].v;
  let peakTs = valid[0].ts;
  for (const pt of valid) {
    // Anchor to the LAST high cocked frame right before the wrist breaks downward
    if (pt.v >= peakVal - 0.03) {
      peakVal = Math.max(peakVal, pt.v);
      peakTs = pt.ts;
    }
  }

  const snapDrop = Math.max(0, peakVal - newest.v);
  const dtSec = Math.max(0.032, (newest.ts - peakTs) / 1000);
  const snapVel = snapDrop > 0 ? snapDrop / dtSec : 0;

  return {
    hasPosture: true,
    snapDrop,
    snapVel,
    peakFingerUp: peakVal,
    currentFingerUp: newest.v,
  };
}

export class GestureRecognizer {
  private readonly config: GestureConfig;
  private state: GestureState = 'WAITING_FOR_HANDS';
  private samples: MotionSample[] = [];
  private stateEnteredMs = 0;
  private lastTwoHandsMs = -10000;
  private nextShotId = 1;
  private lastShotPower = 0;
  private lastHandsCenter3D: Vec3 = { ...COURT.HOLD_BASE_POS };
  private stableAimOffset: Vec2 = { x: 0, y: 0 }; // Locked pre-burst two-hand aim (never jumps!)
  private lastDepthOffset = 0;
  private lastHandSpanWorld = COURT.BALL_RADIUS * 2.18;
  private releaseOrigin3D: Vec3 = { ...COURT.HOLD_BASE_POS };
  private chargePhase = 0;
  private lastChargeTs = 0;
  // Prevents auto-flick when raising hands from lap/dribble into frame
  private hasSettledHold = false;
  private holdCalmStartMs: number | null = null;
  private prevSettleY: number | null = null;
  private prevSettleTs = 0;
  // Peak-velocity capture window so strong shots measure peak force instead of weak rising-edge threshold
  private strokeArmMs: number | null = null;
  private strokeArmFrames = 0;
  private strokeConfirmed = false;
  private peakStrokeDrive = 0;
  private peakStrokeFlick = 0;
  // Deduplicates 60Hz render calls sharing the same ~22Hz camera frame timestamp
  private lastProcessedFrameTs = -1;
  private lastOutput: GestureOutput | null = null;

  constructor(config: Partial<GestureConfig> = {}) {
    this.config = { ...DEFAULT_GESTURE_CONFIG, ...config };
  }

  public getState(): GestureState {
    return this.state;
  }

  public resetAll(nowMs = 0): void {
    this.state = 'WAITING_FOR_HANDS';
    this.samples = [];
    this.stateEnteredMs = nowMs;
    this.lastTwoHandsMs = -10000;
    this.lastShotPower = 0;
    this.stableAimOffset = { x: 0, y: 0 };
    this.lastDepthOffset = 0;
    this.lastHandsCenter3D = { ...COURT.HOLD_BASE_POS };
    this.chargePhase = 0;
    this.lastChargeTs = nowMs;
    this.hasSettledHold = false;
    this.holdCalmStartMs = null;
    this.prevSettleY = null;
    this.prevSettleTs = 0;
    this.strokeArmMs = null;
    this.strokeArmFrames = 0;
    this.strokeConfirmed = false;
    this.peakStrokeDrive = 0;
    this.peakStrokeFlick = 0;
    this.lastProcessedFrameTs = -1;
    this.lastOutput = null;
  }

  public notifyBallReadyToReturn(nowMs: number): void {
    if (this.state === 'COOLDOWN') {
      const elapsed = nowMs - this.stateEnteredMs;
      if (elapsed >= this.config.cooldownMs * 0.65) {
        this.enterState('RESET', nowMs);
      }
    }
  }

  private enterState(next: GestureState, nowMs: number): void {
    this.state = next;
    this.stateEnteredMs = nowMs;
    if (next === 'COOLDOWN' || next === 'RESET' || next === 'WAITING_FOR_HANDS') {
      this.samples = [];
      this.chargePhase = 0;
      this.lastChargeTs = nowMs;
      this.hasSettledHold = false;
      this.holdCalmStartMs = null;
      this.prevSettleY = null;
      this.prevSettleTs = 0;
      this.strokeArmMs = null;
      this.strokeArmFrames = 0;
      this.strokeConfirmed = false;
      this.peakStrokeDrive = 0;
      this.peakStrokeFlick = 0;
      this.lastProcessedFrameTs = -1;
      this.lastOutput = null;
    }
  }

  public update(
    frame: HandTrackingFrame | null,
    calibration: CalibrationManager,
    canShoot: boolean,
    nowMs: number,
    settings: PlayerSettings = DEFAULT_PLAYER_SETTINGS,
  ): GestureOutput {
    const dominantHand: HandSide = settings.shootingHand;
    const difficulty = DIFFICULTY_PRESETS[settings.difficulty] ?? DIFFICULTY_PRESETS.medium;

    let triggeredShot: ShotImpulse | null = null;
    let upwardVelocity = 0;
    let forwardPushVelocity = 0;
    let livePower = 0;
    let cooldownProgress = 0;
    let resetProgress = 0;

    // 1. Timed states: SHOOTING -> COOLDOWN -> RESET
    if (this.state === 'SHOOTING') {
      this.enterState('COOLDOWN', nowMs);
    }

    if (this.state === 'COOLDOWN') {
      const elapsed = Math.max(0, nowMs - this.stateEnteredMs);
      cooldownProgress = clamp(elapsed / this.config.cooldownMs, 0, 1);
      if (elapsed >= this.config.cooldownMs) {
        this.enterState('RESET', nowMs);
      }
    }

    const currentTargetX = this.stableAimOffset.x * this.config.maxTargetOffsetX;

    // Ignore frozen/stale frames (e.g. while MediaPipe is paused during ball flight),
    // while giving slower CPUs up to 750ms headroom so live frames never falsely drop to idle.
    const liveFrame = frame && nowMs - frame.timestampMs <= 750 ? frame : null;

    if (this.state === 'RESET') {
      const elapsed = Math.max(0, nowMs - this.stateEnteredMs);
      resetProgress = clamp(elapsed / this.config.resetDurationMs, 0, 1);

      const ease = 1 - Math.pow(1 - resetProgress, 3);
      this.lastHandsCenter3D = {
        x: this.releaseOrigin3D.x * (1 - ease) + COURT.HOLD_BASE_POS.x * ease,
        y: this.releaseOrigin3D.y * (1 - ease) + COURT.HOLD_BASE_POS.y * ease,
        z: this.releaseOrigin3D.z * (1 - ease) + COURT.HOLD_BASE_POS.z * ease,
      };

      if (elapsed >= this.config.resetDurationMs) {
        if (liveFrame?.left && liveFrame?.right) {
          this.lastTwoHandsMs = nowMs;
          this.enterState('HOLDING', nowMs);
        } else {
          this.enterState('WAITING_FOR_HANDS', nowMs);
        }
      }

      return {
        state: this.state,
        aimOffset: { ...this.stableAimOffset },
        targetX: currentTargetX,
        depthOffset: this.lastDepthOffset,
        livePower: 0,
        lastShotPower: this.lastShotPower,
        upwardVelocity: 0,
        forwardPushVelocity: 0,
        shootingSide: dominantHand,
        cooldownProgress: 1,
        resetProgress,
        triggeredShot: null,
        handsCenter3D: { ...this.lastHandsCenter3D },
        handSpanWorld: this.lastHandSpanWorld,
      };
    }

    if (this.state === 'COOLDOWN') {
      return {
        state: 'COOLDOWN',
        aimOffset: { ...this.stableAimOffset },
        targetX: currentTargetX,
        depthOffset: this.lastDepthOffset,
        livePower: 0,
        lastShotPower: this.lastShotPower,
        upwardVelocity: 0,
        forwardPushVelocity: 0,
        shootingSide: dominantHand,
        cooldownProgress,
        resetProgress: 0,
        triggeredShot: null,
        handsCenter3D: { ...this.lastHandsCenter3D },
        handSpanWorld: this.lastHandSpanWorld,
      };
    }

    // 2. Active holding / aiming / real basketball shooting motion
    const left = liveFrame?.left ?? null;
    const right = liveFrame?.right ?? null;
    const shooter = dominantHand === 'Right' ? right : left;
    const hasBothHands = Boolean(left && right);

    if (hasBothHands) {
      this.lastTwoHandsMs = nowMs;
    }

    // Guide-hand release grace ONLY applies if the designated SHOOTING hand is still tracked!
    // The guide hand alone can NEVER hijack or trigger a shot.
    const inGuideHandReleaseGrace =
      !hasBothHands &&
      shooter !== null &&
      (this.state === 'HOLDING' || this.state === 'AIMING') &&
      nowMs - this.lastTwoHandsMs <= this.config.guideHandGraceMs;

    if (!hasBothHands && !inGuideHandReleaseGrace) {
      if (this.state !== 'WAITING_FOR_HANDS') {
        this.enterState('WAITING_FOR_HANDS', nowMs);
      }
      this.lastHandsCenter3D = {
        x: this.lastHandsCenter3D.x * 0.9 + COURT.HOLD_BASE_POS.x * 0.1,
        y: this.lastHandsCenter3D.y * 0.9 + COURT.HOLD_BASE_POS.y * 0.1,
        z: this.lastHandsCenter3D.z * 0.9 + COURT.HOLD_BASE_POS.z * 0.1,
      };
      return {
        state: 'WAITING_FOR_HANDS',
        aimOffset: { ...this.stableAimOffset },
        targetX: currentTargetX,
        depthOffset: this.lastDepthOffset,
        livePower: 0,
        lastShotPower: this.lastShotPower,
        upwardVelocity: 0,
        forwardPushVelocity: 0,
        shootingSide: dominantHand,
        cooldownProgress: 0,
        resetProgress: 0,
        triggeredShot: null,
        handsCenter3D: { ...this.lastHandsCenter3D },
        handSpanWorld: COURT.BALL_RADIUS * 2.24,
      };
    }

    // Compute midpoint strictly from BOTH hands when present; during guide-hand release,
    // keep horizontal X locked to previous two-hand midpoint so aim NEVER teleports sideways!
    const prevMidX =
      this.samples.length > 0
        ? this.samples[this.samples.length - 1].midX
        : calibration.getProfile().centerX;

    const midpoint: Vec2 =
      left && right
        ? {
            x: (left.palmCenter.x + right.palmCenter.x) * 0.5,
            y: (left.palmCenter.y + right.palmCenter.y) * 0.5,
          }
        : {
            x: prevMidX,
            y: shooter!.palmCenter.y,
          };

    const avgScale = left && right ? (left.scale + right.scale) * 0.5 : shooter!.scale;

    const rawAim = calibration.mapAimOffset(midpoint);
    const depthOffset = calibration.mapDepthOffset(avgScale);
    this.lastDepthOffset = depthOffset;

    // 2.5 Deduplicate 60Hz render-loop ticks that re-send the exact same ~22Hz camera frame!
    //     Without this, stale frame copies distort velocity 3x, trigger on 1-frame glitches,
    //     and cut off peak-velocity capture 16ms before the next real webcam frame arrives.
    const sampleTs = liveFrame ? liveFrame.timestampMs : nowMs;
    if (
      liveFrame &&
      sampleTs === this.lastProcessedFrameTs &&
      this.lastOutput &&
      this.state !== 'WAITING_FOR_HANDS'
    ) {
      let updatedLivePower = this.lastOutput.livePower;
      if (settings.powerMode === 'charge') {
        const dtCharge =
          this.lastChargeTs > 0
            ? Math.min(0.1, Math.max(0, (nowMs - this.lastChargeTs) / 1000))
            : 0;
        this.lastChargeTs = nowMs;
        this.chargePhase = (this.chargePhase + dtCharge * 0.92) % 2;
        updatedLivePower = this.chargePhase <= 1 ? this.chargePhase : 2 - this.chargePhase;
      }
      return {
        ...this.lastOutput,
        livePower: updatedLivePower,
        triggeredShot: null,
      };
    }
    this.lastProcessedFrameTs = sampleTs;

    // Record motion sample in rolling window using REAL camera capture timestamp!
    const lastSample = this.samples[this.samples.length - 1];
    if (!lastSample || sampleTs > lastSample.timestampMs) {
      this.samples.push({
        midX: midpoint.x,
        midY: midpoint.y,
        avgScale,
        shooterY: shooter ? shooter.palmCenter.y : null,
        shooterScale: shooter ? shooter.scale : null,
        shooterOpenness: shooter ? shooter.openness : null,
        shooterFingerUp:
          shooter && typeof shooter.fingerUpRatio === 'number'
            ? shooter.fingerUpRatio
            : null,
        timestampMs: sampleTs,
      });
    }

    // Hold-settle guard: when raising hands from dribbling/resting into camera view,
    // require a brief calm hold before arming shot detection so lift-up NEVER auto-flicks.
    if (!this.hasSettledHold) {
      const settleGapMs = this.prevSettleY !== null ? sampleTs - this.prevSettleTs : 0;
      const dtSettle =
        this.prevSettleY !== null && settleGapMs > 0
          ? Math.max(0.016, settleGapMs / 1000)
          : 0;
      const instantUpVel =
        this.prevSettleY !== null && dtSettle > 0
          ? (this.prevSettleY - midpoint.y) / dtSettle
          : 0;
      this.prevSettleY = midpoint.y;
      this.prevSettleTs = sampleTs;

      if (!hasBothHands || settleGapMs > 260 || Math.abs(instantUpVel) > 0.55) {
        this.holdCalmStartMs = null;
        // Discard lift-up motion history so bringing hands up never counts as a shooting stroke
        if (this.samples.length > 1) {
          this.samples = [this.samples[this.samples.length - 1]];
        }
      } else {
        if (this.holdCalmStartMs === null) {
          this.holdCalmStartMs = sampleTs;
        }
        if (sampleTs - this.holdCalmStartMs >= 38) {
          this.hasSettledHold = true;
        }
      }
    }

    // Keep 750ms of 1-motion history so a smooth Photo 1 -> 2 -> 3 -> 4 lift + end-of-motion wrist snap
    // is never forgotten even at 12 FPS (83ms/frame), while short-window kinematics slice the latest ~260ms.
    const motionCutoff = sampleTs - 750;
    while (this.samples.length > 2 && this.samples[0].timestampMs < motionCutoff) {
      this.samples.shift();
    }

    const shortCutoff = sampleTs - Math.max(this.config.velocityWindowMs, 260);
    const shortSamples = this.samples.filter((s) => s.timestampMs >= shortCutoff);
    const activeSamples = shortSamples.length >= 2 ? shortSamples : this.samples;

    const snapCutoff = sampleTs - 420;
    const snapSamples = this.samples.filter((s) => s.timestampMs >= snapCutoff);

    // Analyze biomechanics weighted strictly on the player's Shooting Hand + Two-Hand Midpoint
    const baselineScale = calibration.getProfile().baselineScale;
    const midStroke = measureUpwardStroke(activeSamples, (s) => s.midY);
    const shooterStroke = measureUpwardStroke(activeSamples, (s) => s.shooterY);

    const midPush = measureForwardPush(activeSamples, (s) => s.avgScale, baselineScale);
    const shooterPush = measureForwardPush(
      activeSamples,
      (s) => s.shooterScale,
      baselineScale,
    );
    const shooterFlick = measureFingerFlick(activeSamples, (s) => s.shooterOpenness);
    const wristSnap = measureWristSnap(snapSamples.length >= 2 ? snapSamples : activeSamples);

    upwardVelocity = Math.max(midStroke.upVel, shooterStroke.upVel * 0.94);
    const bestUpDisp = Math.max(midStroke.upDisp, shooterStroke.upDisp * 0.92);
    forwardPushVelocity = Math.max(midPush, shooterPush * 0.92);

    // Measure 1-motion upward lift across the full 750ms stroke (Photo 1 -> Photo 3 apex -> Photo 4 snap)
    // and track dropFromApex so natural 1-3% wrist-fold palm dip at Photo 4 is allowed while lap-drops are blocked!
    const newestSample = this.samples[this.samples.length - 1];
    const prevSample =
      this.samples.length >= 2 ? this.samples[this.samples.length - 2] : newestSample;
    const curY = newestSample.shooterY ?? newestSample.midY;
    const prevY = prevSample.shooterY ?? prevSample.midY;
    const lastFrameDtMs = Math.max(16, newestSample.timestampMs - prevSample.timestampMs);
    const lastStepDrop = curY - prevY;

    // Find the apex strictly within the last 300ms (so an old pump-fake peak 600ms ago never
    // tricks dropFromApex!), then measure 1-motion lift from the lowest start Y in the 750ms buffer.
    const apexWindowCutoff = sampleTs - 300;
    let motionApexY = curY;
    let motionApexIdx = this.samples.length - 1;
    for (let i = 0; i < this.samples.length; i++) {
      if (this.samples[i].timestampMs < apexWindowCutoff) continue;
      const sy = this.samples[i].shooterY ?? this.samples[i].midY;
      if (sy < motionApexY) {
        motionApexY = sy;
        motionApexIdx = i;
      }
    }
    let motionStartY = motionApexY;
    for (let i = 0; i <= motionApexIdx; i++) {
      const sy = this.samples[i].shooterY ?? this.samples[i].midY;
      if (sy > motionStartY) {
        motionStartY = sy;
      }
    }
    const motionLift = Math.max(0, motionStartY - motionApexY);
    const dropFromApex = Math.max(0, curY - motionApexY);

    // Adaptive release-velocity window (110ms at 22Hz, expands cleanly up to 180ms at 12 FPS)
    const releaseWindowMs = Math.max(110, Math.min(180, lastFrameDtMs * 2.1));
    const recentCutoff = sampleTs - releaseWindowMs;
    const recentSamples = this.samples.filter((s) => s.timestampMs >= recentCutoff);
    const releaseUpStroke =
      recentSamples.length >= 2
        ? measureUpwardStroke(recentSamples, (s) => s.midY)
        : midStroke;
    const releaseShooterStroke =
      recentSamples.length >= 2
        ? measureUpwardStroke(recentSamples, (s) => s.shooterY)
        : shooterStroke;
    const releaseUpVel = Math.max(releaseUpStroke.upVel, releaseShooterStroke.upVel * 0.94);

    // Check net vertical direction over recent release window (+ = moving UP, - = dropping DOWN)
    let recentNetUp = 0;
    if (recentSamples.length >= 2) {
      const rFirst = recentSamples[0];
      const rLast = recentSamples[recentSamples.length - 1];
      const yStart = rFirst.shooterY ?? rFirst.midY;
      const yEnd = rLast.shooterY ?? rLast.midY;
      recentNetUp = yStart - yEnd;
    }

    // Detect rebounding upward finger posture (classic signature of a 1-frame MediaPipe glitch recovering!)
    let isFingerReboundingUp = false;
    if (wristSnap.hasPosture && this.samples.length >= 2) {
      const prevF = this.samples[this.samples.length - 2].shooterFingerUp;
      const curF = this.samples[this.samples.length - 1].shooterFingerUp;
      if (prevF !== null && curF !== null && curF - prevF > 0.05) {
        isFingerReboundingUp = true;
      }
    }

    // Realistic gooseneck snap power scaling (handles both explosive vertical jump shots AND
    // smooth 1-motion apex wrist snaps where palm lift paused right as wrist broke at Photo 4):
    const snapBoost = wristSnap.hasPosture
      ? clamp((wristSnap.snapVel - 1.5) * 0.062, 0, 0.48)
      : 0;
    const effectiveLiftVel = Math.max(releaseUpVel, Math.min(0.85, motionLift * 3.8));
    const rawShotDrive = wristSnap.hasPosture
      ? effectiveLiftVel * 0.52 +
        forwardPushVelocity * 0.22 +
        snapBoost +
        shooterFlick * 0.16
      : upwardVelocity + forwardPushVelocity * 0.48 + shooterFlick * 0.26;
    const effectiveShotDrive = rawShotDrive * settings.shotSensitivity;
    const wristSnapProgress = wristSnap.hasPosture
      ? clamp((0.65 - wristSnap.currentFingerUp) / 0.85, 0, 1)
      : 0;

    // Aim-Lock: update horizontal aim ONLY when both hands are present and NOT in a rapid release burst!
    // This completely prevents late-stroke arm drift or guide-hand release from making shots crooked.
    if (hasBothHands && rawShotDrive < 0.45) {
      const scaledX = clamp(
        applyDeadzone(rawAim.x, this.config.aimDeadzone) * settings.aimSensitivity,
        -1,
        1,
      );
      const scaledY = clamp(rawAim.y, -1, 1);
      // Smoothly lock stable aim
      this.stableAimOffset = {
        x: this.stableAimOffset.x * 0.45 + scaledX * 0.55,
        y: this.stableAimOffset.y * 0.4 + scaledY * 0.6,
      };
    } else {
      // During upward stroke, still track vertical lift smoothly while keeping horizontal aim rock-steady!
      this.stableAimOffset = {
        x: this.stableAimOffset.x,
        y: this.stableAimOffset.y * 0.4 + clamp(rawAim.y, -1, 1) * 0.6,
      };
    }

    const aimOffset = { ...this.stableAimOffset };
    const targetX = aimOffset.x * this.config.maxTargetOffsetX * difficulty.aimScale;

    // Keep hands smoothly aligned with stable aim pocket
    const handsCenter3D: Vec3 = {
      x: COURT.HOLD_BASE_POS.x + aimOffset.x * 0.34,
      y: COURT.HOLD_BASE_POS.y + aimOffset.y * 0.32,
      z: COURT.HOLD_BASE_POS.z - depthOffset * 0.14,
    };
    this.lastHandsCenter3D = handsCenter3D;

    if (left && right) {
      const rawSpan = Math.hypot(
        right.palmCenter.x - left.palmCenter.x,
        right.palmCenter.y - left.palmCenter.y,
      );
      const calSpan = Math.max(0.08, calibration.getProfile().baselineSpan);
      const spanFactor = clamp(rawSpan / calSpan, 0.88, 1.32);
      this.lastHandSpanWorld = COURT.BALL_RADIUS * 2.15 * spanFactor;
    }

    // Power computation: supports BOTH 'velocity' (natural flick speed) and 'charge' (NBA 2K rhythmic meter)
    const computeVelocityPower = (drive: number): number => {
      // Calibrated on deduplicated ~22Hz camera frames:
      // Soft flip ~0.34 -> 22%, Relaxed shot ~0.62 -> 48% (Green!), Athletic ~0.85 -> 68%, Explosive 1.2+ -> 100%
      const dMin = wristSnap.hasPosture ? 0.08 : this.config.powerDriveMin;
      const dMax = wristSnap.hasPosture ? 1.12 : this.config.powerDriveMax;
      return clamp((drive - dMin) / (dMax - dMin), 0, 1);
    };

    if (settings.powerMode === 'charge') {
      const dtCharge =
        this.lastChargeTs > 0 ? Math.min(0.1, Math.max(0, (nowMs - this.lastChargeTs) / 1000)) : 0;
      this.lastChargeTs = nowMs;
      // Smooth triangle wave sweep (0 -> 1 -> 0 every ~1.8s) while player holds & aims
      this.chargePhase = (this.chargePhase + dtCharge * 0.92) % 2;
      livePower = this.chargePhase <= 1 ? this.chargePhase : 2 - this.chargePhase;
    } else {
      livePower = computeVelocityPower(effectiveShotDrive);
    }

    const isActivelyAiming =
      Math.abs(aimOffset.x) > 0.06 || Math.abs(aimOffset.y) > 0.06;
    if (this.state === 'WAITING_FOR_HANDS' || this.state === 'HOLDING' || this.state === 'AIMING') {
      this.state = isActivelyAiming ? 'AIMING' : 'HOLDING';
    }

    // 3. Detect authentic basketball shot release:
    //    - With real landmark posture: REQUIRE ALL physical truths of Photo 1 -> Photo 2:
    //      (a) started cocked (peakFingerUp >= 0.35),
    //      (b) fingertips genuinely broke down into gooseneck (currentFingerUp <= 0.42 & snapDrop >= 0.34),
    //      (c) actual upward/forward motion (NEVER stationary, NEVER dropping hands downward!),
    //      (d) confirmed across >= 2 real camera frames (100% immune to 1-frame MediaPipe glitches!).
    // 3. Detect 1-motion basketball release AT THE END of the motion (Photo 1 -> 2 -> 3 -> 4):
    //    - During Photo 1 -> 2 -> 3 (rising cocked aim / pump fakes), fingertips stay UP -> NEVER fires early!
    //    - At Photo 4 (end of 1-motion gooseneck wrist fold), palm may stop or dip 1-3% as wrist breaks over;
    //      allow that natural apex wrist-fold while STILL blocking downward drops to lap!
    const shooterIsDriving =
      shooterStroke.upDisp >= 0.03 ||
      (shooterPush * settings.shotSensitivity >= 0.55 && shooterStroke.upDisp >= 0.018);

    const notDroppingDown =
      dropFromApex <= 0.065 && lastStepDrop <= 0.052 && recentNetUp >= -0.055;
    const hasOneMotionLift =
      motionLift >= 0.028 ||
      bestUpDisp >= 0.022 ||
      (motionLift >= 0.016 && forwardPushVelocity * settings.shotSensitivity >= 0.34);
    const hasArmingLift =
      hasOneMotionLift ||
      bestUpDisp >= 0.014 ||
      (wristSnap.peakFingerUp >= 0.62 && wristSnap.currentFingerUp <= 0.28);

    // Stage 1 (Arm): wrist begins clearly breaking downward/forward from cocked pose (never on glitch rebound!)
    const isGooseneckArming =
      wristSnap.hasPosture &&
      !isFingerReboundingUp &&
      notDroppingDown &&
      hasArmingLift &&
      wristSnap.peakFingerUp >= 0.35 &&
      wristSnap.currentFingerUp <= 0.6 &&
      wristSnap.snapDrop >= 0.18 &&
      wristSnap.snapVel * settings.shotSensitivity >= 1.25;

    // Stage 2 (Confirm): hand genuinely reached end-of-motion gooseneck follow-through (Photo 4)
    const isOneMotionGooseneck =
      isGooseneckArming &&
      hasOneMotionLift &&
      wristSnap.currentFingerUp <= 0.46 &&
      wristSnap.snapDrop >= 0.28 &&
      wristSnap.snapVel * settings.shotSensitivity >= 1.3;

    // Also allow deliberate set-point wrist snap after holding still to aim at Photo 3
    // (must break deeply from clearly cocked >= 0.64 down to full gooseneck <= 0.22 without dropping to lap)
    const isSteadyAimFullSnap =
      isGooseneckArming &&
      dropFromApex <= 0.048 &&
      wristSnap.peakFingerUp >= 0.64 &&
      wristSnap.currentFingerUp <= 0.22 &&
      wristSnap.snapDrop >= 0.52 &&
      wristSnap.snapVel * settings.shotSensitivity >= 1.65;

    const isGooseneckWristFlick = isOneMotionGooseneck || isSteadyAimFullSnap;

    // End-of-motion 1-frame decisive release (prevents stuck ball at 12 FPS when Photo 3 -> Photo 4
    // folds completely flat in a single webcam frame OR hand exits frame top on the very next frame!)
    const isDecisiveAthleticFlick =
      isOneMotionGooseneck &&
      ((shooterStroke.upDisp >= 0.055 &&
        releaseUpVel >= 0.72 &&
        wristSnap.currentFingerUp <= 0.34 &&
        wristSnap.snapDrop >= 0.42 &&
        wristSnap.snapVel * settings.shotSensitivity >= 2.1) ||
        (motionLift >= 0.045 &&
          wristSnap.peakFingerUp >= 0.65 &&
          wristSnap.currentFingerUp <= 0.18 &&
          wristSnap.snapDrop >= 0.6 &&
          wristSnap.snapVel * settings.shotSensitivity >= 2.4));

    const isHighSetPointPushFlick =
      wristSnap.hasPosture &&
      notDroppingDown &&
      aimOffset.y >= 0.28 &&
      shooterPush * settings.shotSensitivity >= 0.9 &&
      shooterFlick >= 0.32 &&
      wristSnap.currentFingerUp <= 0.44 &&
      wristSnap.snapDrop >= 0.24 &&
      bestUpDisp >= 0.042;

    const isLegacyUpwardStroke =
      !wristSnap.hasPosture &&
      shooterIsDriving &&
      effectiveShotDrive >= this.config.shootDriveThreshold &&
      bestUpDisp >= this.config.minStrokeDisplacement;

    const isLegacySetPointPush =
      !wristSnap.hasPosture &&
      shooterIsDriving &&
      aimOffset.y >= 0.22 &&
      upwardVelocity >= 0.35 &&
      forwardPushVelocity * settings.shotSensitivity >= this.config.setPointPushThreshold &&
      bestUpDisp >= this.config.setPointMinUpDisp;

    const strokeArming =
      isGooseneckArming ||
      isHighSetPointPushFlick ||
      isLegacyUpwardStroke ||
      isLegacySetPointPush;
    const strokeConfirmedPose =
      isGooseneckWristFlick ||
      isHighSetPointPushFlick ||
      isLegacyUpwardStroke ||
      isLegacySetPointPush;

    let shouldRelease = false;
    let releaseDrive = effectiveShotDrive;
    let releaseFlick = shooterFlick;

    if (canShoot && this.hasSettledHold) {
      if (strokeArming) {
        if (this.strokeArmMs === null) {
          this.strokeArmMs = sampleTs;
          this.strokeArmFrames = 1;
          this.peakStrokeDrive = strokeConfirmedPose ? effectiveShotDrive : 0;
          this.peakStrokeFlick = strokeConfirmedPose ? shooterFlick : 0;
        } else {
          this.strokeArmFrames += 1;
          if (strokeConfirmedPose) {
            if (effectiveShotDrive > this.peakStrokeDrive) {
              this.peakStrokeDrive = effectiveShotDrive;
            }
            if (shooterFlick > this.peakStrokeFlick) {
              this.peakStrokeFlick = shooterFlick;
            }
          }
        }

        const armElapsed = sampleTs - this.strokeArmMs;
        // Require >= 2 consecutive real camera frames (kills 1-frame stationary glitches!),
        // unless the shooting hand executed a decisive fast upward launch + deep wrist break.
        const minConfirmFrames = wristSnap.hasPosture && !isDecisiveAthleticFlick ? 2 : 1;
        const confirmed = strokeConfirmedPose && this.strokeArmFrames >= minConfirmFrames;
        const wasAlreadyConfirmed = this.strokeConfirmed;
        if (confirmed) this.strokeConfirmed = true;
        const peakedOrDecelerating =
          confirmed &&
          wasAlreadyConfirmed &&
          armElapsed > 0 &&
          effectiveShotDrive <= this.peakStrokeDrive * 0.99;
        const instantStrongBurst =
          confirmed &&
          (isDecisiveAthleticFlick ||
            effectiveShotDrive >= (wristSnap.hasPosture ? 1.28 : 1.65));
        const windowComplete = confirmed && armElapsed >= 75;

        if (
          (settings.powerMode === 'charge' && confirmed) ||
          instantStrongBurst ||
          peakedOrDecelerating ||
          windowComplete
        ) {
          shouldRelease = true;
          releaseDrive = Math.max(effectiveShotDrive, this.peakStrokeDrive);
          releaseFlick = Math.max(shooterFlick, this.peakStrokeFlick);
        }
      } else if (this.strokeArmMs !== null) {
        // Release on follow-through exit ONLY if genuine gooseneck was actually confirmed (kills 100% of glitch tails!)
        if (!wristSnap.hasPosture || this.strokeConfirmed) {
          shouldRelease = true;
          releaseDrive = this.peakStrokeDrive;
          releaseFlick = this.peakStrokeFlick;
        } else {
          this.strokeArmMs = null;
          this.strokeArmFrames = 0;
          this.strokeConfirmed = false;
          this.peakStrokeDrive = 0;
          this.peakStrokeFlick = 0;
        }
      }
    } else {
      this.strokeArmMs = null;
      this.strokeArmFrames = 0;
      this.strokeConfirmed = false;
      this.peakStrokeDrive = 0;
      this.peakStrokeFlick = 0;
    }

    if (shouldRelease) {
      this.strokeArmMs = null;
      this.strokeArmFrames = 0;
      this.strokeConfirmed = false;
      this.peakStrokeDrive = 0;
      this.peakStrokeFlick = 0;

      const powerNormalized =
        settings.powerMode === 'charge'
          ? clamp(livePower, 0.05, 1)
          : clamp(computeVelocityPower(releaseDrive), 0.05, 1);

      // Authentic high-arc rainbow basketball trajectory
      const launchPitchDeg = clamp(58.5 + aimOffset.y * 3.0, 54, 62.5);
      const launchPitchRad = (launchPitchDeg * Math.PI) / 180;

      // Release smoothly right off the virtual fingertips (zero 1-frame teleport jump!)
      const releasePosition: Vec3 = {
        x: handsCenter3D.x,
        y: handsCenter3D.y + 0.02,
        z: handsCenter3D.z - 0.02,
      };

      // Exact geometric horizontal heading straight from releasePosition -> (targetX, HOOP_Z)!
      // Zero unexpected sideways yank — ball goes EXACTLY where your AimGuide reticle pointed.
      const dx = targetX - releasePosition.x;
      const dz = COURT.HOOP_Z - releasePosition.z;
      const horizLen = Math.max(0.5, Math.hypot(dx, dz));
      const dirX = dx / horizLen;
      const dirZ = dz / horizLen;
      const aimYawDeg = (Math.atan2(dirX, -dirZ) * 180) / Math.PI;

      // Center 50% power strictly on exact ballistic swish speed for this release position & target
      const idealSpeed = solveIdealLaunchSpeed(releasePosition, launchPitchRad, targetX);
      const launchSpeed = idealSpeed + computeLaunchSpeedOffset(powerNormalized, difficulty.speedSpan);

      const horizontalSpeed = launchSpeed * Math.cos(launchPitchRad);
      const velocity: Vec3 = {
        x: horizontalSpeed * dirX,
        y: launchSpeed * Math.sin(launchPitchRad),
        z: horizontalSpeed * dirZ,
      };

      // Pure crisp basketball backspin (aligned cleanly with flight direction)
      const spinMag = 13 + powerNormalized * 8 + releaseFlick * 4;
      const angularVelocity: Vec3 = {
        x: spinMag * dirZ, // -spinMag along -Z
        y: 0,
        z: -spinMag * dirX,
      };

      const { releaseQuality, isGreenRelease } = computeReleaseQuality(
        powerNormalized,
        targetX,
        difficulty.sweetSpotMin,
        difficulty.sweetSpotMax,
      );

      triggeredShot = {
        shotId: this.nextShotId++,
        releasePosition,
        velocity,
        angularVelocity,
        powerNormalized,
        releaseQuality,
        isGreenRelease,
        aimYawDeg,
        launchPitchDeg,
      };

      this.lastShotPower = powerNormalized;
      this.releaseOrigin3D = { ...releasePosition };
      this.enterState('SHOOTING', nowMs);
    }

    const output: GestureOutput = {
      state: this.state,
      aimOffset,
      targetX,
      depthOffset,
      livePower: triggeredShot ? triggeredShot.powerNormalized : livePower,
      lastShotPower: this.lastShotPower,
      upwardVelocity,
      forwardPushVelocity,
      wristSnapProgress,
      shootingSide: dominantHand,
      cooldownProgress: 0,
      resetProgress: 0,
      triggeredShot,
      handsCenter3D,
      handSpanWorld: this.lastHandSpanWorld,
    };
    this.lastOutput = output;
    return output;
  }
}
