import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GestureOutput, HandTrackingFrame, TrackedHand } from '../cv/types';
import { COURT } from '../physics/constants';

export interface DribbleState {
  active: boolean;
  side: 'Left' | 'Right';
  ballX: number;
  ballY: number;
  ballZ: number;
  phase: number; // 0 = floor bounce, 0.5 = hand apex, 1 = next floor bounce
}

interface VirtualHandsProps {
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  gestureOutputRef: React.MutableRefObject<GestureOutput>;
  dribbleStateRef: React.MutableRefObject<DribbleState>;
}

interface FingerSpec {
  // Position relative to thumbSign (+1 = thumb side, -1 = pinky side)
  xThumbRelative: number;
  yOffset: number;
  length: number;
  radius: number;
  splayZ: number; // Gentle fan-out spread around the ball
}

// Index, Middle, Ring, Pinky ordered from thumb-side toward pinky-side
const FINGER_SPECS: ReadonlyArray<FingerSpec> = [
  { xThumbRelative: 0.031, yOffset: 0.044, length: 0.074, radius: 0.0095, splayZ: -0.14 },
  { xThumbRelative: 0.01, yOffset: 0.048, length: 0.083, radius: 0.0098, splayZ: -0.04 },
  { xThumbRelative: -0.012, yOffset: 0.045, length: 0.076, radius: 0.0092, splayZ: 0.06 },
  { xThumbRelative: -0.032, yOffset: 0.038, length: 0.062, radius: 0.0084, splayZ: 0.16 },
];

const SKIN_MAIN = '#d9a47e';
const SKIN_JOINT = '#cf9770';
const SKIN_SHADE = '#c68d66';

interface SculptedHandMeshProps {
  side: 'Left' | 'Right';
  handGroupRef: React.RefObject<THREE.Group | null>;
  wristPivotRef: React.RefObject<THREE.Group | null>;
  fingerRefs: React.MutableRefObject<Array<THREE.Group | null>>;
  thumbRef: React.RefObject<THREE.Group | null>;
}

/**
 * Anatomically oriented 3D hand in local hand space:
 * - Origin (0, 0, 0) = center of palm (so it sits cleanly tangent to the basketball)
 * - +Z = inward palm normal (pointing INTO the basketball)
 * - +Y = toward fingertips
 * - thumbSign * +X = thumb side (toward player's eyes / opposing thumb)
 * - Positive rotation.x curls fingers INWARD (+Z) to hug the basketball!
 */
