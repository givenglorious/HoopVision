import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { COURT } from '../physics/constants';
import { createBrushedMetalTexture, createWallPaddingTextures } from './textures';

interface BasketballHoopProps {
  netSwayRef: React.MutableRefObject<{
    intensity: number;
    dirX: number;
    dirZ: number;
    splashAge: number;
  }>;
  rimShakeRef: React.MutableRefObject<number>;
  buzzerLit?: boolean;
}

const NET_SEGMENTS = 14;
const NET_TIERS = 6;
const NET_RING_VERTS = (NET_TIERS + 1) * NET_SEGMENTS;
const NET_EDGE_COUNT = NET_TIERS * NET_SEGMENTS * 2 + NET_SEGMENTS; // diagonals + crisp bottom hem ring

function writeNetMeshPositions(
  outPos: Float32Array,
  ringX: Float32Array,
  ringY: Float32Array,
  ringZ: Float32Array,
  intensity: number,
  splashAge: number,
  phase: number,
  dirX: number,
  dirZ: number,
): void {
  const topR = COURT.RIM_RADIUS - 0.01;
  const botR = COURT.NET_BOTTOM_RADIUS;
  const h = COURT.NET_HEIGHT;

  // Traveling bulge wave sweeping rapidly down the net as ball rips through (0..0.24s)
  const bulgeFront = Math.min(1.35, splashAge * 5.8);
  // Iconic upward splash whip flip on the lower net hem right after ball exits (0.07..0.46s)
  const whipEnv =
    splashAge > 0.05 && splashAge < 0.55
      ? Math.sin(((splashAge - 0.05) / 0.5) * Math.PI) * Math.min(1.2, intensity)
      : 0;

  for (let tier = 0; tier <= NET_TIERS; tier++) {
    const t = tier / NET_TIERS; // 0 = pinned on steel rim, 1 = bottom hem
    const pin = t * t; // Top tier stays 100% locked to steel rim hooks!
    // Natural NBA hourglass silhouette
    const baseR = topR * (1 - t) + botR * t - Math.sin(t * Math.PI) * 0.032;
    const baseY = -t * h;

    // 1. Traveling radial expansion bulge as the ball passes tier t
    const distFromWave = t - bulgeFront;
    const bulge =
      t > 0
        ? Math.exp(-(distFromWave * distFromWave) / 0.085) * 0.085 * Math.min(1.25, intensity)
        : 0;

    // 2. Bottom-hem upward whip flip + outward flare ("SPLASH!")
    const whipUp = pin * whipEnv * 0.165;
    const whipFlare = pin * whipEnv * 0.095;

    // 3. Tier-lagged damped rope ripple (bottom trails top like real woven nylon)
    const ropeRipple = Math.sin(phase - tier * 0.92) * pin * intensity;
    const sideShiftX = (dirX * 0.095 * pin * intensity + ropeRipple * 0.042);
    const sideShiftZ = (dirZ * 0.095 * pin * intensity + Math.cos(phase * 0.85 - tier * 0.85) * pin * intensity * 0.038);

    const rEff = baseR + bulge + whipFlare;
    const yEff = baseY + whipUp - bulge * 0.18;

    for (let i = 0; i < NET_SEGMENTS; i++) {
      const idx = tier * NET_SEGMENTS + i;
      const angle =
        (i / NET_SEGMENTS) * Math.PI * 2 +
        (tier % 2 === 1 ? Math.PI / NET_SEGMENTS : 0);
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      // Slight directional asymmetric kick so the side the ball exits flips higher!
      const dirDot = ca * dirX + sa * dirZ;
      const asymKick = pin * whipEnv * Math.max(0, dirDot) * 0.055;
      ringX[idx] = ca * (rEff + asymKick) + sideShiftX;
      ringY[idx] = yEff + asymKick * 0.85;
      ringZ[idx] = sa * (rEff + asymKick) + sideShiftZ;
    }
  }

  let ptr = 0;
  for (let tier = 0; tier < NET_TIERS; tier++) {
    for (let i = 0; i < NET_SEGMENTS; i++) {
      const a = tier * NET_SEGMENTS + i;
      const b1 = (tier + 1) * NET_SEGMENTS + i;
      const b2Idx = (i + NET_SEGMENTS - (tier % 2 === 0 ? 1 : -1)) % NET_SEGMENTS;
      const b2 = (tier + 1) * NET_SEGMENTS + b2Idx;

      outPos[ptr++] = ringX[a];
      outPos[ptr++] = ringY[a];
      outPos[ptr++] = ringZ[a];
      outPos[ptr++] = ringX[b1];
      outPos[ptr++] = ringY[b1];
      outPos[ptr++] = ringZ[b1];

      outPos[ptr++] = ringX[a];
      outPos[ptr++] = ringY[a];
      outPos[ptr++] = ringZ[a];
      outPos[ptr++] = ringX[b2];
      outPos[ptr++] = ringY[b2];
      outPos[ptr++] = ringZ[b2];
    }
  }

  // Crisp bottom braided hem loop connecting the final tier
  const lastTierBase = NET_TIERS * NET_SEGMENTS;
  for (let i = 0; i < NET_SEGMENTS; i++) {
    const a = lastTierBase + i;
    const b = lastTierBase + ((i + 1) % NET_SEGMENTS);
    outPos[ptr++] = ringX[a];
    outPos[ptr++] = ringY[a];
    outPos[ptr++] = ringZ[a];
    outPos[ptr++] = ringX[b];
    outPos[ptr++] = ringY[b];
    outPos[ptr++] = ringZ[b];
  }
}

