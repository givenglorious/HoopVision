import { describe, expect, it } from 'vitest';
import { extractHeadGyroFromMatrix, type HeadBaseline } from './BodyTracker';
import { CalibrationManager, DEFAULT_CALIBRATION } from './CalibrationManager';
import { computeHandMetrics, resolveMirroredHandSide, smoothHand } from './HandTracker';
import type { HandTrackingFrame, TrackedHand } from './types';
import { mapMediaError } from './WebcamService';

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
});
