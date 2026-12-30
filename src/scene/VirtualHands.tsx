import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GestureOutput, HandTrackingFrame, TrackedHand } from '../cv/types';
import { COURT } from '../physics/constants';

export interface DribbleState {
  active: boolean;
  blend: number; // 0 -> 1 smooth hold-to-dribble transition blend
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
  xThumbRelative: number;
  yOffset: number;
  length: number;
  radius: number;
  splayZ: number;
}

// Index, Middle, Ring, Pinky ordered from thumb-side toward pinky-side
const FINGER_SPECS: ReadonlyArray<FingerSpec> = [
  { xThumbRelative: 0.031, yOffset: 0.044, length: 0.074, radius: 0.0095, splayZ: -0.14 },
  { xThumbRelative: 0.01, yOffset: 0.048, length: 0.083, radius: 0.0098, splayZ: -0.04 },
  { xThumbRelative: -0.012, yOffset: 0.045, length: 0.076, radius: 0.0092, splayZ: 0.06 },
  { xThumbRelative: -0.032, yOffset: 0.038, length: 0.062, radius: 0.0084, splayZ: 0.16 },
];

interface SharedHandMaterials {
  skinMain: THREE.MeshStandardMaterial;
  skinJoint: THREE.MeshStandardMaterial;
  skinShade: THREE.MeshStandardMaterial;
  sleeve: THREE.MeshStandardMaterial;
  leftBand: THREE.MeshStandardMaterial;
  rightBand: THREE.MeshStandardMaterial;
}

interface SculptedHandMeshProps {
  side: 'Left' | 'Right';
  mats: SharedHandMaterials;
  handGroupRef: React.RefObject<THREE.Group | null>;
  wristPivotRef: React.RefObject<THREE.Group | null>;
  fingerRefs: React.MutableRefObject<Array<THREE.Group | null>>;
  thumbRef: React.RefObject<THREE.Group | null>;
}

/**
 * Anatomically oriented 3D hand sharing 3 memoized skin materials (cuts ~38 GPU material binds/frame):
 * - Origin (0, 0, 0) = palm center seated tangent to the basketball
 * - +Z = inward palm normal (pointing INTO the basketball)
 * - +Y = toward fingertips
 * - Positive wristPivot.rotation.x snaps the wrist forward into an authentic basketball gooseneck!
 */
