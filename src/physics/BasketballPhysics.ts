import type { ShotImpulse, Vec3 } from '../cv/types';
import { COURT } from './constants';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type CollisionKind = 'floor' | 'backboard' | 'rim' | 'bracket' | 'net' | 'wall';

export interface PhysicsCollisionEvent {
  type: CollisionKind;
  impactSpeed: number;
  point: Vec3;
}

export interface BasketballBodyState {
  position: Vec3;
  prevPosition: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  quaternion: Quat;
  isInFlight: boolean;
  shotId: number;
  flightTime: number;
  hitRim: boolean;
  hitBackboard: boolean;
  hitFloor: boolean;
  touchedNet: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

/**
 * Integrates orientation quaternion by angular velocity vector over dt seconds.
 */
function integrateQuaternion(q: Quat, w: Vec3, dt: number): Quat {
  const halfDt = 0.5 * dt;
  const dqX = halfDt * (w.x * q.w + w.y * q.z - w.z * q.y);
  const dqY = halfDt * (w.y * q.w + w.z * q.x - w.x * q.z);
  const dqZ = halfDt * (w.z * q.w + w.x * q.y - w.y * q.x);
  const dqW = halfDt * (-w.x * q.x - w.y * q.y - w.z * q.z);
  return normalizeQuat({
    x: q.x + dqX,
    y: q.y + dqY,
    z: q.z + dqZ,
    w: q.w + dqW,
  });
}

/**
 * Resolves exact sphere vs axis-aligned bounding box collision.
 * Returns impact speed if collided, else 0.
 */
function resolveSphereVsBox(
  pos: Vec3,
  vel: Vec3,
  angVel: Vec3,
  radius: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  restitution: number,
  applyBackspinDrop: boolean,
): { collided: boolean; impactSpeed: number; point: Vec3 } {
  const closestX = clamp(pos.x, minX, maxX);
  const closestY = clamp(pos.y, minY, maxY);
  const closestZ = clamp(pos.z, minZ, maxZ);

  const dx = pos.x - closestX;
  const dy = pos.y - closestY;
  const dz = pos.z - closestZ;
  const distSq = dx * dx + dy * dy + dz * dz;

  if (distSq >= radius * radius) {
    return { collided: false, impactSpeed: 0, point: { x: closestX, y: closestY, z: closestZ } };
  }

  const dist = Math.sqrt(distSq);
  let nx = 0;
  let ny = 0;
  let nz = 1;
  let penetration = radius - dist;

  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
    nz = dz / dist;
  } else {
    // Fallback if center penetrated inside box: push out along front face (+Z)
    nz = 1;
    penetration = radius;
  }

  pos.x += nx * penetration;
  pos.y += ny * penetration;
  pos.z += nz * penetration;

  const vn = vel.x * nx + vel.y * ny + vel.z * nz;
  if (vn >= 0) {
    return { collided: false, impactSpeed: 0, point: { x: closestX, y: closestY, z: closestZ } };
  }

  const impactSpeed = -vn;
  vel.x -= (1 + restitution) * vn * nx;
  vel.y -= (1 + restitution) * vn * ny;
  vel.z -= (1 + restitution) * vn * nz;

  // Realistic backboard bank-shot physics: backspin (-angVel.x) pulls the ball softly downward off the glass!
  if (applyBackspinDrop && Math.abs(nz) > 0.7) {
    vel.y += angVel.x * 0.045;
    vel.x *= 0.88;
    angVel.x *= 0.55;
  } else {
    angVel.x *= 0.8;
    angVel.y *= 0.8;
  }

  return { collided: true, impactSpeed, point: { x: closestX, y: closestY, z: closestZ } };
}

export class BasketballPhysics {
  private state: BasketballBodyState;
  private readonly substeps = 8;

  constructor() {
    this.state = this.createInitialState();
  }

  private createInitialState(): BasketballBodyState {
    return {
      position: { ...COURT.HOLD_BASE_POS },
      prevPosition: { ...COURT.HOLD_BASE_POS },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      isInFlight: false,
      shotId: 0,
      flightTime: 0,
      hitRim: false,
      hitBackboard: false,
      hitFloor: false,
      touchedNet: false,
    };
  }

