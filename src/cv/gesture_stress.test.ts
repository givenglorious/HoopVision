import { describe, expect, it } from 'vitest';
import { CalibrationManager } from './CalibrationManager';
import { GestureRecognizer } from './GestureRecognizer';
import { computeHandMetrics } from './HandTracker';
import { HandFilterBank } from './OneEuroFilter';
import type { HandTrackingFrame, ShotImpulse, TrackedHand } from './types';
import { DEFAULT_PLAYER_SETTINGS, type PlayerSettings } from '../game/PlayerSettings';
import { BasketballPhysics } from '../physics/BasketballPhysics';
import { HoopScoring } from '../physics/HoopScoring';

function seededRand(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface HandSpec {
  x: number;
  y: number;
  scale?: number;
  openness?: number;
  fingerUpRatio?: number;
  present?: boolean;
}

interface FrameStep {
  camTs: number;
  left: HandSpec;
  right: HandSpec;
}

function buildTrackedHand(side: 'Left' | 'Right', spec: HandSpec, ts: number): TrackedHand | null {
  if (spec.present === false) return null;
  const scale = spec.scale ?? 0.14;
  const openness = spec.openness ?? 0.65;
  const fingerUp = spec.fingerUpRatio ?? 0.88;
  const landmarks = Array.from({ length: 21 }, () => ({ x: spec.x, y: spec.y, z: 0 }));
  landmarks[0] = { x: spec.x, y: spec.y + scale * 0.7, z: 0 };
  landmarks[5] = { x: spec.x - 0.02, y: spec.y, z: 0 };
  landmarks[9] = { x: spec.x, y: spec.y - scale * 0.3, z: 0 };
  landmarks[13] = { x: spec.x + 0.02, y: spec.y, z: 0 };
  const tipY = spec.y - fingerUp * scale;
  landmarks[8] = { x: spec.x - 0.02, y: tipY, z: 0 };
  landmarks[12] = { x: spec.x, y: tipY, z: 0 };
  landmarks[16] = { x: spec.x + 0.02, y: tipY, z: 0 };

  return {
    side,
    landmarks,
    palmCenter: { x: spec.x, y: spec.y },
    wrist: { x: spec.x, y: spec.y + scale * 0.7 },
    scale,
    openness,
    fingerUpRatio: fingerUp,
    confidence: 0.92,
    timestampMs: ts,
  };
}

/**
 * Simulates the REAL browser runtime loop:
 * - Webcam updates at ~22Hz (every ~45ms) through HandFilterBank (One-Euro filter)
 * - R3F useFrame calls GestureRecognizer.update() at 60Hz (every 16.67ms) with latestFrameRef!
 * - Starts at realistic performance.now() offset (e.g. 45,000ms) so zero-sentinel bugs surface immediately!
 */
function runRealisticSession(
  steps: FrameStep[],
  options: {
    startClockMs?: number;
    settings?: PlayerSettings;
    useFilter?: boolean;
    preCycleCooldown?: boolean;
    simulateFlightCvPauseMs?: number;
  } = {},
): { shots: ShotImpulse[]; finalState: string } {
  const startClockMs = options.startClockMs ?? 45_000;
  const settings = options.settings ?? DEFAULT_PLAYER_SETTINGS;
  const useFilter = options.useFilter ?? true;
  const flightPauseMs = options.simulateFlightCvPauseMs ?? 0;
  const cal = new CalibrationManager();
  const recognizer = new GestureRecognizer();
  const leftFilter = new HandFilterBank();
  const rightFilter = new HandFilterBank();

  // Optionally put recognizer through an initial WAITING_FOR_HANDS / reset cycle at real clock
  if (options.preCycleCooldown !== false) {
    recognizer.resetAll(startClockMs - 2000);
    recognizer.update(null, cal, true, startClockMs - 1500, settings);
  }

  const shots: ShotImpulse[] = [];
  let latestFrame: HandTrackingFrame | null = null;
  let stepIdx = 0;
  let cvPausedUntilRelMs = -1;
  let lastAcceptedCamRelMs = -1;

  if (steps.length === 0) return { shots, finalState: recognizer.getState() };

  const endRelMs = steps[steps.length - 1].camTs + 90;
  for (let relMs = 0; relMs <= endRelMs; relMs += 16.67) {
    const nowMs = startClockMs + relMs;
    const isFlightPaused = relMs < cvPausedUntilRelMs;
    while (stepIdx < steps.length && steps[stepIdx].camTs <= relMs) {
      const st = steps[stepIdx];
      stepIdx++;
      if (isFlightPaused) {
        // Real browser freezes latestFrameRef while ball is in flight (pauseDuringFlightRef = true)
        continue;
      }
      if (lastAcceptedCamRelMs >= 0 && st.camTs - lastAcceptedCamRelMs > 350) {
        leftFilter.reset();
        rightFilter.reset();
      }
      lastAcceptedCamRelMs = st.camTs;
      const camNow = startClockMs + st.camTs;
      let left = buildTrackedHand('Left', st.left, camNow);
      let right = buildTrackedHand('Right', st.right, camNow);

      if (useFilter) {
        if (left) {
          const f = leftFilter.filterMetrics(
            left.palmCenter.x,
            left.palmCenter.y,
            left.wrist.x,
            left.wrist.y,
            left.scale,
            left.openness,
            left.fingerUpRatio ?? 0.85,
            camNow,
          );
          left = { ...left, ...f };
        } else {
          leftFilter.reset();
        }
        if (right) {
          const f = rightFilter.filterMetrics(
            right.palmCenter.x,
            right.palmCenter.y,
            right.wrist.x,
            right.wrist.y,
            right.scale,
            right.openness,
            right.fingerUpRatio ?? 0.85,
            camNow,
          );
          right = { ...right, ...f };
        } else {
          rightFilter.reset();
        }
      }

      const handCount = ((left ? 1 : 0) + (right ? 1 : 0)) as 0 | 1 | 2;
      latestFrame = { left, right, handCount, timestampMs: camNow, fps: 22 };
    }

    const out = recognizer.update(latestFrame, cal, !isFlightPaused, nowMs, settings);
    if (out.triggeredShot) {
      shots.push(out.triggeredShot);
      if (flightPauseMs > 0) {
        cvPausedUntilRelMs = relMs + flightPauseMs;
      }
    }
  }

  return { shots, finalState: recognizer.getState() };
}

function makeHoldTimeline(
  durationMs: number,
  fn: (tMs: number, idx: number) => { left: HandSpec; right: HandSpec },
  dtCamMs = 45,
): FrameStep[] {
  const steps: FrameStep[] = [];
  let idx = 0;
  for (let t = 0; t <= durationMs; t += dtCamMs) {
    const { left, right } = fn(t, idx++);
    steps.push({ camTs: t, left, right });
  }
  return steps;
}

describe('100-Scenario Adversarial Computer Vision & Hand-Gesture Stress Suite', () => {
  // =========================================================================
  // GROUP A (Scenarios 1–15): STATIONARY HANDS + REALISTIC WEBCAM NOISE
  // Must produce ZERO accidental shots!
  // =========================================================================
  describe('Group A (1–15): Stationary holding with realistic webcam noise -> ZERO shots', () => {
    const positions = [
      { id: 1, label: 'center chest', cx: 0.5, cy: 0.62, noise: 0.008 },
      { id: 2, label: 'high forehead (aimOffset.y > 0.2)', cx: 0.5, cy: 0.42, noise: 0.009 },
      { id: 3, label: 'very high set-point (y = 0.34)', cx: 0.5, cy: 0.34, noise: 0.01 },
      { id: 4, label: 'aimed left at eyebrow', cx: 0.38, cy: 0.46, noise: 0.008 },
      { id: 5, label: 'aimed right at eyebrow', cx: 0.62, cy: 0.46, noise: 0.008 },
    ];

    for (const p of positions) {
      it(`#${p.id}: stationary hold at ${p.label} never shoots`, () => {
        const rand = seededRand(100 + p.id);
        const steps = makeHoldTimeline(2400, () => {
          const jx = (rand() - 0.5) * p.noise * 2;
          const jy = (rand() - 0.5) * p.noise * 2;
          const jf = (rand() - 0.5) * 0.16;
          const js = (rand() - 0.5) * 0.012;
          return {
            left: { x: p.cx - 0.12 + jx, y: p.cy + jy, scale: 0.14 + js, fingerUpRatio: 0.85 + jf },
            right: { x: p.cx + 0.12 - jx, y: p.cy + jy, scale: 0.14 + js, fingerUpRatio: 0.88 + jf },
          };
        });
        const res = runRealisticSession(steps);
        expect(res.shots).toHaveLength(0);
      });
    }

    it('#6: stationary hold at forehead + sudden 1-frame fingertip glitch (-0.55 drop) never shoots', () => {
      const steps = makeHoldTimeline(1800, (_t, i) => ({
        left: { x: 0.38, y: 0.44, fingerUpRatio: 0.88 },
        right: {
          x: 0.62,
          y: 0.44,
          fingerUpRatio: i === 18 ? 0.22 : 0.88, // 1-frame MediaPipe occlusion spike
        },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#7: stationary hold + sudden 1-frame scale spike (+28% palm scale) never shoots', () => {
      const steps = makeHoldTimeline(1800, (_t, i) => ({
        left: { x: 0.38, y: 0.44, scale: 0.14, fingerUpRatio: 0.88 },
        right: {
          x: 0.62,
          y: 0.44,
          scale: i === 20 ? 0.185 : 0.14,
          fingerUpRatio: i === 20 ? 0.52 : 0.88,
        },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#8: stationary hold + sudden 1-frame Y teleport glitch (-0.08 up) never shoots', () => {
      const steps = makeHoldTimeline(1800, (_t, i) => ({
        left: { x: 0.38, y: i === 16 ? 0.52 : 0.6, fingerUpRatio: 0.85 },
        right: { x: 0.62, y: i === 16 ? 0.52 : 0.6, fingerUpRatio: 0.85 },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#9: stationary breathing + gentle finger flex (openness 0.35 <-> 0.95) never shoots', () => {
      const steps = makeHoldTimeline(2500, (t) => ({
        left: {
          x: 0.38,
          y: 0.46 + Math.sin(t / 450) * 0.018,
          openness: 0.65 + Math.sin(t / 220) * 0.28,
          fingerUpRatio: 0.86 + Math.sin(t / 300) * 0.1,
        },
        right: {
          x: 0.62,
          y: 0.46 + Math.sin(t / 450) * 0.018,
          openness: 0.65 + Math.sin(t / 220) * 0.28,
          fingerUpRatio: 0.86 + Math.sin(t / 300) * 0.1,
        },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#10: stationary slight wrist tilt toward camera (scale 0.10 -> 0.135, fingerUp 1.0 -> 0.62) never shoots', () => {
      const steps = makeHoldTimeline(1800, (t) => {
        const p = Math.min(1, Math.max(0, (t - 700) / 140));
        return {
          left: { x: 0.38, y: 0.46, scale: 0.11 + p * 0.025, fingerUpRatio: 0.95 - p * 0.25 },
          right: { x: 0.62, y: 0.46, scale: 0.1 + p * 0.035, fingerUpRatio: 1.0 - p * 0.38 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#11: stationary hold with 80ms single-hand dropout glitch never shoots', () => {
      const steps = makeHoldTimeline(1800, (t) => ({
        left: { x: 0.38, y: 0.46, present: !(t >= 800 && t <= 890), fingerUpRatio: 0.86 },
        right: { x: 0.62, y: 0.46, fingerUpRatio: 0.86 },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#12: stationary smooth aiming pan (left -> right -> up -> down -> center) never shoots', () => {
      const steps = makeHoldTimeline(2600, (t) => {
        const cx = 0.5 + Math.sin(t / 400) * 0.14;
        const cy = 0.54 + Math.cos(t / 500) * 0.1;
        return {
          left: { x: cx - 0.12, y: cy, fingerUpRatio: 0.85 },
          right: { x: cx + 0.12, y: cy, fingerUpRatio: 0.85 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#13: stationary hold in Left-Handed shooter mode with noise never shoots', () => {
      const rand = seededRand(213);
      const steps = makeHoldTimeline(2000, () => ({
        left: {
          x: 0.38 + (rand() - 0.5) * 0.014,
          y: 0.44 + (rand() - 0.5) * 0.014,
          fingerUpRatio: 0.88 + (rand() - 0.5) * 0.16,
        },
        right: {
          x: 0.62 + (rand() - 0.5) * 0.014,
          y: 0.44 + (rand() - 0.5) * 0.014,
          fingerUpRatio: 0.86 + (rand() - 0.5) * 0.16,
        },
      }));
      const res = runRealisticSession(steps, {
        settings: { ...DEFAULT_PLAYER_SETTINGS, shootingHand: 'Left' },
      });
      expect(res.shots).toHaveLength(0);
    });

    it('#14: stationary hold with heavy low-light webcam noise (±0.018 XY, ±0.22 fingerUp) never shoots', () => {
      const rand = seededRand(214);
      const steps = makeHoldTimeline(2600, () => ({
        left: {
          x: 0.38 + (rand() - 0.5) * 0.036,
          y: 0.46 + (rand() - 0.5) * 0.036,
          scale: 0.14 + (rand() - 0.5) * 0.02,
          fingerUpRatio: 0.85 + (rand() - 0.5) * 0.36,
        },
        right: {
          x: 0.62 + (rand() - 0.5) * 0.036,
          y: 0.46 + (rand() - 0.5) * 0.036,
          scale: 0.14 + (rand() - 0.5) * 0.02,
          fingerUpRatio: 0.85 + (rand() - 0.5) * 0.36,
        },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#15: stationary hands tilted slightly forward (relaxed open grip fingerUp ~ 0.48) never shoots', () => {
      const rand = seededRand(215);
      const steps = makeHoldTimeline(2000, () => ({
        left: { x: 0.38, y: 0.48, fingerUpRatio: 0.5 + (rand() - 0.5) * 0.12 },
        right: { x: 0.62, y: 0.48, fingerUpRatio: 0.48 + (rand() - 0.5) * 0.12 },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });
  });

  // =========================================================================
  // GROUP B (Scenarios 16–35): RAISING HANDS, PUMP FAKES, "ATAS BAWAHIN", GUIDE HAND
  // Must produce ZERO accidental shots!
  // =========================================================================
  describe('Group B (16–35): Lifting hands, pump fakes ("atas bawahin"), guide hand -> ZERO shots', () => {
    const liftCases = [
      { id: 16, label: 'fast raise from lap (0.90->0.48 in 180ms)', y0: 0.9, y1: 0.48, dur: 180, fu0: 0.6, fu1: 0.88 },
      { id: 17, label: 'very fast raise to forehead (0.88->0.36 in 140ms)', y0: 0.88, y1: 0.36, dur: 140, fu0: 0.9, fu1: 0.82 },
      { id: 18, label: 'medium raise with finger posture shift (0.95->0.55)', y0: 0.85, y1: 0.46, dur: 260, fu0: 1.05, fu1: 0.62 },
      { id: 19, label: 'raise from dribble where hands enter already moving up fast', y0: 0.82, y1: 0.42, dur: 120, fu0: 0.95, fu1: 0.55 },
      { id: 20, label: 'raise with slight wrist settling at top (1.0->0.58)', y0: 0.86, y1: 0.44, dur: 220, fu0: 1.0, fu1: 0.58 },
      { id: 21, label: 'slow raise while leaning closer to webcam', y0: 0.8, y1: 0.42, dur: 450, fu0: 0.9, fu1: 0.72 },
      { id: 22, label: 'raise right after cooldown reset at nowMs=90000', y0: 0.86, y1: 0.44, dur: 160, fu0: 0.95, fu1: 0.6 },
    ];

    for (const c of liftCases) {
      it(`#${c.id}: ${c.label} never auto-flicks`, () => {
        const steps = makeHoldTimeline(1200, (t) => {
          const p = Math.min(1, t / c.dur);
          const y = c.y0 + (c.y1 - c.y0) * p;
          const fu = c.fu0 + (c.fu1 - c.fu0) * p;
          const sc = 0.13 + p * 0.025;
          return {
            left: { x: 0.38, y, scale: sc, fingerUpRatio: fu },
            right: { x: 0.62, y, scale: sc, fingerUpRatio: fu },
          };
        });
        const res = runRealisticSession(steps, { startClockMs: 90_000 });
        expect(res.shots).toHaveLength(0);
      });
    }

    const pumpCases = [
      { id: 23, label: 'single gentle up-down ("atas bawahin")', amp: 0.12, period: 700, fuBase: 0.85, fuDip: 0.08 },
      { id: 24, label: 'rapid aggressive up-down 3 cycles', amp: 0.18, period: 360, fuBase: 0.86, fuDip: 0.12 },
      { id: 25, label: 'deep knee dip + fast lift to forehead', amp: 0.22, period: 440, fuBase: 0.9, fuDip: 0.14 },
      { id: 26, label: 'up-down with mild natural wrist tilt (0.85 -> 0.58)', amp: 0.15, period: 420, fuBase: 0.85, fuDip: 0.25 },
      { id: 27, label: 'diagonal pump fake left-up to right-down', amp: 0.16, period: 400, fuBase: 0.88, fuDip: 0.12 },
      { id: 28, label: 'double pump fake at high set-point (y=0.38..0.58)', amp: 0.1, period: 320, fuBase: 0.82, fuDip: 0.16 },
      { id: 29, label: 'up-down at high sensitivity (1.35x) without wrist flick', amp: 0.16, period: 380, fuBase: 0.88, fuDip: 0.14 },
    ];

    for (const c of pumpCases) {
      it(`#${c.id}: ${c.label} never misfires`, () => {
        const steps = makeHoldTimeline(2200, (t) => {
          const active = t > 400;
          const phase = active ? ((t - 400) / c.period) * Math.PI * 2 : 0;
          const y = 0.56 - Math.sin(phase) * c.amp;
          const xOff = c.id === 27 ? Math.cos(phase) * 0.08 : 0;
          const fu = c.fuBase - Math.max(0, Math.sin(phase)) * c.fuDip;
          return {
            left: { x: 0.38 + xOff, y, fingerUpRatio: 0.86 },
            right: { x: 0.62 + xOff, y, fingerUpRatio: fu },
          };
        });
        const settings =
          c.id === 29
            ? { ...DEFAULT_PLAYER_SETTINGS, shotSensitivity: 1.35 }
            : DEFAULT_PLAYER_SETTINGS;
        expect(runRealisticSession(steps, { settings }).shots).toHaveLength(0);
      });
    }

    it('#30: guide hand (Left) jerks fast upward & flicks while shooting hand (Right) holds still -> 0 shots', () => {
      const steps = makeHoldTimeline(1600, (t) => {
        const jerk = t >= 600 && t <= 900;
        return {
          left: { x: 0.38, y: jerk ? 0.36 : 0.58, fingerUpRatio: jerk ? -0.2 : 0.88 },
          right: { x: 0.62, y: 0.58, fingerUpRatio: 0.88 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#31: guide hand drops completely off screen while shooting hand holds steady -> 0 shots', () => {
      const steps = makeHoldTimeline(1600, (t) => ({
        left: { x: 0.38, y: 0.54, present: t < 700, fingerUpRatio: 0.88 },
        right: { x: 0.62, y: 0.54, fingerUpRatio: 0.88 },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#32: Left-Handed mode — Right guide hand jerks & flicks while Left shooting hand holds -> 0 shots', () => {
      const steps = makeHoldTimeline(1600, (t) => {
        const jerk = t >= 600 && t <= 900;
        return {
          left: { x: 0.38, y: 0.56, fingerUpRatio: 0.88 },
          right: { x: 0.62, y: jerk ? 0.34 : 0.56, fingerUpRatio: jerk ? -0.25 : 0.88 },
        };
      });
      const res = runRealisticSession(steps, {
        settings: { ...DEFAULT_PLAYER_SETTINGS, shootingHand: 'Left' },
      });
      expect(res.shots).toHaveLength(0);
    });

    it('#33: lowering both hands smoothly down to lap to start dribbling -> 0 shots', () => {
      const steps = makeHoldTimeline(1600, (t) => {
        const p = Math.min(1, Math.max(0, (t - 500) / 300));
        return {
          left: { x: 0.38, y: 0.54 + p * 0.36, fingerUpRatio: 0.85 - p * 0.7 },
          right: { x: 0.62, y: 0.54 + p * 0.36, fingerUpRatio: 0.85 - p * 0.7 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#34: waving both hands fast left-to-right (aiming sweep) -> 0 shots', () => {
      const steps = makeHoldTimeline(1800, (t) => {
        const cx = 0.5 + Math.sin(t / 160) * 0.2;
        return {
          left: { x: cx - 0.12, y: 0.52, fingerUpRatio: 0.84 },
          right: { x: cx + 0.12, y: 0.52, fingerUpRatio: 0.84 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#35: dropping both hands down fast & flicking downward (scratching/adjusting) -> 0 shots', () => {
      const steps = makeHoldTimeline(1400, (t) => {
        const drop = t >= 500;
        const p = drop ? Math.min(1, (t - 500) / 140) : 0;
        return {
          left: { x: 0.38, y: 0.5 + p * 0.28, fingerUpRatio: 0.85 - p * 1.1 },
          right: { x: 0.62, y: 0.5 + p * 0.28, fingerUpRatio: 0.85 - p * 1.1 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });
  });

  // =========================================================================
  // GROUP C (Scenarios 36–55): ADVERSARIAL EDGE CASES & WEBCAM GLITCHES
  // Must produce ZERO accidental shots!
  // =========================================================================
  describe('Group C (36–55): Edge-case webcam glitches & adversarial traps -> ZERO shots', () => {
    it('#36: webcam stutter (220ms dropped frame gap) while holding steady -> 0 shots', () => {
      const steps: FrameStep[] = [];
      for (let t = 0; t <= 1600; t += 45) {
        if (t > 600 && t < 830) continue; // 220ms freeze gap
        steps.push({
          camTs: t,
          left: { x: 0.38, y: 0.48, fingerUpRatio: 0.85 },
          right: { x: 0.62, y: 0.48, fingerUpRatio: t >= 830 ? 0.58 : 0.85 },
        });
      }
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#37: squeezing & releasing fingers without lifting arm -> 0 shots', () => {
      const steps = makeHoldTimeline(1800, (t) => {
        const sq = Math.sin(t / 140);
        return {
          left: { x: 0.38, y: 0.52, openness: 0.5 + sq * 0.4, fingerUpRatio: 0.72 + sq * 0.16 },
          right: { x: 0.62, y: 0.52, openness: 0.5 + sq * 0.4, fingerUpRatio: 0.72 + sq * 0.16 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#38: leaning torso closer to camera while holding steady (scale 0.12 -> 0.19) -> 0 shots', () => {
      const steps = makeHoldTimeline(1800, (t) => {
        const p = Math.min(1, Math.max(0, (t - 500) / 350));
        return {
          left: { x: 0.38, y: 0.46, scale: 0.12 + p * 0.07, fingerUpRatio: 0.86 },
          right: { x: 0.62, y: 0.46, scale: 0.12 + p * 0.07, fingerUpRatio: 0.86 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#39: slight lazy nod of fingers downward slowly over 700ms (0.85 -> 0.25) -> 0 shots', () => {
      const steps = makeHoldTimeline(1800, (t) => {
        const p = Math.min(1, Math.max(0, (t - 500) / 700));
        return {
          left: { x: 0.38, y: 0.48, fingerUpRatio: 0.85 },
          right: { x: 0.62, y: 0.48, fingerUpRatio: 0.85 - p * 0.6 },
        };
      });
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    it('#40: hands enter already in lowered/relaxed posture (fingerUp = 0.1) and stay still -> 0 shots', () => {
      const steps = makeHoldTimeline(1500, () => ({
        left: { x: 0.38, y: 0.56, fingerUpRatio: 0.12 },
        right: { x: 0.62, y: 0.56, fingerUpRatio: 0.1 },
      }));
      expect(runRealisticSession(steps).shots).toHaveLength(0);
    });

    // Scenarios 41–55: 15 Monte-Carlo randomized adversarial non-shot webcam sessions
    // (random noise, slow pans, mild dips, high sensitivity, occasional 1-frame glitches)
    for (let s = 41; s <= 55; s++) {
      it(`#${s}: randomized adversarial non-shot webcam session (seed ${s}) -> 0 false shots`, () => {
        const rand = seededRand(4000 + s);
        const sens = s >= 50 ? 1.3 : 1.0;
        const baseY = 0.38 + rand() * 0.28;
        const glitchFrame = 15 + Math.floor(rand() * 20);
        const steps = makeHoldTimeline(2200, (t, i) => {
          const driftX = Math.sin(t / (350 + s * 10)) * 0.1;
          const driftY = Math.cos(t / (300 + s * 8)) * 0.09; // gentle up/down aiming
          const jx = (rand() - 0.5) * 0.016;
          const jy = (rand() - 0.5) * 0.016;
          const isGlitch = i === glitchFrame;
          const fuR = isGlitch ? 0.15 : 0.84 + (rand() - 0.5) * 0.18;
          return {
            left: {
              x: 0.38 + driftX + jx,
              y: baseY + driftY + jy,
              scale: 0.135 + (rand() - 0.5) * 0.016,
              fingerUpRatio: 0.85 + (rand() - 0.5) * 0.14,
            },
            right: {
              x: 0.62 + driftX - jx,
              y: baseY + driftY + jy,
              scale: 0.135 + (rand() - 0.5) * 0.016,
              fingerUpRatio: fuR,
            },
          };
        });
        const res = runRealisticSession(steps, {
          settings: { ...DEFAULT_PLAYER_SETTINGS, shotSensitivity: sens },
        });
        expect(res.shots).toHaveLength(0);
      });
    }
  });

  // =========================================================================
  // GROUP D (Scenarios 56–85): GENUINE BASKETBALL GOOSENECK FLICK SHOTS
  // Must fire cleanly with realistic, well-calibrated power!
  // =========================================================================
  describe('Group D (56–85): Authentic Photo 1 -> Photo 2 gooseneck shots -> MUST fire accurately', () => {
    // Helper to create an authentic hold -> aim -> lift + gooseneck wrist flick sequence
    const makeFlickTimeline = (params: {
      holdY: number;
      liftDisp: number;
      liftMs: number;
      endFingerUp: number;
      scaleGain: number;
      aimX?: number;
      guideDrops?: boolean;
      leftHanded?: boolean;
    }): FrameStep[] => {
      const cx = params.aimX ?? 0.5;
      const holdMs = 500;
      const liftEnd = holdMs + params.liftMs;
      return makeHoldTimeline(liftEnd + 360, (t) => {
        if (t <= holdMs) {
          return {
            left: { x: cx - 0.12, y: params.holdY, scale: 0.14, openness: 0.65, fingerUpRatio: 0.9 },
            right: { x: cx + 0.12, y: params.holdY, scale: 0.14, openness: 0.65, fingerUpRatio: 0.92 },
          };
        }
        const p = Math.min(1, (t - holdMs) / params.liftMs);
        const y = params.holdY - params.liftDisp * p;
        const sc = 0.14 + params.scaleGain * p;
        const op = 0.65 + 0.28 * p;
        // Wrist snaps cleanly in the upper 70% of the shooting motion
        const snapP = Math.min(1, Math.max(0, (p - 0.15) / 0.85));
        const fu = 0.92 + (params.endFingerUp - 0.92) * snapP;
        const guidePresent = !(params.guideDrops && p > 0.45);

        if (params.leftHanded) {
          return {
            left: { x: cx - 0.12, y, scale: sc, openness: op, fingerUpRatio: fu },
            right: { x: cx + 0.12, y: params.holdY - params.liftDisp * 0.4 * p, scale: 0.14, fingerUpRatio: 0.86, present: guidePresent },
          };
        }
        return {
          left: { x: cx - 0.12, y: params.holdY - params.liftDisp * 0.4 * p, scale: 0.14, fingerUpRatio: 0.86, present: guidePresent },
          right: { x: cx + 0.12, y, scale: sc, openness: op, fingerUpRatio: fu },
        };
      });
    };

    // 56–65: 10 relaxed / comfortable gooseneck shots -> MUST fire & land in balanced sweet spot (NOT 100%!)
    const relaxedShots = [
      { id: 56, holdY: 0.56, liftDisp: 0.1, liftMs: 165, endFingerUp: 0.05, scaleGain: 0.014, aimX: 0.5 },
      { id: 57, holdY: 0.52, liftDisp: 0.09, liftMs: 160, endFingerUp: -0.05, scaleGain: 0.015, aimX: 0.5 },
      { id: 58, holdY: 0.48, liftDisp: 0.08, liftMs: 155, endFingerUp: 0.0, scaleGain: 0.016, aimX: 0.5 },
      { id: 59, holdY: 0.58, liftDisp: 0.11, liftMs: 175, endFingerUp: -0.1, scaleGain: 0.015, aimX: 0.52 },
      { id: 60, holdY: 0.54, liftDisp: 0.095, liftMs: 165, endFingerUp: 0.08, scaleGain: 0.014, aimX: 0.48 },
      { id: 61, holdY: 0.46, liftDisp: 0.075, liftMs: 150, endFingerUp: -0.08, scaleGain: 0.018, aimX: 0.5 },
      { id: 62, holdY: 0.6, liftDisp: 0.12, liftMs: 180, endFingerUp: 0.02, scaleGain: 0.015, aimX: 0.5 },
      { id: 63, holdY: 0.5, liftDisp: 0.085, liftMs: 155, endFingerUp: 0.04, scaleGain: 0.016, aimX: 0.51 },
      { id: 64, holdY: 0.55, liftDisp: 0.1, liftMs: 170, endFingerUp: -0.02, scaleGain: 0.014, aimX: 0.49 },
      { id: 65, holdY: 0.52, liftDisp: 0.09, liftMs: 160, endFingerUp: 0.0, scaleGain: 0.016, aimX: 0.5, guideDrops: true },
    ];

    for (const r of relaxedShots) {
      it(`#${r.id}: relaxed natural gooseneck flick fires cleanly in sweet spot (not maxed at 100%)`, () => {
        const res = runRealisticSession(makeFlickTimeline(r));
        expect(res.shots).toHaveLength(1);
        expect(res.shots[0].powerNormalized).toBeGreaterThanOrEqual(0.32);
        expect(res.shots[0].powerNormalized).toBeLessThanOrEqual(0.76);
      });
    }

    // 66–72: 7 athletic medium-firm jump-shot flicks
    for (let id = 66; id <= 72; id++) {
      it(`#${id}: athletic medium-firm gooseneck shot fires with solid power`, () => {
        const res = runRealisticSession(
          makeFlickTimeline({
            holdY: 0.6,
            liftDisp: 0.15 + (id - 66) * 0.01,
            liftMs: 145,
            endFingerUp: -0.2,
            scaleGain: 0.025,
          }),
        );
        expect(res.shots).toHaveLength(1);
        expect(res.shots[0].powerNormalized).toBeGreaterThanOrEqual(0.42);
      });
    }

    // 73–78: 6 explosive fast hard throws -> MUST register high power (never TOO SOFT!)
    for (let id = 73; id <= 78; id++) {
      it(`#${id}: strong explosive shot registers high power (>= 0.68)`, () => {
        const res = runRealisticSession(
          makeFlickTimeline({
            holdY: 0.66,
            liftDisp: 0.28 + (id - 73) * 0.02,
            liftMs: 120,
            endFingerUp: -0.45,
            scaleGain: 0.048,
          }),
        );
        expect(res.shots).toHaveLength(1);
        expect(res.shots[0].powerNormalized).toBeGreaterThanOrEqual(0.68);
      });
    }

    // 79–83: 5 very gentle soft flips -> MUST fire with soft power (<= 0.45)
    for (let id = 79; id <= 83; id++) {
      it(`#${id}: gentle soft gooseneck flick fires softly (<= 0.48)`, () => {
        const res = runRealisticSession(
          makeFlickTimeline({
            holdY: 0.5,
            liftDisp: 0.052 + (id - 79) * 0.004,
            liftMs: 210,
            endFingerUp: 0.18,
            scaleGain: 0.004,
          }),
        );
        expect(res.shots).toHaveLength(1);
        expect(res.shots[0].powerNormalized).toBeLessThanOrEqual(0.48);
      });
    }

    // 84–85: Left-handed and Right-handed guide-hand peel-off shots
    it('#84: Right-handed set-point gooseneck shot with guide-hand peel-off shoots straight', () => {
      const res = runRealisticSession(
        makeFlickTimeline({
          holdY: 0.48,
          liftDisp: 0.09,
          liftMs: 155,
          endFingerUp: -0.1,
          scaleGain: 0.02,
          guideDrops: true,
        }),
      );
      expect(res.shots).toHaveLength(1);
      expect(Math.abs(res.shots[0].velocity.x)).toBeLessThan(0.12);
    });

    it('#85: Left-handed gooseneck shot with right guide-hand peel-off shoots straight', () => {
      const res = runRealisticSession(
        makeFlickTimeline({
          holdY: 0.5,
          liftDisp: 0.095,
          liftMs: 155,
          endFingerUp: -0.12,
          scaleGain: 0.02,
          guideDrops: true,
          leftHanded: true,
        }),
        { settings: { ...DEFAULT_PLAYER_SETTINGS, shootingHand: 'Left' } },
      );
      expect(res.shots).toHaveLength(1);
      expect(Math.abs(res.shots[0].velocity.x)).toBeLessThan(0.12);
    });
  });

  // =========================================================================
  // GROUP E (Scenarios 86–100): END-TO-END PHYSICS, LANDMARK METRICS & MULTI-SHOT SEQUENCES
  // =========================================================================
  describe('Group E (86–100): End-to-end physics scoring, landmark stability & multi-shot sequences', () => {
    const evalShotInPhysics = (shot: ShotImpulse) => {
      const physics = new BasketballPhysics();
      const scoring = new HoopScoring();
      physics.launch(shot);
      for (let i = 0; i < 320; i++) {
        physics.step(1 / 60);
        const res = scoring.evaluate(physics.getState());
        if (res) return res;
      }
      return null;
    };

    // 86–92: 7 controlled centered gooseneck shots -> MUST physically score through the hoop!
    for (let id = 86; id <= 92; id++) {
      it(`#${id}: controlled centered gooseneck flick scores through real 3D physics`, () => {
        const liftDisp = 0.095 + (id - 86) * 0.008;
        const holdMs = 500;
        const liftMs = 165;
        const steps = makeHoldTimeline(holdMs + liftMs + 320, (t) => {
          if (t <= holdMs) {
            return {
              left: { x: 0.38, y: 0.54, scale: 0.14, openness: 0.65, fingerUpRatio: 0.9 },
              right: { x: 0.62, y: 0.54, scale: 0.14, openness: 0.65, fingerUpRatio: 0.92 },
            };
          }
          const p = Math.min(1, (t - holdMs) / liftMs);
          const snapP = Math.min(1, Math.max(0, (p - 0.15) / 0.85));
          return {
            left: { x: 0.38, y: 0.54 - liftDisp * 0.4 * p, scale: 0.14, fingerUpRatio: 0.86 },
            right: {
              x: 0.62,
              y: 0.54 - liftDisp * p,
              scale: 0.14 + 0.014 * p,
              openness: 0.65 + 0.25 * p,
              fingerUpRatio: 0.92 - 0.92 * snapP,
            },
          };
        });
        const res = runRealisticSession(steps);
        expect(res.shots).toHaveLength(1);
        const outcome = evalShotInPhysics(res.shots[0]);
        expect(outcome).not.toBeNull();
        expect(outcome!.made).toBe(true);
      });
    }

    // 93–95: Aiming accuracy left / right / center
    it('#93: aimed right gooseneck shot curves right (+X velocity toward right target)', () => {
      const steps = makeHoldTimeline(1000, (t) => {
        const p = t > 500 ? Math.min(1, (t - 500) / 160) : 0;
        return {
          left: { x: 0.46, y: 0.56 - 0.04 * p, fingerUpRatio: 0.88 },
          right: { x: 0.7, y: 0.56 - 0.11 * p, fingerUpRatio: 0.92 - 1.0 * p },
        };
      });
      const res = runRealisticSession(steps);
      expect(res.shots).toHaveLength(1);
      expect(res.shots[0].velocity.x).toBeGreaterThan(0.05);
      expect(res.shots[0].aimYawDeg).toBeGreaterThan(0.5);
    });

    it('#94: aimed left gooseneck shot curves left (-X velocity toward left target)', () => {
      const steps = makeHoldTimeline(1000, (t) => {
        const p = t > 500 ? Math.min(1, (t - 500) / 160) : 0;
        return {
          left: { x: 0.3, y: 0.56 - 0.04 * p, fingerUpRatio: 0.88 },
          right: { x: 0.54, y: 0.56 - 0.11 * p, fingerUpRatio: 0.92 - 1.0 * p },
        };
      });
      const res = runRealisticSession(steps);
      expect(res.shots).toHaveLength(1);
      expect(res.shots[0].velocity.x).toBeLessThan(-0.05);
      expect(res.shots[0].aimYawDeg).toBeLessThan(-0.5);
    });

    it('#95: raw landmark computeHandMetrics separates cocked aiming vs gooseneck flick cleanly', () => {
      const makeRaw = (tipOffsetY: number) => {
        const pts = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
        pts[0] = { x: 0.5, y: 0.62, z: 0 }; // wrist
        pts[5] = { x: 0.47, y: 0.5, z: 0 };
        pts[9] = { x: 0.5, y: 0.49, z: 0 };
        pts[13] = { x: 0.53, y: 0.5, z: 0 };
        pts[17] = { x: 0.55, y: 0.52, z: 0 };
        pts[4] = { x: 0.43, y: 0.5, z: 0 };
        pts[8] = { x: 0.47, y: 0.5 + tipOffsetY, z: 0 };
        pts[12] = { x: 0.5, y: 0.49 + tipOffsetY, z: 0 };
        pts[16] = { x: 0.53, y: 0.5 + tipOffsetY, z: 0 };
        pts[20] = { x: 0.55, y: 0.52 + tipOffsetY, z: 0 };
        return pts;
      };
      const cocked = computeHandMetrics(makeRaw(-0.12)); // fingertips well above knuckles
      const gooseneck = computeHandMetrics(makeRaw(+0.03)); // fingertips pitched down past knuckles
      expect(cocked.fingerUpRatio).toBeGreaterThan(0.75);
      expect(gooseneck.fingerUpRatio).toBeLessThan(0.0);
    });

    // 96–100: Multi-shot full-round realistic play sequences (exact shot count — zero phantom shots!)
    for (let id = 96; id <= 100; id++) {
      it(`#${id}: multi-shot arcade play sequence fires ONLY on deliberate flicks (zero phantom shots)`, () => {
        const steps: FrameStep[] = [];
        const pushSegment = (
          startMs: number,
          durMs: number,
          fn: (p: number) => { left: HandSpec; right: HandSpec },
        ) => {
          for (let dt = 0; dt < durMs; dt += 45) {
            const p = dt / Math.max(1, durMs);
            steps.push({ camTs: startMs + dt, ...fn(p) });
          }
        };

        let t = 0;
        // 1. Raise hands from lap (MUST NOT shoot!)
        pushSegment(t, 225, (p) => ({
          left: { x: 0.38, y: 0.88 - 0.34 * p, fingerUpRatio: 0.88 },
          right: { x: 0.62, y: 0.88 - 0.34 * p, fingerUpRatio: 0.88 },
        }));
        t += 225;
        // 2. Hold & pump-fake up/down (MUST NOT shoot!)
        pushSegment(t, 720, (p) => {
          const y = 0.54 - Math.sin(p * Math.PI * 2) * 0.14;
          return {
            left: { x: 0.38, y, fingerUpRatio: 0.86 },
            right: { x: 0.62, y, fingerUpRatio: 0.86 },
          };
        });
        t += 720;
        // 3. Deliberate Shot #1 (MUST shoot!)
        pushSegment(t, 180, (p) => ({
          left: { x: 0.38, y: 0.54 - 0.04 * p, fingerUpRatio: 0.86 },
          right: { x: 0.62, y: 0.54 - 0.11 * p, scale: 0.14 + 0.015 * p, fingerUpRatio: 0.9 - 1.0 * p },
        }));
        t += 180;
        // 4. Cooldown + reset + keep hands still after catch (MUST NOT phantom shoot!)
        pushSegment(t, 1620, () => ({
          left: { x: 0.38, y: 0.56, fingerUpRatio: 0.88 },
          right: { x: 0.62, y: 0.56, fingerUpRatio: 0.88 },
        }));
        t += 1620;
        // 5. Drop hands to dribble (no hands for 900ms), then raise back up (MUST NOT shoot!)
        pushSegment(t, 900, () => ({
          left: { x: 0.38, y: 0.9, present: false },
          right: { x: 0.62, y: 0.9, present: false },
        }));
        t += 900;
        pushSegment(t, 225, (p) => ({
          left: { x: 0.38, y: 0.86 - 0.32 * p, fingerUpRatio: 0.9 },
          right: { x: 0.62, y: 0.86 - 0.32 * p, fingerUpRatio: 0.9 },
        }));
        t += 225;
        // 6. Calm hold 450ms (MUST NOT shoot!)
        pushSegment(t, 450, () => ({
          left: { x: 0.38, y: 0.54, fingerUpRatio: 0.9 },
          right: { x: 0.62, y: 0.54, fingerUpRatio: 0.9 },
        }));
        t += 450;
        // 7. Deliberate Shot #2 (MUST shoot!)
        pushSegment(t, 180, (p) => ({
          left: { x: 0.38, y: 0.54 - 0.04 * p, fingerUpRatio: 0.86 },
          right: { x: 0.62, y: 0.54 - 0.11 * p, scale: 0.14 + 0.015 * p, fingerUpRatio: 0.9 - 1.0 * p },
        }));
        t += 180;
        // 8. Hold still after Shot #2 (MUST NOT phantom shoot!)
        pushSegment(t, 1620, () => ({
          left: { x: 0.38, y: 0.54, fingerUpRatio: 0.88 },
          right: { x: 0.62, y: 0.54, fingerUpRatio: 0.88 },
        }));

        const res = runRealisticSession(steps, {
          startClockMs: 50_000 + id * 1000,
          simulateFlightCvPauseMs: id >= 98 ? 1350 : 0,
        });
        expect(res.shots).toHaveLength(2);
      });
    }
  });
});