const SculptedHandMesh = memo(function SculptedHandMesh({
  side,
  mats,
  handGroupRef,
  wristPivotRef,
  fingerRefs,
  thumbRef,
}: SculptedHandMeshProps) {
  const thumbSign = side === 'Left' ? -1 : 1;

  return (
    <group ref={handGroupRef}>
      <group position={[0, -0.046, 0]}>
        <group ref={wristPivotRef}>
          <mesh position={[0, 0.002, 0]} material={mats.skinJoint}>
            <sphereGeometry args={[0.03, 10, 10]} />
          </mesh>

          <group position={[0, 0.046, 0]}>
            <mesh position={[0, 0, 0]} scale={[1.0, 1.0, 0.34]} material={mats.skinMain}>
              <sphereGeometry args={[0.048, 12, 10]} />
            </mesh>
            <mesh
              position={[0, 0.036, 0.002]}
              rotation={[0, 0, Math.PI / 2]}
              material={mats.skinMain}
            >
              <capsuleGeometry args={[0.013, 0.056, 4, 8]} />
            </mesh>
            <mesh position={[-thumbSign * 0.034, -0.002, 0.002]} material={mats.skinJoint}>
              <capsuleGeometry args={[0.013, 0.056, 4, 8]} />
            </mesh>
            <mesh
              position={[thumbSign * 0.032, -0.014, 0.008]}
              rotation={[0.25, 0, -thumbSign * 0.35]}
              material={mats.skinJoint}
            >
              <capsuleGeometry args={[0.015, 0.038, 4, 8]} />
            </mesh>

            <group
              ref={thumbRef}
              position={[thumbSign * 0.044, -0.006, 0.01]}
              rotation={[0.38, -thumbSign * 0.32, -thumbSign * 0.62]}
            >
              <mesh position={[0, 0.02, 0]} material={mats.skinMain}>
                <capsuleGeometry args={[0.0115, 0.026, 4, 6]} />
              </mesh>
              <group position={[0, 0.04, 0]} rotation={[0.32, 0, thumbSign * 0.14]}>
                <mesh position={[0, 0.014, 0]} material={mats.skinShade}>
                  <capsuleGeometry args={[0.0098, 0.018, 4, 6]} />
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
                  <mesh position={[0, p1 * 0.5, 0]} material={mats.skinMain}>
                    <capsuleGeometry args={[spec.radius, p1 * 0.62, 4, 6]} />
                  </mesh>
                  <group position={[0, p1, 0]} rotation={[0.34, 0, 0]}>
                    <mesh position={[0, p2 * 0.5, 0]} material={mats.skinJoint}>
                      <capsuleGeometry args={[spec.radius * 0.9, p2 * 0.58, 4, 6]} />
                    </mesh>
                    <group position={[0, p2, 0]} rotation={[0.26, 0, 0]}>
                      <mesh position={[0, p3 * 0.48, 0]} material={mats.skinShade}>
                        <capsuleGeometry args={[spec.radius * 0.8, p3 * 0.55, 4, 6]} />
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
});

interface ForearmBridgeProps {
  side: 'Left' | 'Right';
  mats: SharedHandMaterials;
  forearmRef: React.RefObject<THREE.Group | null>;
  wristbandRef: React.RefObject<THREE.Mesh | null>;
}

const ForearmBridge = memo(function ForearmBridge({
  side,
  mats,
  forearmRef,
  wristbandRef,
}: ForearmBridgeProps) {
  return (
    <group>
      <group ref={forearmRef}>
        <mesh material={mats.sleeve}>
          <cylinderGeometry args={[0.032, 0.044, 1, 12]} />
        </mesh>
      </group>
      <mesh ref={wristbandRef} material={side === 'Left' ? mats.leftBand : mats.rightBand}>
        <cylinderGeometry args={[0.035, 0.036, 0.046, 14]} />
      </mesh>
    </group>
  );
});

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
const _guideReleaseQuat = new THREE.Quaternion();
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

  _zAxis.copy(surfaceDir).negate().normalize();
  _xAxis.crossVectors(upHint, _zAxis).normalize();
  _yAxis.crossVectors(_zAxis, _xAxis).normalize();

  _rotMat.makeBasis(_xAxis, _yAxis, _zAxis);
  outQuat.setFromRotationMatrix(_rotMat);
}