function SculptedHandMesh({
  side,
  handGroupRef,
  wristPivotRef,
  fingerRefs,
  thumbRef,
}: SculptedHandMeshProps) {
  // Verified from orthonormal basis: Left thumb is at -X, Right thumb is at +X
  const thumbSign = side === 'Left' ? -1 : 1;

  return (
    <group ref={handGroupRef}>
      {/* Wrist pivot positioned at base of palm so follow-through bends cleanly at the wrist */}
      <group position={[0, -0.046, 0]}>
        <group ref={wristPivotRef}>
          <mesh position={[0, 0.002, 0]}>
            <sphereGeometry args={[0.03, 12, 12]} />
            <meshStandardMaterial color={SKIN_JOINT} roughness={0.62} />
          </mesh>

          <group position={[0, 0.046, 0]}>
            <mesh position={[0, 0, 0]} scale={[1.0, 1.0, 0.34]}>
              <sphereGeometry args={[0.048, 14, 12]} />
              <meshStandardMaterial color={SKIN_MAIN} roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.036, 0.002]} rotation={[0, 0, Math.PI / 2]}>
              <capsuleGeometry args={[0.013, 0.056, 6, 10]} />
              <meshStandardMaterial color={SKIN_MAIN} roughness={0.6} />
            </mesh>
            <mesh position={[-thumbSign * 0.034, -0.002, 0.002]}>
              <capsuleGeometry args={[0.013, 0.056, 6, 10]} />
              <meshStandardMaterial color={SKIN_JOINT} roughness={0.62} />
            </mesh>
            <mesh
              position={[thumbSign * 0.032, -0.014, 0.008]}
              rotation={[0.25, 0, -thumbSign * 0.35]}
            >
              <capsuleGeometry args={[0.015, 0.038, 6, 10]} />
              <meshStandardMaterial color={SKIN_JOINT} roughness={0.62} />
            </mesh>

            <group
              ref={thumbRef}
              position={[thumbSign * 0.044, -0.006, 0.01]}
              rotation={[0.38, -thumbSign * 0.32, -thumbSign * 0.62]}
            >
              <mesh position={[0, 0.02, 0]}>
                <capsuleGeometry args={[0.0115, 0.026, 6, 10]} />
                <meshStandardMaterial color={SKIN_MAIN} roughness={0.6} />
              </mesh>
              <group position={[0, 0.04, 0]} rotation={[0.32, 0, thumbSign * 0.14]}>
                <mesh position={[0, 0.014, 0]}>
                  <capsuleGeometry args={[0.0098, 0.018, 6, 10]} />
                  <meshStandardMaterial color={SKIN_SHADE} roughness={0.62} />
                </mesh>
              </group>
            </group>

            {FINGER_SPECS.map((spec, idx) => {
              const p1 = spec.length * 0.44;
              const p2 = spec.length * 0.31;
              const p3 = spec.length * 0.25;
              return (
                <group
                  key={idx}
                  ref={(el) => {
                    fingerRefs.current[idx] = el;
                  }}
                  position={[spec.xThumbRelative * thumbSign, spec.yOffset, 0.002]}
                  rotation={[0.32, 0, spec.splayZ * thumbSign]}
                >
                  <mesh position={[0, p1 * 0.5, 0]}>
                    <capsuleGeometry args={[spec.radius, p1 * 0.62, 6, 8]} />
                    <meshStandardMaterial color={SKIN_MAIN} roughness={0.6} />
                  </mesh>
                  <group position={[0, p1, 0]} rotation={[0.34, 0, 0]}>
                    <mesh position={[0, p2 * 0.5, 0]}>
                      <capsuleGeometry args={[spec.radius * 0.9, p2 * 0.58, 6, 8]} />
                      <meshStandardMaterial color={SKIN_JOINT} roughness={0.6} />
                    </mesh>
                    <group position={[0, p2, 0]} rotation={[0.26, 0, 0]}>
                      <mesh position={[0, p3 * 0.48, 0]}>
                        <capsuleGeometry args={[spec.radius * 0.8, p3 * 0.55, 6, 8]} />
                        <meshStandardMaterial color={SKIN_SHADE} roughness={0.62} />
                      </mesh>
                    </group>
                  </group>
                </group>
              );
            })}
          </group>
        </group>
      </group>
    </group>
  );
}

interface ForearmBridgeProps {
  side: 'Left' | 'Right';
  forearmRef: React.RefObject<THREE.Group | null>;
  wristbandRef: React.RefObject<THREE.Mesh | null>;
}

/**
 * Dynamic forearm sleeve + athletic wristband dynamically aligned from the player's
 * elbow anchor directly to the wrist joint so there is never a gap or awkward bend.
 */
function ForearmBridge({ side, forearmRef, wristbandRef }: ForearmBridgeProps) {
  const accent = side === 'Left' ? '#38bdf8' : '#fb923c';

  return (
    <group>
      <group ref={forearmRef}>
        {/* Tapered dark athletic sleeve centered along local +Y (unit length 1, scaled dynamically) */}
        <mesh castShadow>
          <cylinderGeometry args={[0.032, 0.044, 1, 16]} />
          <meshStandardMaterial color="#1e293b" roughness={0.78} />
        </mesh>
      </group>
      {/* Snug athletic wristband seated directly on the wrist joint */}
      <mesh ref={wristbandRef} castShadow>
        <cylinderGeometry args={[0.035, 0.036, 0.046, 18]} />
        <meshStandardMaterial
          color={accent}
          emissive={accent}
          emissiveIntensity={0.22}
          roughness={0.48}
        />
      </mesh>
    </group>
  );
}

