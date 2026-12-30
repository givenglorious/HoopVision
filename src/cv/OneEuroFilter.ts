/**
 * One-Euro Filter (Casiez et al., CHI 2012) for low-jitter, low-latency hand tracking.
 * Smooths aggressively when hands are still (aiming), and opens bandwidth instantly
 * during rapid shooting motions so there is zero sluggish lag on release.
 */
export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private prevValue: number | null = null;
  private prevDeriv = 0;
  private prevTimeSec: number | null = null;

  constructor(minCutoff = 1.6, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  public filter(value: number, timestampSec: number): number {
    if (this.prevValue === null || this.prevTimeSec === null) {
      this.prevValue = value;
      this.prevDeriv = 0;
      this.prevTimeSec = timestampSec;
      return value;
    }

    const dt = Math.max(1 / 120, Math.min(0.15, timestampSec - this.prevTimeSec));
    this.prevTimeSec = timestampSec;

    const rawDeriv = (value - this.prevValue) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const filteredDeriv = aD * rawDeriv + (1 - aD) * this.prevDeriv;
    this.prevDeriv = filteredDeriv;

    const cutoff = this.minCutoff + this.beta * Math.abs(filteredDeriv);
    const a = this.alpha(cutoff, dt);
    const filtered = a * value + (1 - a) * this.prevValue;
    this.prevValue = filtered;
    return filtered;
  }

  public reset(): void {
    this.prevValue = null;
    this.prevDeriv = 0;
    this.prevTimeSec = null;
  }
}

export class HandFilterBank {
  // Higher beta on Y & fingerUp lets genuine upward flicks & wrist snaps pass with zero damping while calm aiming stays rock-steady
  private readonly palmX = new OneEuroFilter(1.5, 0.55);
  private readonly palmY = new OneEuroFilter(1.8, 1.65);
  private readonly wristX = new OneEuroFilter(1.4, 0.55);
  private readonly wristY = new OneEuroFilter(1.8, 1.65);
  private readonly scale = new OneEuroFilter(1.2, 0.25);
  private readonly openness = new OneEuroFilter(1.8, 0.45);
  private readonly fingerUp = new OneEuroFilter(2.2, 2.2);

  public filterMetrics(
    palmX: number,
    palmY: number,
    wristX: number,
    wristY: number,
    scale: number,
    openness: number,
    fingerUpRatio: number,
    timestampMs: number,
  ) {
    const t = timestampMs / 1000;
    return {
      palmCenter: {
        x: this.palmX.filter(palmX, t),
        y: this.palmY.filter(palmY, t),
      },
      wrist: {
        x: this.wristX.filter(wristX, t),
        y: this.wristY.filter(wristY, t),
      },
      scale: this.scale.filter(scale, t),
      openness: this.openness.filter(openness, t),
      fingerUpRatio: this.fingerUp.filter(fingerUpRatio, t),
    };
  }

  public reset(): void {
    this.palmX.reset();
    this.palmY.reset();
    this.wristX.reset();
    this.wristY.reset();
    this.scale.reset();
    this.openness.reset();
    this.fingerUp.reset();
  }
}
