import { describe, expect, it } from 'vitest';
import { extractHeadGyroFromMatrix, type HeadBaseline } from './BodyTracker';
import { CalibrationManager, DEFAULT_CALIBRATION } from './CalibrationManager';
import { GestureRecognizer } from './GestureRecognizer';
import { computeHandMetrics, resolveMirroredHandSide, smoothHand } from './HandTracker';
import type { HandTrackingFrame, TrackedHand } from './types';
import { mapMediaError, selectLaptopCameraDeviceId } from './WebcamService';

function makeRawLandmarks(cx: number, cy: number, spread = 0.08) {
  // 21 landmarks centered roughly around (cx, cy) in raw (unmirrored) space
  const pts = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  pts[0] = { x: cx, y: cy + spread, z: 0 }; // wrist
  pts[5] = { x: cx - spread * 0.4, y: cy, z: 0 };
  pts[9] = { x: cx, y: cy - spread * 0.1, z: 0 };
  pts[13] = { x: cx + spread * 0.4, y: cy, z: 0 };
  pts[17] = { x: cx + spread * 0.7, y: cy + spread * 0.2, z: 0 };
  // fingertips
  pts[4] = { x: cx - spread, y: cy - spread * 0.3, z: 0 };
  pts[8] = { x: cx - spread * 0.5, y: cy - spread * 1.1, z: 0 };
  pts[12] = { x: cx, y: cy - spread * 1.2, z: 0 };
  pts[16] = { x: cx + spread * 0.5, y: cy - spread * 1.1, z: 0 };
  pts[20] = { x: cx + spread * 0.9, y: cy - spread * 0.9, z: 0 };
  return pts;
}

