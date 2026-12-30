import { describe, expect, it } from 'vitest';
import { CalibrationManager } from '../cv/CalibrationManager';
import { GestureRecognizer } from '../cv/GestureRecognizer';
import { OneEuroFilter } from '../cv/OneEuroFilter';
import type { HandTrackingFrame, TrackedHand } from '../cv/types';
import { DEFAULT_PLAYER_SETTINGS } from '../game/PlayerSettings';
import { BasketballPhysics } from './BasketballPhysics';
import { COURT } from './constants';

function makeTrackedHand(side: 'Left' | 'Right', x: number, y: number, ts: number): TrackedHand {
  const landmarks = Array.from({ length: 21 }, () => ({ x, y, z: 0 }));
  return {
    side,
    landmarks,
    palmCenter: { x, y },
    wrist: { x, y: y + 0.08 },
    scale: 0.14,
    openness: 0.65,
    confidence: 0.95,
    timestampMs: ts,
  };
}

function makeFrame(midX: number, midY: number, ts: number): HandTrackingFrame {
  return {
    left: makeTrackedHand('Left', midX - 0.12, midY, ts),
    right: makeTrackedHand('Right', midX + 0.12, midY, ts),
    handCount: 2,
    timestampMs: ts,
    fps: 30,
  };
}

