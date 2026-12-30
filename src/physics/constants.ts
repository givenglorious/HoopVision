/**
 * Regulation-inspired basketball court & physics constants (SI units: meters, seconds, kg).
 * Coordinate system:
 *   +X = player's right
 *   +Y = up (floor at y = 0)
 *   +Z = toward player (hoop center at z = 0, backboard at z = -0.38, player at z = 4.55)
 */
export const COURT = {
  // Gravity & atmosphere
  GRAVITY: -9.81,
  AIR_DRAG: 0.014,

  // Basketball (Size 7 regulation)
  BALL_RADIUS: 0.12,
  BALL_MASS: 0.62,

  // Hoop & Rim (10 ft = 3.05m)
  HOOP_X: 0,
  HOOP_Y: 3.05,
  HOOP_Z: 0,
  RIM_RADIUS: 0.232, // Inner-to-centerline radius (regulation 0.2286m)
  RIM_TUBE_RADIUS: 0.011,

  // Rim support bracket connecting rim back to backboard
  BRACKET_WIDTH: 0.14,
  BRACKET_HEIGHT: 0.08,

  // Backboard (6 ft x 3.5 ft = 1.83m x 1.07m)
  BACKBOARD_Z: -0.38,
  BACKBOARD_THICKNESS: 0.05,
  BACKBOARD_WIDTH: 1.83,
  BACKBOARD_HEIGHT: 1.07,
  BACKBOARD_BOTTOM_Y: 2.9,
  BACKBOARD_TOP_Y: 3.97,

  // Net cylinder beneath rim
  NET_HEIGHT: 0.44,
  NET_BOTTOM_RADIUS: 0.145,

  // Player first-person camera & holding pocket (free-throw line)
  CAMERA_POS: { x: 0, y: 1.78, z: 4.65 },
  CAMERA_LOOK_AT: { x: 0, y: 2.38, z: 0 },
  HOLD_BASE_POS: { x: 0, y: 1.62, z: 3.85 },

  // Full-scale indoor arena bounds
  ARENA_HALF_WIDTH: 14.0,
  ARENA_MIN_Z: -6.5,
  ARENA_MAX_Z: 24.0,
  ARENA_CEILING_Y: 14.5,

  // Restitution & friction
  FLOOR_RESTITUTION: 0.72,
  FLOOR_FRICTION: 0.88,
  BACKBOARD_RESTITUTION: 0.58,
  RIM_RESTITUTION: 0.48,
  NET_DAMPING: 2.6,

  // Shooting calibration & aim mapping
  AIM_MAX_YAW_DEG: 11,
  POWER_SPEED_SPAN: 2.0, // Total m/s range from 0% to 100% centered on exact ballistic swish speed (50%)
  SWEET_SPOT_MIN: 0.42,
  SWEET_SPOT_MAX: 0.58,

  // Game rules
  ROUND_DURATION_SECONDS: 60,
  POINTS_PER_BASKET: 2,
} as const;