export const VirtualHands = memo(function VirtualHands({
  latestFrameRef,
  gestureOutputRef,
  dribbleStateRef,
}: VirtualHandsProps) {
  const mats = useMemo<SharedHandMaterials>(
    () => ({
      skinMain: new THREE.MeshStandardMaterial({ color: '#d9a47e', roughness: 0.6 }),
      skinJoint: new THREE.MeshStandardMaterial({ color: '#cf9770', roughness: 0.62 }),
      skinShade: new THREE.MeshStandardMaterial({ color: '#c68d66', roughness: 0.62 }),
      sleeve: new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78 }),
      leftBand: new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#38bdf8',
        emissiveIntensity: 0.22,
        roughness: 0.48,
      }),
      rightBand: new THREE.MeshStandardMaterial({
        color: '#fb923c',
        emissive: '#fb923c',
        emissiveIntensity: 0.22,
        roughness: 0.48,
      }),
    }),
    [],
  );

  useEffect(() => {
    return () => {
      mats.skinMain.dispose();
      mats.skinJoint.dispose();
      mats.skinShade.dispose();
      mats.sleeve.dispose();
      mats.leftBand.dispose();
      mats.rightBand.dispose();
    };
  }, [mats]);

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
  const rightPos = useRef(
    new THREE.Vector3(0.05, COURT.HOLD_BASE_POS.y - 0.1, COURT.HOLD_BASE_POS.z + 0.06),
  );
  const leftQuat = useRef(new THREE.Quaternion());
  const rightQuat = useRef(new THREE.Quaternion());
  const followThroughBlend = useRef(0);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const frame = latestFrameRef.current;
    const gesture = gestureOutputRef.current;
    const dribble = dribbleStateRef.current;
    const center = gesture.handsCenter3D;

    const isFollowThrough =
      !dribble.active &&
      (gesture.state === 'SHOOTING' ||
        (gesture.state === 'COOLDOWN' && gesture.cooldownProgress < 0.68));

    // Snappy explosive wrist snap on release (dt*26), smooth relaxed recovery afterward (dt*7.5)
    const blendRate = isFollowThrough ? 26 : 7.5;
    followThroughBlend.current +=
      ((isFollowThrough ? 1 : 0) - followThroughBlend.current) * (1 - Math.exp(-dt * blendRate));

    const isDribbleEntering = dribble.active && dribble.blend < 0.98;
    const posSpeed = isFollowThrough ? 22 : isDribbleEntering ? 4.8 : dribble.active ? 9.5 : 14;
    const lerpRate = 1 - Math.exp(-dt * posSpeed);
    const ft = followThroughBlend.current;
    const rightIsShooter = gesture.shootingSide === 'Right';
    const leftFt = rightIsShooter ? ft * 0.48 : ft;
    const rightFt = rightIsShooter ? ft : ft * 0.48;
    const liveSnap = gesture.wristSnapProgress ?? 0;

    const idleBob =
      !frame?.left && !frame?.right ? Math.sin(performance.now() * 0.0025) * 0.006 : 0;
    _ballCenter.set(center.x, center.y + idleBob, center.z);

    let yTilt = 0;
    if (frame?.left && frame?.right && !isFollowThrough) {
      yTilt = THREE.MathUtils.clamp(
        (frame.right.palmCenter.y - frame.left.palmCenter.y) * 0.75,
        -0.22,
        0.22,
      );
    }

    if (dribble.active) {
      const isRightDribble = dribble.side === 'Right';
      const bounceWave = Math.sin(dribble.phase * Math.PI);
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
      // Authentic first-person basketball shooting form (Photo 1 "ngeker"):
      // - Shooting hand sits cleanly BEHIND & UNDER the ball (palm facing hoop & up, fingers hugging up the back, thumb inward)
      // - Guide hand rests lightly on the side hemisphere with fingers pointing upward
      if (rightIsShooter) {
        _leftSurfDir.set(-0.96, 0.03 + yTilt * 0.25, 0.28).normalize();
        _rightSurfDir.set(0.18, -0.48 - yTilt * 0.2, 0.86).normalize();
        _leftUpHint.set(0.06, 0.96, -0.26).normalize();
        _rightUpHint.set(0, 1, 0);
      } else {
        _leftSurfDir.set(-0.18, -0.48 + yTilt * 0.2, 0.86).normalize();
        _rightSurfDir.set(0.96, 0.03 - yTilt * 0.25, 0.28).normalize();
        _leftUpHint.set(0, 1, 0);
        _rightUpHint.set(-0.06, 0.96, -0.26).normalize();
      }

      const surfaceRadius = COURT.BALL_RADIUS + 0.014;

      computeTangentHandTransform(
        _ballCenter,
        _leftSurfDir,
        _leftUpHint,
        surfaceRadius + leftFt * 0.08,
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
        // Athletic extension + gooseneck wrist snap on shooting arm; guide hand peels cleanly aside!
        if (rightIsShooter) {
          _targetRightPos.x += -ft * 0.04;
          _targetRightPos.y += rightFt * 0.35;
          _targetRightPos.z -= rightFt * 0.26;

          _targetLeftPos.x -= ft * 0.095;
          _targetLeftPos.y += leftFt * 0.21;
          _targetLeftPos.z -= leftFt * 0.14;
        } else {
          _targetLeftPos.x += ft * 0.04;
          _targetLeftPos.y += leftFt * 0.35;
          _targetLeftPos.z -= leftFt * 0.26;

          _targetRightPos.x += ft * 0.095;
          _targetRightPos.y += rightFt * 0.21;
          _targetRightPos.z -= rightFt * 0.14;
        }

        _tmpEuler.set(0.42, Math.PI, 0);
        _followThroughQuat.setFromEuler(_tmpEuler);
        _tmpEuler.set(0.08, rightIsShooter ? 1.35 : -1.35, rightIsShooter ? 0.18 : -0.18);
        _guideReleaseQuat.setFromEuler(_tmpEuler);

        if (rightIsShooter) {
          _targetRightQuat.slerp(_followThroughQuat, rightFt * 0.92);
          _targetLeftQuat.slerp(_guideReleaseQuat, leftFt * 0.72);
        } else {
          _targetLeftQuat.slerp(_followThroughQuat, leftFt * 0.92);
          _targetRightQuat.slerp(_guideReleaseQuat, rightFt * 0.72);
        }
      }

      _aimTiltQuat.setFromAxisAngle(_upY, -gesture.aimOffset.x * 0.14);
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
        if (isShooter) {
          // Keep palm 100% flush on the basketball while aiming (0 rad), then snap cleanly into gooseneck (+1.18 rad) on release
          const preSnap = liveSnap * 0.32;
          wristPivot.rotation.x = preSnap * (1 - handFt) + 1.18 * handFt;
        } else {
          // Guide hand stays straight & open on peel-away
          wristPivot.rotation.x = handFt * 0.12;
        }
      }

      const openness = tracked ? tracked.openness : 0.55;
      const gripCurl = isShooter ? 0.34 + (1 - openness) * 0.18 : 0.24 + (1 - openness) * 0.18;
      const releaseCurl = isShooter ? 0.22 : 0.06; // Guide hand fingers splay open flat like Photo 2!
      const curl = gripCurl * (1 - handFt) + releaseCurl * handFt;

      for (let i = 0; i < fingers.length; i++) {
        const f = fingers[i];
        if (f) {
          f.rotation.x = curl + i * 0.022;
        }
      }
      if (thumb) {
        thumb.rotation.x = 0.34 * (1 - handFt) + (isShooter ? 0.14 : 0.04) * handFt;
      }

      _wristWorld.set(0, -0.048, 0).applyQuaternion(quat).add(pos);

      // Align shooting elbow neatly under the ball (classic vertical shooting L-arm); guide elbow slightly wider
      const elbowX = isShooter
        ? isLeft
          ? -0.22
          : 0.22
        : isLeft
          ? -0.34
          : 0.34;
      _elbowWorld.set(center.x * 0.5 + elbowX, 1.04, COURT.CAMERA_POS.z - 0.16);

      _armDir.subVectors(_wristWorld, _elbowWorld);
      const armLen = Math.max(0.18, _armDir.length());
      _armDir.normalize();
      _armQuat.setFromUnitVectors(_upY, _armDir);

      if (forearm) {
        const sleeveLen = Math.max(0.12, armLen - 0.025);
        _armMid.copy(_elbowWorld).addScaledVector(_armDir, sleeveLen * 0.5);
        forearm.position.copy(_armMid);
        forearm.quaternion.copy(_armQuat);
        forearm.scale.set(1, sleeveLen, 1);
      }

      if (band) {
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
        mats={mats}
        handGroupRef={leftHandRef}
        wristPivotRef={leftWristRef}
        fingerRefs={leftFingersRef}
        thumbRef={leftThumbRef}
      />
      <ForearmBridge side="Left" mats={mats} forearmRef={leftForearmRef} wristbandRef={leftBandRef} />

      <SculptedHandMesh
        side="Right"
        mats={mats}
        handGroupRef={rightHandRef}
        wristPivotRef={rightWristRef}
        fingerRefs={rightFingersRef}
        thumbRef={rightThumbRef}
      />
      <ForearmBridge
        side="Right"
        mats={mats}
        forearmRef={rightForearmRef}
        wristbandRef={rightBandRef}
      />
    </group>
  );
});