  public getState(): BasketballBodyState {
    return this.state;
  }

  public holdAt(pos: Vec3, gentleSpinDt = 0): void {
    this.state.isInFlight = false;
    this.state.prevPosition = { ...this.state.position };
    this.state.position = { ...pos };
    this.state.velocity = { x: 0, y: 0, z: 0 };
    this.state.angularVelocity = { x: 0, y: 0, z: 0 };
    this.state.flightTime = 0;
    this.state.hitRim = false;
    this.state.hitBackboard = false;
    this.state.hitFloor = false;
    this.state.touchedNet = false;

    if (gentleSpinDt > 0) {
      this.state.quaternion = integrateQuaternion(
        this.state.quaternion,
        { x: 0, y: 0.45, z: 0 },
        gentleSpinDt,
      );
    }
  }

  public launch(impulse: ShotImpulse): void {
    this.state.isInFlight = true;
    this.state.shotId = impulse.shotId;
    this.state.position = { ...impulse.releasePosition };
    this.state.prevPosition = { ...impulse.releasePosition };
    this.state.velocity = { ...impulse.velocity };
    this.state.angularVelocity = { ...impulse.angularVelocity };
    this.state.flightTime = 0;
    this.state.hitRim = false;
    this.state.hitBackboard = false;
    this.state.hitFloor = false;
    this.state.touchedNet = false;
  }

  /**
   * Advances simulation by dt seconds using fixed substeps to guarantee no tunneling
   * through the steel rim torus or backboard glass.
   */
  public step(dtSeconds: number): PhysicsCollisionEvent[] {
    if (!this.state.isInFlight) return [];

    const clampedDt = Math.min(Math.max(dtSeconds, 0), 0.05);
    const subDt = clampedDt / this.substeps;
    const events: PhysicsCollisionEvent[] = [];

    this.state.prevPosition = { ...this.state.position };

    for (let s = 0; s < this.substeps; s++) {
      this.stepSubstep(subDt, events);
    }

    this.state.flightTime += clampedDt;
    return events;
  }