describe('Phase 3 — Shooting Gesture Recognition & Basketball Physics', () => {
  it('transitions WAITING -> HOLDING -> AIMING -> SHOOTING -> COOLDOWN -> RESET cleanly', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer({ cooldownMs: 500, resetDurationMs: 200 });

    // Waiting with no hands
    let out = recognizer.update(null, cal, true, 0);
    expect(out.state).toBe('WAITING_FOR_HANDS');

    // Holding steady at neutral center
    out = recognizer.update(makeFrame(0.5, 0.62, 100), cal, true, 100);
    expect(out.state).toBe('HOLDING');
    expect(out.triggeredShot).toBeNull();

    // Aiming slightly right (2 calm frames so aim-lock settles cleanly)
    recognizer.update(makeFrame(0.57, 0.62, 130), cal, true, 130);
    out = recognizer.update(makeFrame(0.57, 0.62, 155), cal, true, 155);
    expect(out.state).toBe('AIMING');
    expect(out.aimOffset.x).toBeGreaterThan(0.14);

    // Genuine upward shooting stroke over ~90ms (y drops from 0.62 -> 0.44)
    recognizer.update(makeFrame(0.57, 0.56, 190), cal, true, 190);
    out = recognizer.update(makeFrame(0.57, 0.44, 235), cal, true, 235);
    expect(out.state).toBe('SHOOTING');
    expect(out.triggeredShot).not.toBeNull();
    expect(out.triggeredShot!.velocity.y).toBeGreaterThan(4.5);
    expect(out.triggeredShot!.velocity.z).toBeLessThan(-3.0);
    expect(out.triggeredShot!.velocity.x).toBeGreaterThan(0.05); // aimed right!

    // Immediate next frame enters COOLDOWN and prevents accidental double-shooting
    out = recognizer.update(makeFrame(0.56, 0.30, 260), cal, true, 260);
    expect(out.state).toBe('COOLDOWN');
    expect(out.triggeredShot).toBeNull();

    // After cooldown expires -> RESET
    out = recognizer.update(makeFrame(0.5, 0.62, 800), cal, true, 800);
    expect(out.state).toBe('RESET');

    // After reset finishes -> back to HOLDING
    out = recognizer.update(makeFrame(0.5, 0.62, 1050), cal, true, 1050);
    expect(out.state).toBe('HOLDING');
  });

  it('supports natural real basketball shooting: set-point push + guide-hand release', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();

    // 1. Hold ball with both hands at chest/forehead set-point
    recognizer.update(makeFrame(0.5, 0.52, 100), cal, true, 100);
    recognizer.update(makeFrame(0.5, 0.50, 140), cal, true, 140);

    // 2. Guide hand (Left) comes off the ball while shooting hand (Right) pushes forward (scale increases) and flicks up!
    const rightShootingHand1: TrackedHand = {
      ...makeTrackedHand('Right', 0.54, 0.47, 180),
      scale: 0.165,
      openness: 0.78,
    };
    const rightShootingHand2: TrackedHand = {
      ...makeTrackedHand('Right', 0.54, 0.44, 220),
      scale: 0.195,
      openness: 0.92,
    };

    const out1 = recognizer.update(
      { left: null, right: rightShootingHand1, handCount: 1, timestampMs: 180, fps: 30 },
      cal,
      true,
      180,
    );
    const out2 = recognizer.update(
      { left: null, right: rightShootingHand2, handCount: 1, timestampMs: 220, fps: 30 },
      cal,
      true,
      220,
    );

    const shotFrame = out1.triggeredShot ? out1 : out2;
    expect(shotFrame.state).toBe('SHOOTING');
    expect(shotFrame.shootingSide).toBe('Right');
    expect(shotFrame.triggeredShot).not.toBeNull();
    expect(shotFrame.triggeredShot!.velocity.y).toBeGreaterThan(4.5);
    // Straight center aim must NOT veer crooked when guide hand leaves the ball!
    expect(Math.abs(shotFrame.triggeredShot!.velocity.x)).toBeLessThan(0.08);
  });

  it('prevents guide hand movement from hijacking or falsely triggering a shot', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();
    const rightHanded = { ...DEFAULT_PLAYER_SETTINGS, shootingHand: 'Right' as const };

    // Hold ball calmly at center
    recognizer.update(makeFrame(0.5, 0.62, 100), cal, true, 100, rightHanded);
    recognizer.update(makeFrame(0.5, 0.62, 140), cal, true, 140, rightHanded);

    // Only the Left (guide) hand jerks upward while Right (shooting) hand stays still!
    const out1 = recognizer.update(
      {
        left: makeTrackedHand('Left', 0.38, 0.50, 180),
        right: makeTrackedHand('Right', 0.62, 0.62, 180),
        handCount: 2,
        timestampMs: 180,
        fps: 30,
      },
      cal,
      true,
      180,
      rightHanded,
    );
    const out2 = recognizer.update(
      {
        left: makeTrackedHand('Left', 0.38, 0.44, 220),
        right: makeTrackedHand('Right', 0.62, 0.62, 220),
        handCount: 2,
        timestampMs: 220,
        fps: 30,
      },
      cal,
      true,
      220,
      rightHanded,
    );

    expect(out1.shootingSide).toBe('Right');
    expect(out2.shootingSide).toBe('Right');
    // Left guide hand jerking alone while Right shooting hand is steady must NEVER trigger a shot
    expect(out1.triggeredShot).toBeNull();
    expect(out2.triggeredShot).toBeNull();

    // Also verify OneEuroFilter dampens slow jitter cleanly
    const filter = new OneEuroFilter(1.5, 0.08);
    const f1 = filter.filter(0.5, 0.0);
    const f2 = filter.filter(0.52, 0.033);
    expect(f1).toBe(0.5);
    expect(f2).toBeLessThan(0.512);
    expect(f2).toBeGreaterThan(0.5);
  });

  it('does NOT auto-flick when raising hands from resting/dribbling up into holding position', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();

    // Start dribbling (no hands)
    recognizer.update(null, cal, true, 0);

    // Rapidly lift both hands from bottom of frame (y = 0.86) up to chest hold (y = 0.58)
    const liftFrames = [
      { y: 0.86, ts: 100 },
      { y: 0.76, ts: 133 },
      { y: 0.66, ts: 166 },
      { y: 0.58, ts: 200 },
    ];
    for (const f of liftFrames) {
      const out = recognizer.update(makeFrame(0.5, f.y, f.ts), cal, true, f.ts);
      expect(out.triggeredShot).toBeNull();
    }

    // Hold steady at chest (calm beat) -> still no accidental shot
    const hold1 = recognizer.update(makeFrame(0.5, 0.58, 240), cal, true, 240);
    const hold2 = recognizer.update(makeFrame(0.5, 0.58, 290), cal, true, 290);
    expect(hold1.triggeredShot).toBeNull();
    expect(hold2.triggeredShot).toBeNull();
  });

  it('captures peak upward velocity on a strong accelerating stroke instead of firing TOO SOFT on ramp-up', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();

    // Settle calmly in holding pocket
    recognizer.update(makeFrame(0.5, 0.64, 0), cal, true, 0);
    recognizer.update(makeFrame(0.5, 0.64, 40), cal, true, 40);
    recognizer.update(makeFrame(0.5, 0.64, 80), cal, true, 80);

    // Realistic accelerating strong basketball shot across 3 webcam frames
    const f1 = recognizer.update(makeFrame(0.5, 0.56, 115), cal, true, 115); // crosses arm threshold
    const f2 = recognizer.update(makeFrame(0.5, 0.44, 150), cal, true, 150); // peak burst
    const f3 = recognizer.update(makeFrame(0.5, 0.40, 185), cal, true, 185); // follow-through decel

    const shot = f1.triggeredShot ?? f2.triggeredShot ?? f3.triggeredShot;
    expect(shot).not.toBeNull();
    // Must measure genuine strong peak power (not stuck at 22-30% TOO SOFT!)
    expect(shot!.powerNormalized).toBeGreaterThanOrEqual(0.6);
  });

  it('does NOT trigger a shot when moving hands up and down ("atas bawahin") without a wrist flick, and DOES shoot on a gooseneck flick', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();

    const makePosturedFrame = (y: number, fingerUpRatio: number, ts: number): HandTrackingFrame => ({
      left: { ...makeTrackedHand('Left', 0.38, y, ts), fingerUpRatio: 0.85 },
      right: { ...makeTrackedHand('Right', 0.62, y, ts), fingerUpRatio },
      handCount: 2,
      timestampMs: ts,
      fps: 30,
    });

    // 1. Settle in cocked "ngeker" aiming pose
    recognizer.update(makePosturedFrame(0.64, 0.92, 0), cal, true, 0);
    recognizer.update(makePosturedFrame(0.64, 0.92, 45), cal, true, 45);

    // 2. Pump-fake / move hands rapidly up & down while keeping wrist cocked (no gooseneck snap)
    const pumpFrames = [
      { y: 0.54, ts: 90 },
      { y: 0.44, ts: 130 },
      { y: 0.58, ts: 175 },
      { y: 0.68, ts: 220 },
      { y: 0.50, ts: 265 },
      { y: 0.42, ts: 305 },
    ];
    for (const pf of pumpFrames) {
      const out = recognizer.update(makePosturedFrame(pf.y, 0.88, pf.ts), cal, true, pf.ts);
      expect(out.triggeredShot).toBeNull();
    }

    // 3. Relaxed gooseneck wrist flick (fingerUpRatio snaps down smoothly from 0.88 -> 0.50 -> 0.15)
    //    Should land in the realistic sweet spot (~40-65%), NOT maxed out at 100%!
    const r1 = recognizer.update(makePosturedFrame(0.39, 0.5, 345), cal, true, 345);
    const r2 = recognizer.update(makePosturedFrame(0.37, 0.15, 390), cal, true, 390);
    const r3 = recognizer.update(makePosturedFrame(0.37, 0.12, 435), cal, true, 435);
    const shot = r1.triggeredShot ?? r2.triggeredShot ?? r3.triggeredShot;
    expect(shot).not.toBeNull();
    expect(shot!.powerNormalized).toBeGreaterThanOrEqual(0.35);
    expect(shot!.powerNormalized).toBeLessThanOrEqual(0.75);
  });

  it('does NOT trigger a shot on tiny hand jitter', () => {
    const cal = new CalibrationManager();
    const recognizer = new GestureRecognizer();

    for (let i = 0; i < 10; i++) {
      const jitterY = 0.62 + (i % 2 === 0 ? 0.008 : -0.008);
      const out = recognizer.update(makeFrame(0.5, jitterY, i * 33), cal, true, i * 33);
      expect(out.triggeredShot).toBeNull();
    }
  });

  it('simulates realistic gravity, floor bounce, and spin', () => {
    const physics = new BasketballPhysics();
    physics.launch({
      shotId: 1,
      releasePosition: { x: 0, y: 2.0, z: 2.0 },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: -12, y: 0, z: 0 },
      powerNormalized: 0.5,
      aimYawDeg: 0,
      launchPitchDeg: 52,
    });

    let sawFloorBounce = false;
    for (let i = 0; i < 90; i++) {
      const events = physics.step(1 / 60);
      if (events.some((e) => e.type === 'floor')) {
        sawFloorBounce = true;
        break;
      }
    }

    expect(sawFloorBounce).toBe(true);
    expect(physics.getState().velocity.y).toBeGreaterThan(2.5); // bounced upward
    expect(physics.getState().hitFloor).toBe(true);
  });

  it('detects realistic backboard rebound and steel rim torus deflection', () => {
    const physics = new BasketballPhysics();

    // Shoot directly into backboard center
    physics.launch({
      shotId: 2,
      releasePosition: { x: 0, y: 3.4, z: 0.5 },
      velocity: { x: 0, y: 0.5, z: -6.0 },
      angularVelocity: { x: -14, y: 0, z: 0 },
      powerNormalized: 0.6,
      aimYawDeg: 0,
      launchPitchDeg: 50,
    });

    let hitBackboard = false;
    for (let i = 0; i < 30; i++) {
      const events = physics.step(1 / 60);
      if (events.some((e) => e.type === 'backboard')) {
        hitBackboard = true;
        break;
      }
    }
    expect(hitBackboard).toBe(true);
    expect(physics.getState().velocity.z).toBeGreaterThan(0); // bounced back toward +Z

    // Drop ball onto front steel rim edge (z = +RIM_RADIUS)
    physics.launch({
      shotId: 3,
      releasePosition: { x: 0, y: COURT.HOOP_Y + 0.45, z: COURT.RIM_RADIUS + 0.04 },
      velocity: { x: 0, y: -2.0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      powerNormalized: 0.4,
      aimYawDeg: 0,
      launchPitchDeg: 50,
    });

    let hitRim = false;
    for (let i = 0; i < 30; i++) {
      const events = physics.step(1 / 60);
      if (events.some((e) => e.type === 'rim')) {
        hitRim = true;
        break;
      }
    }
    expect(hitRim).toBe(true);
    expect(physics.getState().velocity.z).toBeGreaterThan(0.2); // deflected outward off front iron
  });
});