describe('Phase 1 — Computer Vision & Calibration', () => {
  it('mirrors X coordinates so real right-hand movement maps right on screen', () => {
    const raw = makeRawLandmarks(0.25, 0.6); // raw left side = mirrored right side (0.75)
    const metrics = computeHandMetrics(raw);
    expect(metrics.palmCenter.x).toBeGreaterThan(0.65);
    expect(metrics.palmCenter.y).toBeCloseTo(0.62, 1);
    expect(metrics.scale).toBeGreaterThan(0.05);
    expect(metrics.openness).toBeGreaterThan(0.4);
  });

  it('resolves mirrored handedness consistently so Left stays Left and Right stays Right', () => {
    expect(resolveMirroredHandSide('Left', true)).toBe('Left');
    expect(resolveMirroredHandSide('Right', true)).toBe('Right');
    expect(resolveMirroredHandSide('Left', false)).toBe('Right');
    expect(resolveMirroredHandSide('Right', false)).toBe('Left');
  });

  it('smooths hand positions with EMA without lagging wildly', () => {
    const baseMetrics = computeHandMetrics(makeRawLandmarks(0.5, 0.5));
    const prev: TrackedHand = {
      side: 'Right',
      ...baseMetrics,
      confidence: 0.9,
      timestampMs: 100,
    };
    const nextMetrics = computeHandMetrics(makeRawLandmarks(0.3, 0.3));
    const next: TrackedHand = {
      side: 'Right',
      ...nextMetrics,
      confidence: 0.9,
      timestampMs: 133,
    };
    const smoothed = smoothHand(prev, next, 0.5);
    expect(smoothed.palmCenter.x).toBeCloseTo(
      (prev.palmCenter.x + next.palmCenter.x) / 2,
      4,
    );
    expect(smoothed.palmCenter.y).toBeCloseTo(
      (prev.palmCenter.y + next.palmCenter.y) / 2,
      4,
    );
  });

  it('captures two-hand calibration and maps aim offsets relative to calibrated neutral pocket', () => {
    const manager = new CalibrationManager();
    expect(manager.getProfile()).toEqual(DEFAULT_CALIBRATION);

    const leftMetrics = computeHandMetrics(makeRawLandmarks(0.68, 0.65)); // mirrored ~0.32
    const rightMetrics = computeHandMetrics(makeRawLandmarks(0.42, 0.65)); // mirrored ~0.58

    const frame: HandTrackingFrame = {
      left: { side: 'Left', ...leftMetrics, confidence: 0.9, timestampMs: 200 },
      right: { side: 'Right', ...rightMetrics, confidence: 0.9, timestampMs: 200 },
      handCount: 2,
      timestampMs: 200,
      fps: 30,
    };

    const profile = manager.captureFromFrame(frame);
    expect(profile).not.toBeNull();
    expect(profile?.isCalibrated).toBe(true);

    // At calibrated center, aim offset should be (0, 0)
    const neutralAim = manager.mapAimOffset({
      x: profile!.centerX,
      y: profile!.centerY,
    });
    expect(neutralAim.x).toBeCloseTo(0, 5);
    expect(neutralAim.y).toBeCloseTo(0, 5);

    // Moving right and up produces positive x and positive y
    const upRight = manager.mapAimOffset({
      x: profile!.centerX + 0.14,
      y: profile!.centerY - 0.13,
    });
    expect(upRight.x).toBeGreaterThan(0.4);
    expect(upRight.y).toBeGreaterThan(0.4);
  });

  it('maps webcam permission and hardware errors into actionable messages', () => {
    // Provide mock navigator.mediaDevices in Node test env
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getUserMedia: () => Promise.resolve(null) } },
      configurable: true,
    });

    try {
      expect(mapMediaError({ name: 'NotAllowedError' }).code).toBe('PERMISSION_DENIED');
      expect(mapMediaError({ name: 'NotFoundError' }).code).toBe('NO_CAMERA');
      expect(mapMediaError({ name: 'NotReadableError' }).code).toBe('CAMERA_IN_USE');
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: origNav,
        configurable: true,
      });
    }
  });

  it('extracts accurate 6-DOF head gyro axes from 4x4 facial transformation matrix', () => {
    const baseline: HeadBaseline = {
      yaw: 0,
      pitch: 0,
      roll: 0,
      tx: 0,
      ty: 0,
      tz: -55,
      isCalibrated: true,
    };

    const makeColMajorMatrix = (
      fx: number,
      fy: number,
      fz: number,
      ux: number,
      uy: number,
      tx: number,
      ty: number,
      tz: number,
    ) => [1, 0, 0, 0, ux, uy, 0, 0, fx, fy, fz, 0, tx, ty, tz, 1];

    // 1. Turn head LEFT (fx > 0) & nod UP (fy > 0)
    const leftUp = extractHeadGyroFromMatrix(
      makeColMajorMatrix(0.32, 0.2, 0.92, 0, 1, 0, 0, -55),
      baseline,
      true,
    );
    expect(leftUp).not.toBeNull();
    expect(leftUp!.pose.turnYawRad).toBeGreaterThan(0.35); // Three.js +Y = look left
    expect(leftUp!.pose.lookPitchRad).toBeGreaterThan(0.2); // Three.js +X = look up

    // 2. Tilt head RIGHT (ux < 0) & lean RIGHT (raw tx < 0) & closer (tz = -45 vs -55)
    const rightLean = extractHeadGyroFromMatrix(
      makeColMajorMatrix(0, 0, 1, -0.35, 0.93, -10, -6, -45),
      baseline,
      true,
    );
    expect(rightLean).not.toBeNull();
    expect(rightLean!.pose.tiltRollRad).toBeLessThan(-0.08); // Three.js -Z = tilt right
    expect(rightLean!.pose.leanX).toBeGreaterThan(0.5); // +X = lean right
    expect(rightLean!.pose.heightY).toBeLessThan(-0.3); // dipped down
    expect(rightLean!.pose.leanZ).toBeGreaterThan(0.4); // leaned closer
  });

  it('detects 3D forward Z-pitch gooseneck snap even when 2D Y fingertips barely drop (laptop camera angle)', () => {
    const cocked = makeRawLandmarks(0.5, 0.5, 0.1);
    const forwardSnap = makeRawLandmarks(0.5, 0.5, 0.1);
    // Fingertips stay slightly above knuckles in 2D Y, but pitch sharply forward toward webcam (-Z)
    for (const idx of [8, 12, 16]) {
      forwardSnap[idx] = { x: forwardSnap[idx].x, y: 0.45, z: -0.095 };
    }
    const mCocked = computeHandMetrics(cocked);
    const mSnap = computeHandMetrics(forwardSnap);
    expect(mCocked.fingerUpRatio).toBeGreaterThan(0.8);
    expect(mSnap.fingerUpRatio).toBeLessThan(0.3);
  });

  it('stays locked onto shooting hand for up to 1.2s if guide hand peels off early before flicking', () => {
    const cal = new CalibrationManager();
    const rec = new GestureRecognizer();
    const mk = (side: 'Left' | 'Right', x: number, y: number, fu: number, ts: number): TrackedHand => ({
      side,
      ...computeHandMetrics(makeRawLandmarks(1 - x, y)),
      palmCenter: { x, y },
      fingerUpRatio: fu,
      confidence: 0.9,
      timestampMs: ts,
    });

    // Both hands hold calmly
    rec.update({ left: mk('Left', 0.38, 0.54, 0.9, 1000), right: mk('Right', 0.62, 0.54, 0.9, 1000), handCount: 2, timestampMs: 1000, fps: 20 }, cal, true, 1000);
    rec.update({ left: mk('Left', 0.38, 0.54, 0.9, 1060), right: mk('Right', 0.62, 0.54, 0.9, 1060), handCount: 2, timestampMs: 1060, fps: 20 }, cal, true, 1060);

    // Guide hand occluded/peels off for 700ms while shooting hand aims then flicks!
    const aim1 = rec.update({ left: null, right: mk('Right', 0.62, 0.54, 0.88, 1700), handCount: 1, timestampMs: 1700, fps: 20 }, cal, true, 1700);
    expect(aim1.state === 'HOLDING' || aim1.state === 'AIMING').toBe(true);

    const s1 = rec.update({ left: null, right: mk('Right', 0.62, 0.49, 0.45, 1760), handCount: 1, timestampMs: 1760, fps: 20 }, cal, true, 1760);
    const s2 = rec.update({ left: null, right: mk('Right', 0.62, 0.44, 0.12, 1820), handCount: 1, timestampMs: 1820, fps: 20 }, cal, true, 1820);
    const s3 = rec.update({ left: null, right: mk('Right', 0.62, 0.43, 0.1, 1880), handCount: 1, timestampMs: 1880, fps: 20 }, cal, true, 1880);
    expect(s1.triggeredShot ?? s2.triggeredShot ?? s3.triggeredShot).not.toBeNull();
  });

  it('catches a fast decisive 1-frame athletic flick even if hand exits webcam top on the very next frame', () => {
    const cal = new CalibrationManager();
    const rec = new GestureRecognizer();
    const mk = (side: 'Left' | 'Right', x: number, y: number, fu: number, ts: number): TrackedHand => ({
      side,
      ...computeHandMetrics(makeRawLandmarks(1 - x, y)),
      palmCenter: { x, y },
      fingerUpRatio: fu,
      confidence: 0.9,
      timestampMs: ts,
    });

    rec.update({ left: mk('Left', 0.38, 0.56, 0.9, 2000), right: mk('Right', 0.62, 0.56, 0.9, 2000), handCount: 2, timestampMs: 2000, fps: 18 }, cal, true, 2000);
    rec.update({ left: mk('Left', 0.38, 0.56, 0.9, 2060), right: mk('Right', 0.62, 0.56, 0.9, 2060), handCount: 2, timestampMs: 2060, fps: 18 }, cal, true, 2060);
    // 1 fast upward gooseneck frame -> hand exits frame on next tick
    const f1 = rec.update({ left: mk('Left', 0.38, 0.49, 0.85, 2125), right: mk('Right', 0.62, 0.46, 0.2, 2125), handCount: 2, timestampMs: 2125, fps: 18 }, cal, true, 2125);
    const f2 = rec.update({ left: mk('Left', 0.38, 0.49, 0.85, 2190), right: null, handCount: 1, timestampMs: 2190, fps: 18 }, cal, true, 2190);
    expect(f1.triggeredShot ?? f2.triggeredShot).not.toBeNull();
  });

  it('fires cleanly at the END of a 12 FPS 1-motion shot (Photo 1 -> 2 -> 3 -> 4) even when palm dips slightly on gooseneck snap', () => {
    const cal = new CalibrationManager();
    const rec = new GestureRecognizer();
    const mk = (side: 'Left' | 'Right', x: number, y: number, fu: number, ts: number): TrackedHand => ({
      side,
      ...computeHandMetrics(makeRawLandmarks(1 - x, y)),
      palmCenter: { x, y },
      fingerUpRatio: fu,
      confidence: 0.9,
      timestampMs: ts,
    });

    // Exact 12 FPS (83ms/frame) replay of user's 4 photos:
    // Photo 1 -> 2 -> 3: smooth 1-motion lift with fingers UP (MUST NOT fire early!)
    const preFrames = [
      { ts: 5000, ly: 0.65, ry: 0.68, fu: 0.95 }, // Photo 1 hold
      { ts: 5083, ly: 0.65, ry: 0.68, fu: 0.95 }, // settle
      { ts: 5166, ly: 0.61, ry: 0.64, fu: 0.95 }, // rising
      { ts: 5249, ly: 0.58, ry: 0.62, fu: 0.95 }, // Photo 2
      { ts: 5332, ly: 0.55, ry: 0.59, fu: 0.95 }, // rising
      { ts: 5415, ly: 0.53, ry: 0.57, fu: 0.95 }, // Photo 3 apex (still cocked -> MUST NOT shoot!)
    ];
    for (const pf of preFrames) {
      const out = rec.update(
        {
          left: mk('Left', 0.38, pf.ly, 0.9, pf.ts),
          right: mk('Right', 0.62, pf.ry, pf.fu, pf.ts),
          handCount: 2,
          timestampMs: pf.ts,
          fps: 12,
        },
        cal,
        true,
        pf.ts,
      );
      expect(out.triggeredShot).toBeNull();
    }

    // Photo 4: end of 1-motion — wrist snaps flat into gooseneck while palm center dips +0.02 (0.57 -> 0.59)
    const p4a = rec.update(
      {
        left: mk('Left', 0.38, 0.55, 0.9, 5498),
        right: mk('Right', 0.62, 0.59, 0.05, 5498),
        handCount: 2,
        timestampMs: 5498,
        fps: 12,
      },
      cal,
      true,
      5498,
    );
    const p4b = rec.update(
      {
        left: mk('Left', 0.38, 0.56, 0.9, 5581),
        right: mk('Right', 0.62, 0.59, 0.02, 5581),
        handCount: 2,
        timestampMs: 5581,
        fps: 12,
      },
      cal,
      true,
      5581,
    );
    const shot = p4a.triggeredShot ?? p4b.triggeredShot;
    expect(shot).not.toBeNull();
    expect(shot!.powerNormalized).toBeGreaterThanOrEqual(0.35);
    expect(shot!.powerNormalized).toBeLessThanOrEqual(0.75);
  });

  it('prefers laptop built-in webcam over phone / virtual cameras (Phone Link, DroidCam, iPhone)', () => {
    const picked1 = selectLaptopCameraDeviceId([
      { kind: 'videoinput', deviceId: 'phone-1', label: 'Windows Virtual Camera (Phone Link)' },
      { kind: 'videoinput', deviceId: 'phone-2', label: 'DroidCam Video' },
      { kind: 'videoinput', deviceId: 'laptop-1', label: 'HP TrueVision HD Camera' },
    ]);
    expect(picked1).toBe('laptop-1');

    const picked2 = selectLaptopCameraDeviceId([
      { kind: 'videoinput', deviceId: 'phone-3', label: 'Samsung Galaxy S24 Camera' },
      { kind: 'videoinput', deviceId: 'laptop-2', label: 'Integrated Webcam (0c45:672e)' },
    ]);
    expect(picked2).toBe('laptop-2');

    // Empty labels before permission -> returns null cleanly
    expect(
      selectLaptopCameraDeviceId([{ kind: 'videoinput', deviceId: 'a', label: '' }]),
    ).toBeNull();
  });
});