  private stepSubstep(dt: number, events: PhysicsCollisionEvent[]): void {
    const { position: pos, velocity: vel, angularVelocity: ang } = this.state;
    const r = COURT.BALL_RADIUS;

    // 1. Gravity & quadratic air drag
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    const dragFactor = COURT.AIR_DRAG * speed;
    vel.x -= vel.x * dragFactor * dt;
    vel.y += (COURT.GRAVITY - vel.y * dragFactor) * dt;
    vel.z -= vel.z * dragFactor * dt;

    // 2. Integrate linear & angular motion
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    this.state.quaternion = integrateQuaternion(this.state.quaternion, ang, dt);

    // 3. Backboard collision (exact bounded box)
    const halfBbW = COURT.BACKBOARD_WIDTH * 0.5;
    const bbHit = resolveSphereVsBox(
      pos,
      vel,
      ang,
      r,
      -halfBbW,
      halfBbW,
      COURT.BACKBOARD_BOTTOM_Y,
      COURT.BACKBOARD_TOP_Y,
      COURT.BACKBOARD_Z - COURT.BACKBOARD_THICKNESS,
      COURT.BACKBOARD_Z,
      COURT.BACKBOARD_RESTITUTION,
      true,
    );
    if (bbHit.collided) {
      this.state.hitBackboard = true;
      if (bbHit.impactSpeed > 0.35) {
        events.push({ type: 'backboard', impactSpeed: bbHit.impactSpeed, point: bbHit.point });
      }
    }

    // 4. Rim mounting bracket collision (behind the outer back edge of the rim)
    const bracketHit = resolveSphereVsBox(
      pos,
      vel,
      ang,
      r,
      -COURT.BRACKET_WIDTH * 0.5,
      COURT.BRACKET_WIDTH * 0.5,
      COURT.HOOP_Y - 0.045,
      COURT.HOOP_Y + 0.01,
      COURT.BACKBOARD_Z,
      COURT.HOOP_Z - COURT.RIM_RADIUS - COURT.RIM_TUBE_RADIUS,
      COURT.RIM_RESTITUTION,
      false,
    );
    if (bracketHit.collided) {
      this.state.hitRim = true;
      if (bracketHit.impactSpeed > 0.3) {
        events.push({ type: 'bracket', impactSpeed: bracketHit.impactSpeed, point: bracketHit.point });
      }
    }

    // 5. Exact Steel Rim Torus rigid-body contact (hollow thin-shell inertia I = 2/3 mR^2 + Coulomb friction)
    //    Enables 100% genuine physics-driven rim circling, shooter's roll, and lip-outs with zero RNG.
    const rx = pos.x - COURT.HOOP_X;
    const rz = pos.z - COURT.HOOP_Z;
    const radialDist = Math.hypot(rx, rz);

    // Closest point on horizontal rim centerline circle of radius RIM_RADIUS
    let cx: number;
    let cz: number;
    if (radialDist > 1e-6) {
      cx = COURT.HOOP_X + (rx / radialDist) * COURT.RIM_RADIUS;
      cz = COURT.HOOP_Z + (rz / radialDist) * COURT.RIM_RADIUS;
    } else {
      cx = COURT.HOOP_X + COURT.RIM_RADIUS;
      cz = COURT.HOOP_Z;
    }
    const cy = COURT.HOOP_Y;

    const tx = pos.x - cx;
    const ty = pos.y - cy;
    const tz = pos.z - cz;
    const tubeDist = Math.hypot(tx, ty, tz);
    const minDist = r + COURT.RIM_TUBE_RADIUS;

    if (tubeDist < minDist && tubeDist > 1e-6) {
      const nx = tx / tubeDist;
      const ny = ty / tubeDist;
      const nz = tz / tubeDist;
      const pen = minDist - tubeDist;

      pos.x += nx * pen;
      pos.y += ny * pen;
      pos.z += nz * pen;

      // Contact offset vector from ball center to rim contact point: r_c = -r * n
      const rcx = -r * nx;
      const rcy = -r * ny;
      const rcz = -r * nz;

      // Contact point surface velocity: v_c = v + omega x r_c
      const vcx = vel.x + (ang.y * rcz - ang.z * rcy);
      const vcy = vel.y + (ang.z * rcx - ang.x * rcz);
      const vcz = vel.z + (ang.x * rcy - ang.y * rcx);

      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) {
        const impactSpeed = -vn;

        // Velocity-dependent leather restitution: crisp bounce at high speed,
        // soft deadening at low settling speeds so the ball can ride & orbit the iron ring.
        const speedRatio = clamp((impactSpeed - 0.1) / 1.15, 0.03, 1);
        const effRestitution = COURT.RIM_RESTITUTION * speedRatio;
        const jn = -(1 + effRestitution) * vn;

        vel.x += jn * nx;
        vel.y += jn * ny;
        vel.z += jn * nz;

        // Tangential relative velocity at the steel contact patch
        const vcn = vcx * nx + vcy * ny + vcz * nz;
        const vtx = vcx - vcn * nx;
        const vty = vcy - vcn * ny;
        const vtz = vcz - vcn * nz;
        const vtMag = Math.hypot(vtx, vty, vtz);

        if (vtMag > 1e-5) {
          const ux = vtx / vtMag;
          const uy = vty / vtMag;
          const uz = vtz / vtMag;

          // Hollow spherical shell effective tangential mass ratio: 1 / (1 + mR^2 / I) = 1 / 2.5 = 0.4
          const muRim = 0.44;
          const jt = Math.min(0.4 * vtMag, muRim * jn);

          vel.x -= jt * ux;
          vel.y -= jt * uy;
          vel.z -= jt * uz;

          // Exact rotational impulse on hollow sphere: delta_omega = (r_c x (-jt * u)) / (2/3 r^2) = (1.5 * jt / r) * (n x u)
          const spinFactor = (1.5 * jt) / r;
          ang.x += spinFactor * (ny * uz - nz * uy);
          ang.y += spinFactor * (nz * ux - nx * uz);
          ang.z += spinFactor * (nx * uy - ny * ux);
        }

        // Gentle rubber rolling resistance while riding continuously along the rim tube
        if (impactSpeed < 0.75) {
          const rollDamp = Math.exp(-0.55 * dt);
          vel.x *= rollDamp;
          vel.z *= rollDamp;
        }

        this.state.hitRim = true;
        if (impactSpeed > 0.24) {
          events.push({ type: 'rim', impactSpeed, point: { x: cx, y: cy, z: cz } });
        }
      }
    }