// Scratch math objects reused every frame to keep 60fps completely allocation-free
const _zAxis = new THREE.Vector3();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _rotMat = new THREE.Matrix4();
const _wristWorld = new THREE.Vector3();
const _elbowWorld = new THREE.Vector3();
const _armDir = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);
const _armMid = new THREE.Vector3();
const _armQuat = new THREE.Quaternion();
const _ballCenter = new THREE.Vector3();
const _targetLeftPos = new THREE.Vector3();
const _targetRightPos = new THREE.Vector3();
const _targetLeftQuat = new THREE.Quaternion();
const _targetRightQuat = new THREE.Quaternion();
const _dribbleHandPos = new THREE.Vector3();
const _guardHandPos = new THREE.Vector3();
const _downPalmQuat = new THREE.Quaternion();
const _guardQuat = new THREE.Quaternion();
const _followThroughQuat = new THREE.Quaternion();
const _aimTiltQuat = new THREE.Quaternion();
const _leftSurfDir = new THREE.Vector3();
const _rightSurfDir = new THREE.Vector3();
const _leftUpHint = new THREE.Vector3();
const _rightUpHint = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();

function computeTangentHandTransform(
  ballCenter: THREE.Vector3,
  surfaceDir: THREE.Vector3,
  upHint: THREE.Vector3,
  radiusOffset: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
) {
  outPos.copy(ballCenter).addScaledVector(surfaceDir, radiusOffset);

  // +Z points strictly INTO the center of the basketball
  _zAxis.copy(surfaceDir).negate().normalize();
  _xAxis.crossVectors(upHint, _zAxis).normalize();
  _yAxis.crossVectors(_zAxis, _xAxis).normalize();

  _rotMat.makeBasis(_xAxis, _yAxis, _zAxis);
  outQuat.setFromRotationMatrix(_rotMat);
}

