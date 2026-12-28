import type { CalibrationProfile, HandTrackingFrame, Vec2 } from './types';

export const DEFAULT_CALIBRATION: CalibrationProfile = {
  centerX: 0.5,
  centerY: 0.62,
  baselineSpan: 0.24,
  baselineScale: 0.14,
  isCalibrated: false,
};

export class CalibrationManager {
  private profile: CalibrationProfile = { ...DEFAULT_CALIBRATION };

  public getProfile(): CalibrationProfile {
    return { ...this.profile };
  }

  public reset(): void {
    this.profile = { ...DEFAULT_CALIBRATION };
  }

  public captureFromFrame(frame: HandTrackingFrame): CalibrationProfile | null {
    if (!frame.left || !frame.right) {
      return null;
    }

    const centerX = (frame.left.palmCenter.x + frame.right.palmCenter.x) * 0.5;
    const centerY = (frame.left.palmCenter.y + frame.right.palmCenter.y) * 0.5;
    const baselineSpan = Math.max(
      0.08,
      Math.hypot(
        frame.right.palmCenter.x - frame.left.palmCenter.x,
        frame.right.palmCenter.y - frame.left.palmCenter.y,
      ),
    );
    const baselineScale = Math.max(0.05, (frame.left.scale + frame.right.scale) * 0.5);

    this.profile = {
      centerX,
      centerY,
      baselineSpan,
      baselineScale,
      isCalibrated: true,
    };

    return this.getProfile();
  }

  /**
   * Maps raw mirrored palm midpoint to calibrated aim offset:
   * x in [-1, 1] (right positive), y in [-1, 1] (up positive).
   */
  public mapAimOffset(midpoint: Vec2): Vec2 {
    const rawX = (midpoint.x - this.profile.centerX) / 0.28;
    const rawY = (this.profile.centerY - midpoint.y) / 0.26;

    return {
      x: Math.max(-1, Math.min(1, rawX)),
      y: Math.max(-1, Math.min(1, rawY)),
    };
  }

  /**
   * Maps average hand scale relative to calibrated baseline into a normalized depth push [-1..1].
   */
  public mapDepthOffset(avgScale: number): number {
    const ratio = (avgScale - this.profile.baselineScale) / Math.max(0.05, this.profile.baselineScale);
    return Math.max(-1, Math.min(1, ratio * 1.4));
  }
}
