import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { COURT } from '../physics/constants';
import { createBrushedMetalTexture, createWallPaddingTextures } from './textures';

interface BasketballHoopProps {
  netSwayRef: React.MutableRefObject<{ intensity: number; dirX: number; dirZ: number }>;
  rimShakeRef: React.MutableRefObject<number>;
}

/**
 * Pro-grade indoor arena basketball hoop:
 * - Padded hydraulic stanchion base & heavy steel boom arm
 * - Specular tempered glass backboard reflecting HDR stadium floods, protective foam bottom edge,
 *   metallic perimeter frame & bright official shooter's square
 * - Powder-coated orange breakaway steel rim with bolted dual-spring flange
 * - Multi-tier braided nylon net reacting dynamically to swishes
 */
export const BasketballHoop = memo(function BasketballHoop({ netSwayRef, rimShakeRef }: BasketballHoopProps) {
  const netGroupRef = useRef<THREE.Group | null>(null);
  const rimGroupRef = useRef<THREE.Group | null>(null);
  const phaseRef = useRef(0);
  const stanchionPadTex = useMemo(() => createWallPaddingTextures(), []);
  const steelTex = useMemo(() => createBrushedMetalTexture(), []);

  useEffect(() => {
    return () => {
      stanchionPadTex.map.dispose();
      stanchionPadTex.bumpMap.dispose();
      steelTex.dispose();
    };
  }, [stanchionPadTex, steelTex]);

  const netLinesGeometry = useMemo(() => {
    const positions: number[] = [];
    const segments = 12;
    const tiers = 5;
    const topR = COURT.RIM_RADIUS - 0.012;
    const botR = COURT.NET_BOTTOM_RADIUS;
    const h = COURT.NET_HEIGHT;

    const ringPoint = (tier: number, idx: number): [number, number, number] => {
      const t = tier / tiers;
      const r = topR * (1 - t) + botR * t - Math.sin(t * Math.PI) * 0.025;
      const angle =
        ((idx % segments) / segments) * Math.PI * 2 +
        (tier % 2 === 1 ? Math.PI / segments : 0);
      return [Math.cos(angle) * r, -t * h, Math.sin(angle) * r];
    };

    for (let tier = 0; tier < tiers; tier++) {
      for (let i = 0; i < segments; i++) {
        const p0 = ringPoint(tier, i);
        const p1 = ringPoint(tier + 1, i);
        const p2 = ringPoint(
          tier + 1,
          (i + segments - (tier % 2 === 0 ? 1 : -1)) % segments,
        );
        positions.push(...p0, ...p1);
        positions.push(...p0, ...p2);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geom;
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    const sway = netSwayRef.current;
    if (sway.intensity > 0.001) {
      phaseRef.current += dt * 16;
      sway.intensity = Math.max(0, sway.intensity - dt * 1.9);
    }

    if (netGroupRef.current) {
      const wave = Math.sin(phaseRef.current) * sway.intensity;
      netGroupRef.current.rotation.x = wave * 0.28 + sway.dirZ * sway.intensity * 0.18;
      netGroupRef.current.rotation.z = -wave * 0.22 - sway.dirX * sway.intensity * 0.18;
      const flare = 1 + sway.intensity * 0.22;
      netGroupRef.current.scale.set(flare, 1 - sway.intensity * 0.08, flare);
    }

    if (rimShakeRef.current > 0.001) {
      rimShakeRef.current = Math.max(0, rimShakeRef.current - dt * 4.5);
    }
    if (rimGroupRef.current) {
      const vib = Math.sin(performance.now() * 0.06) * rimShakeRef.current * 0.025;
      rimGroupRef.current.rotation.x = vib;
    }
  });

  const backboardCenterY = (COURT.BACKBOARD_BOTTOM_Y + COURT.BACKBOARD_TOP_Y) * 0.5;
  const bbZ = COURT.BACKBOARD_Z;
  const bbW = COURT.BACKBOARD_WIDTH;
  const bbH = COURT.BACKBOARD_HEIGHT;

  return (
    <group>
      {/* Heavy-duty Padded Arena Hydraulic Stanchion */}
      <mesh position={[0, 1.85, -1.8]} castShadow receiveShadow>
        <boxGeometry args={[0.42, 3.7, 0.42]} />
        <meshStandardMaterial map={steelTex} metalness={0.62} roughness={0.38} />
      </mesh>
      {/* Quilted Stitched Arena Stanchion Front Cushion Pad */}
      <mesh position={[0, 1.18, -1.52]} castShadow>
        <boxGeometry args={[0.46, 2.36, 0.18]} />
        <meshStandardMaterial
          map={stanchionPadTex.map}
          bumpMap={stanchionPadTex.bumpMap}
          bumpScale={0.025}
          roughness={0.5}
          metalness={0.05}
        />
      </mesh>
      {/* Orange stanchion trim stripe */}
      <mesh position={[0, 2.36, -1.52]}>
        <boxGeometry args={[0.47, 0.06, 0.19]} />
        <meshStandardMaterial color="#f97316" roughness={0.35} metalness={0.3} />
      </mesh>
      {/* Angled Steel Boom Arm + Diagonal Strut */}
      <mesh position={[0, 3.45, -1.12]} rotation={[-0.18, 0, 0]} castShadow>
        <boxGeometry args={[0.24, 0.24, 1.48]} />
        <meshStandardMaterial map={steelTex} metalness={0.8} roughness={0.28} />
      </mesh>
      <mesh position={[0, 2.95, -1.2]} rotation={[0.45, 0, 0]} castShadow>
        <cylinderGeometry args={[0.045, 0.045, 1.35, 12]} />
        <meshStandardMaterial map={steelTex} metalness={0.85} roughness={0.25} />
      </mesh>

      {/* Tempered Arena Glass Backboard */}
      <group position={[0, backboardCenterY, bbZ - COURT.BACKBOARD_THICKNESS * 0.5]}>
        {/* Specular tempered glass reflecting HDR overhead stadium lights (lean single-pass PBR) */}
        <mesh receiveShadow>
          <boxGeometry args={[bbW, bbH, COURT.BACKBOARD_THICKNESS]} />
          <meshStandardMaterial
            color="#e2e8f0"
            transparent
            opacity={0.34}
            roughness={0.06}
            metalness={0.22}
            envMapIntensity={1.85}
          />
        </mesh>

        {/* Brushed aluminum outer border frame */}
        <mesh position={[0, bbH * 0.5, 0]}>
          <boxGeometry args={[bbW + 0.06, 0.045, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.22} metalness={0.8} />
        </mesh>
        <mesh position={[-bbW * 0.5, 0, 0]}>
          <boxGeometry args={[0.045, bbH, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.22} metalness={0.8} />
        </mesh>
        <mesh position={[bbW * 0.5, 0, 0]}>
          <boxGeometry args={[0.045, bbH, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.22} metalness={0.8} />
        </mesh>
        {/* Protective dark safety foam pad along lower glass edge */}
        <mesh position={[0, -bbH * 0.5 - 0.01, 0]}>
          <boxGeometry args={[bbW + 0.08, 0.075, COURT.BACKBOARD_THICKNESS + 0.04]} />
          <meshStandardMaterial color="#0f172a" roughness={0.78} />
        </mesh>

        {/* Crisp white inner perimeter pinstripe */}
        <group position={[0, 0, COURT.BACKBOARD_THICKNESS * 0.5 + 0.003]}>
          <mesh position={[0, bbH * 0.5 - 0.04, 0]}>
            <boxGeometry args={[bbW - 0.06, 0.024, 0.003]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.2} />
          </mesh>
          <mesh position={[0, -bbH * 0.5 + 0.04, 0]}>
            <boxGeometry args={[bbW - 0.06, 0.024, 0.003]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.2} />
          </mesh>
        </group>

        {/* Official Shooter's Square on front face */}
        <group position={[0, -0.14, COURT.BACKBOARD_THICKNESS * 0.5 + 0.005]}>
          <mesh position={[0, 0.225, 0]}>
            <boxGeometry args={[0.61, 0.036, 0.004]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0, -0.225, 0]}>
            <boxGeometry args={[0.61, 0.036, 0.004]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[-0.29, 0, 0]}>
            <boxGeometry args={[0.036, 0.45, 0.004]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.35} />
          </mesh>
          <mesh position={[0.29, 0, 0]}>
            <boxGeometry args={[0.036, 0.45, 0.004]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.35} />
          </mesh>
        </group>
      </group>

      {/* Pro Breakaway Spring Rim + Animated Nylon Net */}
      <group ref={rimGroupRef} position={[COURT.HOOP_X, COURT.HOOP_Y, COURT.HOOP_Z]}>
        {/* Bolted Steel Flange Plate */}
        <mesh position={[0, -0.02, -COURT.RIM_RADIUS - 0.085]} castShadow>
          <boxGeometry args={[0.15, 0.1, 0.15]} />
          <meshStandardMaterial color="#ea580c" metalness={0.65} roughness={0.28} />
        </mesh>

        {/* Powder-Coated Orange Steel Rim Torus */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[COURT.RIM_RADIUS, COURT.RIM_TUBE_RADIUS, 12, 36]} />
          <meshStandardMaterial
            color="#ff5714"
            metalness={0.62}
            roughness={0.24}
            emissive="#c2410c"
            emissiveIntensity={0.14}
            envMapIntensity={1.4}
          />
        </mesh>

        {/* Animated Braided Nylon Net */}
        <group ref={netGroupRef} position={[0, -0.01, 0]}>
          <lineSegments geometry={netLinesGeometry}>
            <lineBasicMaterial color="#f8fafc" transparent opacity={0.92} />
          </lineSegments>
        </group>
      </group>
    </group>
  );
});
