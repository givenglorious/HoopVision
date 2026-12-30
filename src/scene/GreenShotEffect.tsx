import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

export interface GreenEffectState {
  active: boolean; // True while any shot arc ribbon is active
  isGreen: boolean; // True for Green Release (88–100% timing & aim)
  shotId: number;
  quality: number;
  startTimeMs: number;
  originX: number;
  originY: number;
  originZ: number;
  ballInFlight: boolean;
  ballX: number;
  ballY: number;
  ballZ: number;
}

interface GreenShotEffectProps {
  effectRef: React.MutableRefObject<GreenEffectState>;
}

const RIBBON_POINTS = 20;
const SPARK_ANGLES = [0, 0.785, 1.57, 2.356, 3.141, 3.927, 4.712, 5.497];

const _segDir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();

/**
 * Single-draw-call tapered 3D slipstream ribbon trail for EVERY thrown basketball:
 * - Normal shots: crisp warm ivory-amber motion ribbon giving authentic weight & arc readability
 * - Green Release (88–100%): vibrant emerald ribbon + fingertip expanding shockwave ring & 8 radial sparks
 * Zero per-frame allocations for locked 60fps flight smoothness.
 */
export const GreenShotEffect = memo(function GreenShotEffect({ effectRef }: GreenShotEffectProps) {
  const { camera } = useThree();
  const burstGroupRef = useRef<THREE.Group | null>(null);
  const ringRef = useRef<THREE.Mesh | null>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const sparkRefs = useRef<Array<THREE.Mesh | null>>([]);
  const ribbonMeshRef = useRef<THREE.Mesh | null>(null);

  const sparkMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#86efac',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [],
  );

  // Pre-allocated single triangle-strip ribbon geometry (1 draw call!)
  const { ribbonGeom, ribbonPosAttr, ribbonMat } = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(RIBBON_POINTS * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < RIBBON_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    const attr = new THREE.BufferAttribute(positions, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', attr);
    geom.setIndex(indices);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffedd5',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    return { ribbonGeom: geom, ribbonPosAttr: attr, ribbonMat: mat };
  }, []);

  useEffect(() => {
    return () => {
      sparkMaterial.dispose();
      ribbonGeom.dispose();
      ribbonMat.dispose();
    };
  }, [sparkMaterial, ribbonGeom, ribbonMat]);

  const pointsRef = useRef<Array<{ x: number; y: number; z: number }>>(
    Array.from({ length: RIBBON_POINTS }, () => ({ x: 0, y: -10, z: 0 })),
  );
  const pointCountRef = useRef(0);
  const lastShotIdRef = useRef(-1);
  const sampleAccumRef = useRef(0);
  const fadeOutRef = useRef(0);

  useFrame((_, delta) => {
    const fx = effectRef.current;
    const dt = Math.min(delta, 0.05);
    const nowMs = performance.now();

    if (fx.active && fx.shotId !== lastShotIdRef.current) {
      lastShotIdRef.current = fx.shotId;
      sampleAccumRef.current = 0;
      pointCountRef.current = 1;
      fadeOutRef.current = 1;
      for (let i = 0; i < RIBBON_POINTS; i++) {
        pointsRef.current[i].x = fx.originX;
        pointsRef.current[i].y = fx.originY;
        pointsRef.current[i].z = fx.originZ;
      }
    }

    const elapsedSec = fx.active ? (nowMs - fx.startTimeMs) / 1000 : 99;
    const burstAlive = fx.active && fx.isGreen && elapsedSec >= 0 && elapsedSec < 0.46;

    if (burstGroupRef.current) {
      burstGroupRef.current.visible = burstAlive;
      if (burstAlive) {
        const p = elapsedSec / 0.46;
        const ease = 1 - Math.pow(1 - p, 3);
        const isPerfect100 = fx.quality >= 99;
        burstGroupRef.current.position.set(fx.originX, fx.originY, fx.originZ);

        if (ringRef.current && ringMatRef.current) {
          const s = 0.65 + ease * (isPerfect100 ? 2.4 : 1.9);
          ringRef.current.scale.set(s, s, 1);
          ringMatRef.current.opacity = (1 - p) * (isPerfect100 ? 0.95 : 0.8);
          ringMatRef.current.color.set(isPerfect100 ? '#4ade80' : '#22c55e');
        }

        sparkMaterial.opacity = Math.max(0, (1 - p * 1.15) * 0.9);
        const sparkRadius = 0.14 + ease * (isPerfect100 ? 0.34 : 0.26);
        for (let i = 0; i < SPARK_ANGLES.length; i++) {
          const mesh = sparkRefs.current[i];
          if (!mesh) continue;
          const a = SPARK_ANGLES[i];
          mesh.position.set(Math.cos(a) * sparkRadius, Math.sin(a) * sparkRadius, 0);
          mesh.scale.set(1, 1 - p * 0.6, 1);
        }
      }
    }

    const flightActive = fx.active && fx.ballInFlight && elapsedSec < 4.5;
    if (flightActive) {
      fadeOutRef.current = 1;
      sampleAccumRef.current += dt;
      if (sampleAccumRef.current >= 0.015) {
        sampleAccumRef.current = 0;
        const pts = pointsRef.current;
        for (let i = RIBBON_POINTS - 1; i > 0; i--) {
          pts[i].x = pts[i - 1].x;
          pts[i].y = pts[i - 1].y;
          pts[i].z = pts[i - 1].z;
        }
        pts[0].x = fx.ballX;
        pts[0].y = fx.ballY;
        pts[0].z = fx.ballZ;
        if (pointCountRef.current < RIBBON_POINTS) pointCountRef.current += 1;
      } else {
        // Keep ribbon head pinned cleanly to ball center every 60fps frame (zero detached gap!)
        pointsRef.current[0].x = fx.ballX;
        pointsRef.current[0].y = fx.ballY;
        pointsRef.current[0].z = fx.ballZ;
      }
    } else if (fadeOutRef.current > 0) {
      fadeOutRef.current = Math.max(0, fadeOutRef.current - dt * 4.5);
    }

    const showRibbon = fadeOutRef.current > 0.01 && pointCountRef.current >= 2;
    if (ribbonMeshRef.current) {
      ribbonMeshRef.current.visible = showRibbon;
    }

    if (showRibbon) {
      const pts = pointsRef.current;
      const arr = ribbonPosAttr.array as Float32Array;
      const maxHalfWidth = fx.isGreen ? 0.072 : 0.044;

      ribbonMat.color.set(fx.isGreen ? '#34d399' : '#fed7aa');
      ribbonMat.opacity = (fx.isGreen ? 0.52 : 0.22) * fadeOutRef.current;

      for (let i = 0; i < RIBBON_POINTS; i++) {
        const cur = pts[Math.min(i, pointCountRef.current - 1)];
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pointCountRef.current - 1, i + 1)];

        _segDir.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
        if (_segDir.lengthSq() < 1e-6) {
          _segDir.set(0, 0, -1);
        } else {
          _segDir.normalize();
        }

        _toCam.set(
          camera.position.x - cur.x,
          camera.position.y - cur.y,
          camera.position.z - cur.z,
        );
        _side.crossVectors(_segDir, _toCam);
        if (_side.lengthSq() < 1e-6) {
          _side.set(1, 0, 0);
        } else {
          _side.normalize();
        }

        // Smooth teardrop taper: widest just behind ball, razor-thin tail
        const t = i / (RIBBON_POINTS - 1);
        const halfW = maxHalfWidth * Math.pow(1 - t, 1.35) * (i === 0 ? 0.55 : 1);

        const base = i * 6;
        arr[base] = cur.x + _side.x * halfW;
        arr[base + 1] = cur.y + _side.y * halfW;
        arr[base + 2] = cur.z + _side.z * halfW;
        arr[base + 3] = cur.x - _side.x * halfW;
        arr[base + 4] = cur.y - _side.y * halfW;
        arr[base + 5] = cur.z - _side.z * halfW;
      }

      ribbonPosAttr.needsUpdate = true;
      ribbonGeom.computeBoundingSphere();
    }
  });

  return (
    <group>
      {/* Release-point emerald burst ring + radial ticks (Green Release only) */}
      <group ref={burstGroupRef} visible={false}>
        <mesh ref={ringRef}>
          <ringGeometry args={[0.14, 0.175, 32]} />
          <meshBasicMaterial
            ref={ringMatRef}
            color="#22c55e"
            transparent
            opacity={0.85}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
        {SPARK_ANGLES.map((angle, idx) => (
          <mesh
            key={idx}
            ref={(el) => {
              sparkRefs.current[idx] = el;
            }}
            rotation={[0, 0, angle - Math.PI * 0.5]}
            material={sparkMaterial}
          >
            <planeGeometry args={[0.012, 0.068]} />
          </mesh>
        ))}
      </group>

      {/* Single-draw-call tapered 3D slipstream arc ribbon */}
      <mesh
        ref={ribbonMeshRef}
        geometry={ribbonGeom}
        material={ribbonMat}
        frustumCulled={false}
        visible={false}
      />
    </group>
  );
});
