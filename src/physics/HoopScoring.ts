import type { BasketballBodyState } from './BasketballPhysics';
import { COURT } from './constants';

export type ShotClassification = 'SWISH' | 'BANK SHOT' | 'BUCKET' | 'RIM OUT' | 'MISS';

export interface ShotOutcome {
  shotId: number;
  made: boolean;
  points: number;
  classification: ShotClassification;
}

interface ActiveShotTracker {
  shotId: number;
  enteredUpperPlane: boolean;
  cameFromBelowNet: boolean;
  disqualifiedFromBelow: boolean;
}

const UPPER_PLANE_Y = COURT.HOOP_Y;
const LOWER_CONFIRM_Y = COURT.HOOP_Y - 0.18;
const MISS_BELOW_Y = COURT.HOOP_Y - 0.9;
const MAX_FLIGHT_SECONDS = 5.2;

export class HoopScoring {
  private readonly resolvedShotIds = new Set<number>();
  private activeTracker: ActiveShotTracker | null = null;

  public reset(): void {
    this.resolvedShotIds.clear();
    this.activeTracker = null;
  }

  public hasResolved(shotId: number): boolean {
    return this.resolvedShotIds.has(shotId);
  }

  /**
   * Evaluates actual physical ball-to-hoop pass-through on every physics frame.
   * Returns a ShotOutcome at most ONCE per shotId.
   */
  public evaluate(body: BasketballBodyState): ShotOutcome | null {
    if (!body.isInFlight || body.shotId <= 0) {
      return null;
    }

    // Strict duplicate scoring / duplicate resolution guard
    if (this.resolvedShotIds.has(body.shotId)) {
      return null;
    }

    if (!this.activeTracker || this.activeTracker.shotId !== body.shotId) {
      this.activeTracker = {
        shotId: body.shotId,
        enteredUpperPlane: false,
        cameFromBelowNet: false,
        disqualifiedFromBelow: false,
      };
    }

    const prev = body.prevPosition;
    const curr = body.position;
    const tracker = this.activeTracker;

    // 1. Disqualify shots that truly rise UPWARD through the net from underneath the hoop
    //    (without falsely disqualifying a top-down rim rattle that briefly dips & bounces on the iron).
    if (prev.y <= LOWER_CONFIRM_Y && curr.y > LOWER_CONFIRM_Y) {
      const denom = curr.y - prev.y;
      const t = denom > 1e-6 ? (LOWER_CONFIRM_Y - prev.y) / denom : 0.5;
      const crossX = prev.x + (curr.x - prev.x) * t;
      const crossZ = prev.z + (curr.z - prev.z) * t;
      const horizDist = Math.hypot(crossX - COURT.HOOP_X, crossZ - COURT.HOOP_Z);
      if (horizDist <= COURT.RIM_RADIUS + 0.06) {
        tracker.cameFromBelowNet = true;
      }
    }

    if (prev.y <= UPPER_PLANE_Y && curr.y > UPPER_PLANE_Y) {
      const denom = curr.y - prev.y;
      const t = denom > 1e-6 ? (UPPER_PLANE_Y - prev.y) / denom : 0.5;
      const crossX = prev.x + (curr.x - prev.x) * t;
      const crossZ = prev.z + (curr.z - prev.z) * t;
      const horizDist = Math.hypot(crossX - COURT.HOOP_X, crossZ - COURT.HOOP_Z);
      if (
        horizDist <= COURT.RIM_RADIUS + 0.04 &&
        (tracker.cameFromBelowNet || (!body.hitRim && body.velocity.y > 1.2))
      ) {
        tracker.disqualifiedFromBelow = true;
      }
    }

    // 2. Detect downward crossing of upper rim opening plane (y = HOOP_Y)
    if (
      !tracker.disqualifiedFromBelow &&
      !tracker.enteredUpperPlane &&
      prev.y >= UPPER_PLANE_Y &&
      curr.y < UPPER_PLANE_Y
    ) {
      const denom = prev.y - curr.y;
      const t = denom > 1e-6 ? (prev.y - UPPER_PLANE_Y) / denom : 0.5;
      const crossX = prev.x + (curr.x - prev.x) * t;
      const crossZ = prev.z + (curr.z - prev.z) * t;
      const horizDist = Math.hypot(crossX - COURT.HOOP_X, crossZ - COURT.HOOP_Z);

      if (horizDist <= COURT.RIM_RADIUS - 0.015) {
        tracker.enteredUpperPlane = true;
      }
    }

    // 3. Confirm downward pass-through at lower net plane (y = HOOP_Y - 0.28)
    if (
      tracker.enteredUpperPlane &&
      !tracker.disqualifiedFromBelow &&
      prev.y >= LOWER_CONFIRM_Y &&
      curr.y < LOWER_CONFIRM_Y
    ) {
      const denom = prev.y - curr.y;
      const t = denom > 1e-6 ? (prev.y - LOWER_CONFIRM_Y) / denom : 0.5;
      const crossX = prev.x + (curr.x - prev.x) * t;
      const crossZ = prev.z + (curr.z - prev.z) * t;
      const horizDist = Math.hypot(crossX - COURT.HOOP_X, crossZ - COURT.HOOP_Z);

      if (horizDist <= COURT.RIM_RADIUS + 0.09) {
        this.resolvedShotIds.add(body.shotId);
        let classification: ShotClassification = 'SWISH';
        if (body.hitBackboard) {
          classification = 'BANK SHOT';
        } else if (body.hitRim) {
          classification = 'BUCKET';
        }
        return {
          shotId: body.shotId,
          made: true,
          points: COURT.POINTS_PER_BASKET,
          classification,
        };
      }
    }

    // 4. Detect genuine MISS (only after ball has peaked/fallen or hit floor/timed out)
    const fellPastHoopWithoutEntering =
      !tracker.enteredUpperPlane &&
      body.velocity.y < 0 &&
      curr.y < MISS_BELOW_Y &&
      body.flightTime > 0.35;

    const timedOut = body.flightTime >= MAX_FLIGHT_SECONDS;

    if (body.hitFloor || fellPastHoopWithoutEntering || timedOut) {
      this.resolvedShotIds.add(body.shotId);
      return {
        shotId: body.shotId,
        made: false,
        points: 0,
        classification: body.hitRim ? 'RIM OUT' : 'MISS',
      };
    }

    return null;
  }
}