    // 6. Soft nylon net interaction (damps horizontal velocity & gently slows vertical drop)
    if (pos.y < COURT.HOOP_Y && pos.y > COURT.HOOP_Y - COURT.NET_HEIGHT) {
      const t = (COURT.HOOP_Y - pos.y) / COURT.NET_HEIGHT;
      const netRadiusAtY = COURT.RIM_RADIUS * (1 - t) + COURT.NET_BOTTOM_RADIUS * t;
      const horiz = Math.hypot(pos.x - COURT.HOOP_X, pos.z - COURT.HOOP_Z);

      if (horiz < netRadiusAtY + r * 0.25) {
        const damp = Math.exp(-COURT.NET_DAMPING * dt);
        vel.x *= damp;
        vel.z *= damp;
        vel.y *= Math.exp(-COURT.NET_DAMPING * 0.45 * dt);

        if (!this.state.touchedNet && vel.y < -0.5) {
          this.state.touchedNet = true;
          events.push({
            type: 'net',
            impactSpeed: Math.hypot(vel.x, vel.y, vel.z),
            point: { x: pos.x, y: pos.y, z: pos.z },
          });
        }
      }
    }

    // 7. Hardwood floor collision
    if (pos.y < r) {
      pos.y = r;
      if (vel.y < 0) {
        const impactSpeed = -vel.y;
        vel.y = -vel.y * COURT.FLOOR_RESTITUTION;
        vel.x *= COURT.FLOOR_FRICTION;
        vel.z *= COURT.FLOOR_FRICTION;

        // Rolling spin coupling on court contact
        ang.x = vel.z / r;
        ang.z = -vel.x / r;

        if (Math.abs(vel.y) < 0.22) {
          vel.y = 0;
        }

        this.state.hitFloor = true;
        if (impactSpeed > 0.45) {
          events.push({
            type: 'floor',
            impactSpeed,
            point: { x: pos.x, y: 0, z: pos.z },
          });
        }
      }
    }

    // 8. Arena walls / bounds
    if (pos.x < -COURT.ARENA_HALF_WIDTH + r) {
      pos.x = -COURT.ARENA_HALF_WIDTH + r;
      vel.x = Math.abs(vel.x) * 0.6;
      events.push({ type: 'wall', impactSpeed: Math.abs(vel.x), point: { ...pos } });
    } else if (pos.x > COURT.ARENA_HALF_WIDTH - r) {
      pos.x = COURT.ARENA_HALF_WIDTH - r;
      vel.x = -Math.abs(vel.x) * 0.6;
      events.push({ type: 'wall', impactSpeed: Math.abs(vel.x), point: { ...pos } });
    }

    if (pos.z < COURT.ARENA_MIN_Z + r) {
      pos.z = COURT.ARENA_MIN_Z + r;
      vel.z = Math.abs(vel.z) * 0.55;
      events.push({ type: 'wall', impactSpeed: Math.abs(vel.z), point: { ...pos } });
    } else if (pos.z > COURT.ARENA_MAX_Z - r) {
      pos.z = COURT.ARENA_MAX_Z - r;
      vel.z = -Math.abs(vel.z) * 0.55;
    }

    if (pos.y > COURT.ARENA_CEILING_Y - r) {
      pos.y = COURT.ARENA_CEILING_Y - r;
      vel.y = -Math.abs(vel.y) * 0.5;
    }
  }
}