/**
 * Pro-grade indoor arena basketball hoop:
 * - Padded hydraulic stanchion base & heavy steel boom arm
 * - Specular tempered glass backboard reflecting HDR stadium floods
 * - Powder-coated orange breakaway steel rim with bolted dual-spring flange
 * - Dynamic per-vertex traveling-wave braided nylon net (bulge -> upward splash whip -> rope ripple)
 */
export const BasketballHoop = memo(function BasketballHoop({
  netSwayRef,
  rimShakeRef,
  buzzerLit = false,
}: BasketballHoopProps) {
  const rimGroupRef = useRef<THREE.Group | null>(null);
  const netMatRef = useRef<THREE.LineBasicMaterial | null>(null);
  const phaseRef = useRef(0);
  const netIdleRef = useRef(true);
  const stanchionPadTex = useMemo(() => createWallPaddingTextures(), []);
  const steelTex = useMemo(() => createBrushedMetalTexture(), []);

  const { netGeom, netPosAttr, ringX, ringY, ringZ } = useMemo(() => {
    const positions = new Float32Array(NET_EDGE_COUNT * 2 * 3);
    const rx = new Float32Array(NET_RING_VERTS);
    const ry = new Float32Array(NET_RING_VERTS);
    const rz = new Float32Array(NET_RING_VERTS);
    writeNetMeshPositions(positions, rx, ry, rz, 0, 10, 0, 0, 0);

    const geom = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(positions, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', attr);
    return { netGeom: geom, netPosAttr: attr, ringX: rx, ringY: ry, ringZ: rz };
  }, []);

  useEffect(() => {
    return () => {
      stanchionPadTex.map.dispose();
      stanchionPadTex.bumpMap.dispose();
      steelTex.dispose();
      netGeom.dispose();
    };
  }, [stanchionPadTex, steelTex, netGeom]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    const sway = netSwayRef.current;
    if (sway.intensity > 0.002) {
      netIdleRef.current = false;
      sway.splashAge += dt;
      phaseRef.current += dt * 15.5;
      sway.intensity = Math.max(0, sway.intensity - dt * 1.15);

      writeNetMeshPositions(
        netPosAttr.array as Float32Array,
        ringX,
        ringY,
        ringZ,
        sway.intensity,
        sway.splashAge,
        phaseRef.current,
        sway.dirX,
        sway.dirZ,
      );
      netPosAttr.needsUpdate = true;

      if (netMatRef.current) {
        netMatRef.current.opacity = Math.min(1, 0.88 + sway.intensity * 0.14);
      }
    } else if (!netIdleRef.current) {
      netIdleRef.current = true;
      writeNetMeshPositions(netPosAttr.array as Float32Array, ringX, ringY, ringZ, 0, 10, 0, 0, 0);
      netPosAttr.needsUpdate = true;
      if (netMatRef.current) {
        netMatRef.current.opacity = 0.88;
      }
    }

    if (rimShakeRef.current > 0.001) {
      rimShakeRef.current = Math.max(0, rimShakeRef.current - dt * 5.2);
    }
    if (rimGroupRef.current) {
      const vib = Math.sin(performance.now() * 0.07) * rimShakeRef.current * 0.022;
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
      {/* Gold-amber stanchion trim stripe */}
      <mesh position={[0, 2.36, -1.52]}>
        <boxGeometry args={[0.47, 0.055, 0.19]} />
        <meshStandardMaterial color="#d4a259" roughness={0.32} metalness={0.45} />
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
        {/* Specular tempered glass with clearcoat reflecting overhead floods */}
        <mesh>
          <boxGeometry args={[bbW, bbH, COURT.BACKBOARD_THICKNESS]} />
          <meshPhysicalMaterial
            color="#eef2f6"
            transparent
            opacity={0.32}
            roughness={0.05}
            metalness={0.14}
            clearcoat={1.0}
            clearcoatRoughness={0.04}
            envMapIntensity={2.6}
          />
        </mesh>

        {/* Brushed chrome-aluminum outer border frame (glows NBA buzzer red at 0:00!) */}
        <mesh position={[0, bbH * 0.5, 0]}>
          <boxGeometry args={[bbW + 0.06, 0.045, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial
            color={buzzerLit ? '#ef4444' : '#e5e7eb'}
            emissive={buzzerLit ? '#ff2a1f' : '#000000'}
            emissiveIntensity={buzzerLit ? 2.4 : 0}
            roughness={0.16}
            metalness={0.88}
          />
        </mesh>
        <mesh position={[-bbW * 0.5, 0, 0]}>
          <boxGeometry args={[0.045, bbH, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial
            color={buzzerLit ? '#ef4444' : '#e5e7eb'}
            emissive={buzzerLit ? '#ff2a1f' : '#000000'}
            emissiveIntensity={buzzerLit ? 2.4 : 0}
            roughness={0.16}
            metalness={0.88}
          />
        </mesh>
        <mesh position={[bbW * 0.5, 0, 0]}>
          <boxGeometry args={[0.045, bbH, COURT.BACKBOARD_THICKNESS + 0.025]} />
          <meshStandardMaterial
            color={buzzerLit ? '#ef4444' : '#e5e7eb'}
            emissive={buzzerLit ? '#ff2a1f' : '#000000'}
            emissiveIntensity={buzzerLit ? 2.4 : 0}
            roughness={0.16}
            metalness={0.88}
          />
        </mesh>
        {/* Protective dark safety foam pad along lower glass edge */}
        <mesh position={[0, -bbH * 0.5 - 0.01, 0]}>
          <boxGeometry args={[bbW + 0.08, 0.075, COURT.BACKBOARD_THICKNESS + 0.04]} />
          <meshStandardMaterial color="#0f172a" roughness={0.78} />
        </mesh>

        {/* Crisp white inner perimeter pinstripe (unlit BasicMaterial — zero redundant PBR cost) */}
        <group position={[0, 0, COURT.BACKBOARD_THICKNESS * 0.5 + 0.003]}>
          <mesh position={[0, bbH * 0.5 - 0.04, 0]}>
            <boxGeometry args={[bbW - 0.06, 0.024, 0.003]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, -bbH * 0.5 + 0.04, 0]}>
            <boxGeometry args={[bbW - 0.06, 0.024, 0.003]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>

        {/* Official Shooter's Square on front face */}
        <group position={[0, -0.14, COURT.BACKBOARD_THICKNESS * 0.5 + 0.005]}>
          <mesh position={[0, 0.225, 0]}>
            <boxGeometry args={[0.61, 0.036, 0.004]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, -0.225, 0]}>
            <boxGeometry args={[0.61, 0.036, 0.004]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[-0.29, 0, 0]}>
            <boxGeometry args={[0.036, 0.45, 0.004]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0.29, 0, 0]}>
            <boxGeometry args={[0.036, 0.45, 0.004]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>
      </group>

      {/* Pro Breakaway Spring Rim + Animated Nylon Net */}
      <group ref={rimGroupRef} position={[COURT.HOOP_X, COURT.HOOP_Y, COURT.HOOP_Z]}>
        {/* Bolted Gloss-Orange Steel Flange Plate + Twin Chrome Breakaway Springs */}
        <mesh position={[0, -0.02, -COURT.RIM_RADIUS - 0.085]}>
          <boxGeometry args={[0.15, 0.1, 0.15]} />
          <meshPhysicalMaterial
            color="#f04e10"
            metalness={0.78}
            roughness={0.16}
            clearcoat={1.0}
            clearcoatRoughness={0.06}
            envMapIntensity={2.1}
          />
        </mesh>
        <mesh position={[-0.045, -0.055, -COURT.RIM_RADIUS - 0.045]} rotation={[0.45, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.012, 0.09, 8]} />
          <meshStandardMaterial color="#e5e7eb" metalness={0.92} roughness={0.15} />
        </mesh>
        <mesh position={[0.045, -0.055, -COURT.RIM_RADIUS - 0.045]} rotation={[0.45, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.012, 0.09, 8]} />
          <meshStandardMaterial color="#e5e7eb" metalness={0.92} roughness={0.15} />
        </mesh>

        {/* High-Gloss Powder-Coated Orange Breakaway Steel Rim Torus */}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[COURT.RIM_RADIUS, COURT.RIM_TUBE_RADIUS, 14, 40]} />
          <meshPhysicalMaterial
            color="#ff4d0a"
            metalness={0.82}
            roughness={0.12}
            clearcoat={1.0}
            clearcoatRoughness={0.05}
            emissive="#b83406"
            emissiveIntensity={0.16}
            envMapIntensity={2.5}
          />
        </mesh>

        {/* Dynamic Traveling-Wave Braided Nylon Net */}
        <lineSegments geometry={netGeom} position={[0, -0.008, 0]}>
          <lineBasicMaterial ref={netMatRef} color="#f5f0e6" transparent opacity={0.88} />
        </lineSegments>
      </group>
    </group>
  );
});
