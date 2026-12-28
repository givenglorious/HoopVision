import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GestureOutput } from '../cv/types';
import { COURT } from '../physics/constants';

interface AimGuideProps {
  gestureOutputRef: React.MutableRefObject<GestureOutput>;
  visible: boolean;
}

/**
 * Crisp diegetic rim-plane aim indicator mapped 1-to-1 to GestureRecognizer's exact `targetX`.
 * Turns glowing emerald when aligned inside the rim opening, amber when slightly off-center.
 */
export function AimGuide({ gestureOutputRef, visible }: AimGuideProps) {
  const reticleRef = useRef<THREE.Group | null>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const dotMatRef = useRef<THREE.MeshBasicMaterial | null>(null);

  useFrame(() => {
    const g = reticleRef.current;
    if (!g) return;
    const out = gestureOutputRef.current;
    const active = visible && (out.state === 'HOLDING' || out.state === 'AIMING');
    g.visible = active;
    if (!active) return;

    const targetX = THREE.MathUtils.clamp(out.targetX, -1.4, 1.4);
    const targetY = COURT.HOOP_Y + 0.04;

    g.position.set(targetX, targetY, COURT.HOOP_Z + 0.25);

    const onTarget = Math.abs(targetX - COURT.HOOP_X) <= COURT.RIM_RADIUS * 0.55;
    if (ringMatRef.current) {
      ringMatRef.current.color.set(onTarget ? '#34d399' : '#fb923c');
      ringMatRef.current.opacity = onTarget ? 0.78 : 0.55;
    }
    if (dotMatRef.current) {
      dotMatRef.current.color.set(onTarget ? '#ecfdf5' : '#fff7ed');
    }
  });

  return (
    <group ref={reticleRef} visible={false}>
      <mesh>
        <ringGeometry args={[0.068, 0.086, 36]} />
        <meshBasicMaterial
          ref={ringMatRef}
          color="#34d399"
          transparent
          opacity={0.7}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh>
        <circleGeometry args={[0.016, 16]} />
        <meshBasicMaterial
          ref={dotMatRef}
          color="#ffffff"
          transparent
          opacity={0.9}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
