import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export interface GreenEffectState {
  active: boolean;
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

const TRAIL_COUNT = 10;
const SPARK_ANGLES = [0, 0.785, 1.57, 2.356, 3.141, 3.927, 4.712, 5.497];

/**
 * Lightweight zero-allocation 3D emerald "GREEN RELEASE" effect:
 * - Expanding shockwave ring + 8 radial ticks at the exact release point
 * - Crisp emerald trail beads following the ball's rainbow arc in flight
 */
export const GreenShotEffect = memo(function GreenShotEffect({ effectRef }: GreenShotEffectProps) {
  const burstGroupRef = useRef<THREE.Group | null>(null);
  const ringRef = useRef<THREE.Mesh | null>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const sparkRefs = useRef<Array<THREE.Mesh | null>>([]);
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
  const trailRefs = useRef<Array<THREE.Mesh | null>>([]);
  const trailMatRefs = useRef<Array<THREE.MeshBasicMaterial | null>>([]);

  useEffect(() => {
    return () => {
      sparkMaterial.dispose();
    };
  }, [sparkMaterial]);

  const trailHistory = useRef<Array<{ x: number; y: number; z: number }>>(
    Array.from({ length: TRAIL_COUNT }, () => ({ x: 0, y: -10, z: 0 })),
  );
  const lastShotIdRef = useRef(-1);
  const sampleAccumRef = useRef(0);

  useFrame((_, delta) => {
    const fx = effectRef.current;
    const nowMs = performance.now();

    if (fx.active && fx.shotId !== lastShotIdRef.current) {
      lastShotIdRef.current = fx.shotId;
      sampleAccumRef.current = 0;
      for (let i = 0; i < TRAIL_COUNT; i++) {
        trailHistory.current[i].x = fx.originX;
        trailHistory.current[i].y = fx.originY;
        trailHistory.current[i].z = fx.originZ;
      }
    }

    const elapsedSec = fx.active ? (nowMs - fx.startTimeMs) / 1000 : 99;
    const burstAlive = fx.active && elapsedSec >= 0 && elapsedSec < 0.48;

    if (burstGroupRef.current) {
      burstGroupRef.current.visible = burstAlive;
      if (burstAlive) {
        const p = elapsedSec / 0.48;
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

    const showTrail = fx.active && fx.ballInFlight && elapsedSec < 3.6;
    if (showTrail) {
      sampleAccumRef.current += Math.min(delta, 0.05);
      if (sampleAccumRef.current >= 0.022) {
        sampleAccumRef.current = 0;
        for (let i = TRAIL_COUNT - 1; i > 0; i--) {
          trailHistory.current[i].x = trailHistory.current[i - 1].x;
          trailHistory.current[i].y = trailHistory.current[i - 1].y;
          trailHistory.current[i].z = trailHistory.current[i - 1].z;
        }
        trailHistory.current[0].x = fx.ballX;
        trailHistory.current[0].y = fx.ballY;
        trailHistory.current[0].z = fx.ballZ;
      }
    }

    for (let i = 0; i < TRAIL_COUNT; i++) {
      const m = trailRefs.current[i];
      const mat = trailMatRefs.current[i];
      if (!m || !mat) continue;
      m.visible = showTrail;
      if (showTrail) {
        const pt = trailHistory.current[i];
        const frac = 1 - i / TRAIL_COUNT;
        m.position.set(pt.x, pt.y, pt.z);
        const s = 0.28 + frac * 0.65;
        m.scale.set(s, s, s);
        mat.opacity = frac * 0.42;
      }
    }
  });

  return (
    <group>
      {/* Release-point emerald burst ring + radial ticks */}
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

      {/* Pooled emerald arc trail following a Green Release shot */}
      {Array.from({ length: TRAIL_COUNT }).map((_, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            trailRefs.current[idx] = el;
          }}
          visible={false}
        >
          <sphereGeometry args={[0.062, 10, 8]} />
          <meshBasicMaterial
            ref={(el) => {
              trailMatRefs.current[idx] = el;
            }}
            color={idx < 3 ? '#86efac' : '#22c55e'}
            transparent
            opacity={0.35}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
});
