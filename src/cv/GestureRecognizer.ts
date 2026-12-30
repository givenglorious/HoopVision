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
  guideHandGraceMs: 360,
  cooldownMs: 850,
  resetDurationMs: 320,
  powerDriveMin: 0.25,
  powerDriveMax: 2.05,
  aimDeadzone: 0.06,
  maxTargetOffsetX: 0.68,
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
  private peakStrokeDrive = 0;
  private peakStrokeFlick = 0;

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
    this.peakStrokeDrive = 0;
    this.peakStrokeFlick = 0;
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
      this.holdCalmStartMs = 0;
      this.prevSettleY = null;
      this.prevSettleTs = 0;
      this.strokeArmMs = null;
      this.peakStrokeDrive = 0;
      this.peakStrokeFlick = 0;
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
    const difficulty = DIFFICULTY_PRESETS[settings.difficulty] ?? DIFFICULTY_PRESETS.pro;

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
        if (frame?.left && frame?.right) {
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
    const left = frame?.left ?? null;
    const right = frame?.right ?? null;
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

    // Record motion sample in rolling window (tracks ONLY midpoint + dominant shooting hand!)
    const lastSample = this.samples[this.samples.length - 1];
    if (!lastSample || nowMs > lastSample.timestampMs) {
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
        timestampMs: nowMs,
      });
    }

    // Hold-settle guard: when raising hands from dribbling/resting into camera view,
    // require a brief calm hold before arming shot detection so lift-up NEVER auto-flicks.
    if (!this.hasSettledHold) {
      const dtSettle =
        this.prevSettleY !== null && nowMs > this.prevSettleTs
          ? Math.max(0.016, (nowMs - this.prevSettleTs) / 1000)
          : 0;
      const instantUpVel =
        this.prevSettleY !== null && dtSettle > 0
          ? (this.prevSettleY - midpoint.y) / dtSettle
          : 0;
      this.prevSettleY = midpoint.y;
      this.prevSettleTs = nowMs;

      if (!hasBothHands || instantUpVel > 0.65) {
        this.holdCalmStartMs = null;
        // Discard lift-up motion history so bringing hands up never counts as a shooting stroke
        if (this.samples.length > 1) {
          this.samples = [this.samples[this.samples.length - 1]];
        }
      } else {
        if (this.holdCalmStartMs === null) {
          this.holdCalmStartMs = nowMs;
        }
        if (nowMs - this.holdCalmStartMs >= 38) {
          this.hasSettledHold = true;
        }
      }
    }

    const cutoff = nowMs - this.config.velocityWindowMs;
    while (this.samples.length > 2 && this.samples[0].timestampMs < cutoff) {
      this.samples.shift();
    }

    // Analyze biomechanics weighted strictly on the player's Shooting Hand + Two-Hand Midpoint
    const baselineScale = calibration.getProfile().baselineScale;
    const midStroke = measureUpwardStroke(this.samples, (s) => s.midY);
    const shooterStroke = measureUpwardStroke(this.samples, (s) => s.shooterY);

    const midPush = measureForwardPush(this.samples, (s) => s.avgScale, baselineScale);
    const shooterPush = measureForwardPush(
      this.samples,
      (s) => s.shooterScale,
      baselineScale,
    );
    const shooterFlick = measureFingerFlick(this.samples, (s) => s.shooterOpenness);
    const wristSnap = measureWristSnap(this.samples);

    upwardVelocity = Math.max(midStroke.upVel, shooterStroke.upVel * 0.94);
    const bestUpDisp = Math.max(midStroke.upDisp, shooterStroke.upDisp * 0.92);
    forwardPushVelocity = Math.max(midPush, shooterPush * 0.92);

    // For real wrist-flick posture, measure upward release velocity strictly over the last 115ms
    // so an earlier dip/lift to forehead ("ngeker") NEVER inflates flick power to 100%!
    const recentCutoff = nowMs - 115;
    const recentSamples = this.samples.filter((s) => s.timestampMs >= recentCutoff);
    const releaseUpVel =
      recentSamples.length >= 2
        ? Math.max(
            measureUpwardStroke(recentSamples, (s) => s.midY).upVel,
            measureUpwardStroke(recentSamples, (s) => s.shooterY).upVel * 0.94,
          )
        : upwardVelocity;

    // Realistic gooseneck snap power scaling: relaxed flick -> ~42-56% (Green!), explosive whip -> 85-100%
    const snapBoost = wristSnap.hasPosture
      ? clamp((wristSnap.snapVel - 1.4) * 0.045, 0, 0.56)
      : 0;
    const rawShotDrive = wristSnap.hasPosture
      ? releaseUpVel * 0.58 +
        forwardPushVelocity * 0.26 +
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
    const targetX = aimOffset.x * this.config.maxTargetOffsetX;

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
      // Natural gooseneck wrist-flick drive lives cleanly in [0.12 .. 1.85] (midpoint ~0.98 = 50% Green!)
      const dMin = wristSnap.hasPosture ? 0.12 : this.config.powerDriveMin;
      const dMax = wristSnap.hasPosture ? 1.85 : this.config.powerDriveMax;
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
    //    - With real landmark posture: REQUIRE a genuine gooseneck wrist snap (Photo 1 -> Photo 2)
    //      so merely bouncing/moving hands up and down ("atas bawahin") NEVER accidentally throws!
    //    - Without landmark posture (synthetic tests): fall back to upward stroke + forward push.
    const shooterIsDriving =
      shooterStroke.upDisp >= 0.03 ||
      (shooterPush * settings.shotSensitivity >= 0.55 && shooterStroke.upDisp >= 0.018);

    const isGooseneckWristFlick =
      wristSnap.hasPosture &&
      wristSnap.peakFingerUp >= 0.22 &&
      wristSnap.snapDrop >= 0.26 &&
      wristSnap.snapVel * settings.shotSensitivity >= 1.45 &&
      (bestUpDisp >= 0.022 ||
        upwardVelocity >= 0.22 ||
        forwardPushVelocity * settings.shotSensitivity >= 0.32 ||
        aimOffset.y >= 0.12);

    const isHighSetPointPushFlick =
      wristSnap.hasPosture &&
      aimOffset.y >= 0.28 &&
      shooterPush * settings.shotSensitivity >= 0.85 &&
      shooterFlick >= 0.28 &&
      wristSnap.snapDrop >= 0.14 &&
      bestUpDisp >= 0.036;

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

    const strokeActive =
      isGooseneckWristFlick ||
      isHighSetPointPushFlick ||
      isLegacyUpwardStroke ||
      isLegacySetPointPush;
    let shouldRelease = false;
    let releaseDrive = effectiveShotDrive;
    let releaseFlick = shooterFlick;

    if (canShoot && this.hasSettledHold) {
      if (strokeActive) {
        if (this.strokeArmMs === null) {
          this.strokeArmMs = nowMs;
          this.peakStrokeDrive = effectiveShotDrive;
          this.peakStrokeFlick = shooterFlick;
        } else {
          if (effectiveShotDrive > this.peakStrokeDrive) {
            this.peakStrokeDrive = effectiveShotDrive;
          }
          if (shooterFlick > this.peakStrokeFlick) {
            this.peakStrokeFlick = shooterFlick;
          }
        }

        const armElapsed = nowMs - this.strokeArmMs;
        const peakedOrDecelerating =
          armElapsed > 0 && effectiveShotDrive <= this.peakStrokeDrive * 0.99;
        const instantStrongBurst = effectiveShotDrive >= (wristSnap.hasPosture ? 2.25 : 1.65);
        const windowComplete = armElapsed >= 65;

        if (
          settings.powerMode === 'charge' ||
          instantStrongBurst ||
          peakedOrDecelerating ||
          windowComplete
        ) {
          shouldRelease = true;
          releaseDrive = Math.max(effectiveShotDrive, this.peakStrokeDrive);
          releaseFlick = Math.max(shooterFlick, this.peakStrokeFlick);
        }
      } else if (this.strokeArmMs !== null) {
        // Velocity dropped right after arming -> release immediately at the captured peak!
        shouldRelease = true;
        releaseDrive = this.peakStrokeDrive;
        releaseFlick = this.peakStrokeFlick;
      }
    } else {
      this.strokeArmMs = null;
      this.peakStrokeDrive = 0;
      this.peakStrokeFlick = 0;
    }

    if (shouldRelease) {
      this.strokeArmMs = null;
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
      const launchSpeed = idealSpeed + (powerNormalized - 0.5) * difficulty.speedSpan;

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

    return {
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
  }
}