export function VirtualHands({
  latestFrameRef,
  gestureOutputRef,
  dribbleStateRef,
}: VirtualHandsProps) {
  const leftHandRef = useRef<THREE.Group | null>(null);
  const rightHandRef = useRef<THREE.Group | null>(null);
  const leftWristRef = useRef<THREE.Group | null>(null);
  const rightWristRef = useRef<THREE.Group | null>(null);
  const leftFingersRef = useRef<Array<THREE.Group | null>>([]);
  const rightFingersRef = useRef<Array<THREE.Group | null>>([]);
  const leftThumbRef = useRef<THREE.Group | null>(null);
  const rightThumbRef = useRef<THREE.Group | null>(null);

  const leftForearmRef = useRef<THREE.Group | null>(null);
  const rightForearmRef = useRef<THREE.Group | null>(null);
  const leftBandRef = useRef<THREE.Mesh | null>(null);
  const rightBandRef = useRef<THREE.Mesh | null>(null);

  const leftPos = useRef(new THREE.Vector3(-0.13, COURT.HOLD_BASE_POS.y, COURT.HOLD_BASE_POS.z));
  const rightPos = useRef(new THREE.Vector3(0.11, COURT.HOLD_BASE_POS.y - 0.04, COURT.HOLD_BASE_POS.z + 0.05));
  const leftQuat = useRef(new THREE.Quaternion());
  const rightQuat = useRef(new THREE.Quaternion());
  const followThroughBlend = useRef(0);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const lerpRate = 1 - Math.exp(-dt * 18);
    const frame = latestFrameRef.current;
    const gesture = gestureOutputRef.current;
    const dribble = dribbleStateRef.current;
    const center = gesture.handsCenter3D;

    const isFollowThrough =
      !dribble.active &&
      (gesture.state === 'SHOOTING' ||
        (gesture.state === 'COOLDOWN' && gesture.cooldownProgress < 0.58));

    followThroughBlend.current +=
      ((isFollowThrough ? 1 : 0) - followThroughBlend.current) * (1 - Math.exp(-dt * 14));

    const ft = followThroughBlend.current;
    const rightIsShooter = gesture.shootingSide === 'Right';
    const leftFt = rightIsShooter ? ft * 0.42 : ft;
    const rightFt = rightIsShooter ? ft : ft * 0.42;

    const idleBob = !frame?.left && !frame?.right ? Math.sin(performance.now() * 0.0025) * 0.006 : 0;
    _ballCenter.set(center.x, center.y + idleBob, center.z);

    let yTilt = 0;
    if (frame?.left && frame?.right && !isFollowThrough) {
      yTilt = THREE.MathUtils.clamp((frame.right.palmCenter.y - frame.left.palmCenter.y) * 0.9, -0.25, 0.25);
    }

    if (dribble.active) {
      const isRightDribble = dribble.side === 'Right';
      const bounceWave = Math.sin(dribble.phase * Math.PI); // 0 at floor, 1 at cushioned apex
      // Smooth continuous palm follow-down & cushion-up rhythm (no abrupt hover clamp!)
      const handRideY = 1.22 + bounceWave * 0.36;
      const pushTilt = (1 - bounceWave) * 0.28;

      _dribbleHandPos.set(dribble.ballX, handRideY, dribble.ballZ + 0.015);
      _guardHandPos.set(isRightDribble ? -0.26 : 0.26, 1.4 + bounceWave * 0.02, 3.86);

      _tmpEuler.set(-Math.PI * 0.5 + pushTilt, Math.PI, 0);
      _downPalmQuat.setFromEuler(_tmpEuler);
      _tmpEuler.set(-0.25, isRightDribble ? 1.15 : -1.15, isRightDribble ? -0.2 : 0.2);
      _guardQuat.setFromEuler(_tmpEuler);

      if (isRightDribble) {
        _targetRightPos.copy(_dribbleHandPos);
        _targetRightQuat.copy(_downPalmQuat);
        _targetLeftPos.copy(_guardHandPos);
        _targetLeftQuat.copy(_guardQuat);
      } else {
        _targetLeftPos.copy(_dribbleHandPos);
        _targetLeftQuat.copy(_downPalmQuat);
        _targetRightPos.copy(_guardHandPos);
        _targetRightQuat.copy(_guardQuat);
      }
    } else {
      if (rightIsShooter) {
        _leftSurfDir.set(-0.94, 0.02 + yTilt * 0.4, 0.34).normalize();
        _rightSurfDir.set(0.76, -0.32 - yTilt * 0.4, 0.56).normalize();
        _leftUpHint.set(0.12, 0.97, -0.22).normalize();
        _rightUpHint.set(-0.18, 0.92, -0.35).normalize();
      } else {
        _leftSurfDir.set(-0.76, -0.32 + yTilt * 0.4, 0.56).normalize();
        _rightSurfDir.set(0.94, 0.02 - yTilt * 0.4, 0.34).normalize();
        _leftUpHint.set(0.18, 0.92, -0.35).normalize();
        _rightUpHint.set(-0.12, 0.97, -0.22).normalize();
      }

      const surfaceRadius = COURT.BALL_RADIUS + 0.017;

      computeTangentHandTransform(
        _ballCenter,
        _leftSurfDir,
        _leftUpHint,
        surfaceRadius + leftFt * 0.06,
        _targetLeftPos,
        _targetLeftQuat,
      );
      computeTangentHandTransform(
        _ballCenter,
        _rightSurfDir,
        _rightUpHint,
        surfaceRadius + rightFt * 0.04,
        _targetRightPos,
        _targetRightQuat,
      );

      if (ft > 0.001) {
        _targetLeftPos.x -= rightIsShooter ? ft * 0.07 : -ft * 0.04;
        _targetLeftPos.y += leftFt * 0.26;
        _targetLeftPos.z -= leftFt * 0.2;

        _targetRightPos.x += rightIsShooter ? -ft * 0.05 : ft * 0.07;
        _targetRightPos.y += rightFt * 0.29;
        _targetRightPos.z -= rightFt * 0.23;

        _tmpEuler.set(0.35, Math.PI, 0);
        _followThroughQuat.setFromEuler(_tmpEuler);
        if (rightIsShooter) {
          _targetRightQuat.slerp(_followThroughQuat, rightFt * 0.85);
        } else {
          _targetLeftQuat.slerp(_followThroughQuat, leftFt * 0.85);
        }
      }

      _aimTiltQuat.setFromAxisAngle(_upY, -gesture.aimOffset.x * 0.16);
      _targetLeftQuat.premultiply(_aimTiltQuat);
      _targetRightQuat.premultiply(_aimTiltQuat);
    }

    leftPos.current.lerp(_targetLeftPos, lerpRate);
    rightPos.current.lerp(_targetRightPos, lerpRate);
    leftQuat.current.slerp(_targetLeftQuat, lerpRate);
    rightQuat.current.slerp(_targetRightQuat, lerpRate);

    const applyHandAndForearm = (
      handGroup: THREE.Group | null,
      wristPivot: THREE.Group | null,
      fingers: Array<THREE.Group | null>,
      thumb: THREE.Group | null,
      forearm: THREE.Group | null,
      band: THREE.Mesh | null,
      pos: THREE.Vector3,
      quat: THREE.Quaternion,
      tracked: TrackedHand | null,
      handFt: number,
      isShooter: boolean,
      isLeft: boolean,
    ) => {
      if (!handGroup) return;
      handGroup.position.copy(pos);
      handGroup.quaternion.copy(quat);

      if (wristPivot) {
        // POSITIVE rotation.x flexes the wrist INWARD toward the palm (authentic basketball gooseneck!)
        wristPivot.rotation.x = handFt * (isShooter ? 1.05 : 0.22);
      }

      // POSITIVE rotation.x curls fingers INWARD (+Z) to hug the basketball naturally!
      const openness = tracked ? tracked.openness : 0.55;
      const gripCurl = 0.28 + (1 - openness) * 0.22; // ~0.28..0.50 rad inward around ball
      const curl = gripCurl * (1 - handFt) + 0.16 * handFt;

      for (let i = 0; i < fingers.length; i++) {
        const f = fingers[i];
        if (f) {
          f.rotation.x = curl + i * 0.025;
        }
      }
      if (thumb) {
        thumb.rotation.x = 0.34 * (1 - handFt) + 0.12 * handFt;
      }

      // Compute exact world position of the wrist joint (0, -0.048, 0 in hand local space)
      _wristWorld.set(0, -0.048, 0).applyQuaternion(quat).add(pos);

      // Anchor player's elbow cleanly below & outside the first-person camera
      _elbowWorld.set(
        center.x * 0.45 + (isLeft ? -0.34 : 0.34),
        1.06,
        COURT.CAMERA_POS.z - 0.12,
      );

      _armDir.subVectors(_wristWorld, _elbowWorld);
      const armLen = Math.max(0.18, _armDir.length());
      _armDir.normalize();
      _armQuat.setFromUnitVectors(_upY, _armDir);

      if (forearm) {
        // Place forearm cylinder spanning from elbow right up to wristband
        const sleeveLen = Math.max(0.12, armLen - 0.025);
        _armMid.copy(_elbowWorld).addScaledVector(_armDir, sleeveLen * 0.5);
        forearm.position.copy(_armMid);
        forearm.quaternion.copy(_armQuat);
        forearm.scale.set(1, sleeveLen, 1);
      }

      if (band) {
        // Seat athletic wristband flush right at the wrist joint along the forearm axis
        band.position.copy(_wristWorld).addScaledVector(_armDir, -0.026);
        band.quaternion.copy(_armQuat);
      }
    };

    applyHandAndForearm(
      leftHandRef.current,
      leftWristRef.current,
      leftFingersRef.current,
      leftThumbRef.current,
      leftForearmRef.current,
      leftBandRef.current,
      leftPos.current,
      leftQuat.current,
      frame?.left ?? null,
      leftFt,
      !rightIsShooter,
      true,
    );

    applyHandAndForearm(
      rightHandRef.current,
      rightWristRef.current,
      rightFingersRef.current,
      rightThumbRef.current,
      rightForearmRef.current,
      rightBandRef.current,
      rightPos.current,
      rightQuat.current,
      frame?.right ?? null,
      rightFt,
      rightIsShooter,
      false,
    );
  });

  return (
    <group>
      <SculptedHandMesh
        side="Left"
        handGroupRef={leftHandRef}
        wristPivotRef={leftWristRef}
        fingerRefs={leftFingersRef}
        thumbRef={leftThumbRef}
      />
      <ForearmBridge side="Left" forearmRef={leftForearmRef} wristbandRef={leftBandRef} />

      <SculptedHandMesh
        side="Right"
        handGroupRef={rightHandRef}
        wristPivotRef={rightWristRef}
        fingerRefs={rightFingersRef}
        thumbRef={rightThumbRef}
      />
      <ForearmBridge side="Right" forearmRef={rightForearmRef} wristbandRef={rightBandRef} />
    </group>
  );
}
