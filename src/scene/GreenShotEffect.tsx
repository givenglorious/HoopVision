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

const RIBBON_POINTS = 22;

const _segDir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();

function createAuraGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0, 'rgba(74, 222, 128, 0.92)');
  grad.addColorStop(0.32, 'rgba(22, 163, 74, 0.72)');
  grad.addColorStop(0.66, 'rgba(5, 150, 105, 0.30)');
  grad.addColorStop(1, 'rgba(5, 150, 105, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRibbonGeometry(): {
  geom: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
} {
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
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geom.setAttribute('position', posAttr);
  geom.setIndex(indices);
  return { geom, posAttr };
}

/**
 * Clean flight-following shot trail & Green Release emerald glow aura:
 * - Zero burst rings or clutter over the basketball itself
 * - Normal shots: subtle translucent ivory-amber slipstream ribbon
 * - Green Release (88–100%): rich, dense emerald glow aura + dual-layer glowing ribbon trailing cleanly behind the ball
 */
export const GreenShotEffect = memo(function GreenShotEffect({ effectRef }: GreenShotEffectProps) {
  const { camera } = useThree();
  const coreRibbonRef = useRef<THREE.Mesh | null>(null);
  const auraRibbonRef = useRef<THREE.Mesh | null>(null);
  const auraSpriteRef = useRef<THREE.Sprite | null>(null);

  const {
    coreGeom,
    corePosAttr,
    coreMat,
    auraGeom,
    auraPosAttr,
    auraMat,
    auraTex,
    auraSpriteMat,
  } = useMemo(() => {
    const core = createRibbonGeometry();
    const aura = createRibbonGeometry();
    const tex = createAuraGlowTexture();

    const cMat = new THREE.MeshBasicMaterial({
      color: '#fed7aa',
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const aMat = new THREE.MeshBasicMaterial({
      color: '#16a34a',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const sMat = new THREE.SpriteMaterial({
      map: tex,
      color: '#22c55e',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    return {
      coreGeom: core.geom,
      corePosAttr: core.posAttr,
      coreMat: cMat,
      auraGeom: aura.geom,
      auraPosAttr: aura.posAttr,
      auraMat: aMat,
      auraTex: tex,
      auraSpriteMat: sMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      coreGeom.dispose();
      coreMat.dispose();
      auraGeom.dispose();
      auraMat.dispose();
      auraTex.dispose();
      auraSpriteMat.dispose();
    };
  }, [coreGeom, coreMat, auraGeom, auraMat, auraTex, auraSpriteMat]);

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
        pointsRef.current[0].x = fx.ballX;
        pointsRef.current[0].y = fx.ballY;
        pointsRef.current[0].z = fx.ballZ;
      }
    } else if (fadeOutRef.current > 0) {
      fadeOutRef.current = Math.max(0, fadeOutRef.current - dt * 4.2);
    }

    const showRibbon = fadeOutRef.current > 0.01 && pointCountRef.current >= 2;
    const showGreenAura = showRibbon && fx.isGreen;

    if (coreRibbonRef.current) coreRibbonRef.current.visible = showRibbon;
    if (auraRibbonRef.current) auraRibbonRef.current.visible = showGreenAura;
    if (auraSpriteRef.current) auraSpriteRef.current.visible = showGreenAura;

    if (!showRibbon) return;

    const pts = pointsRef.current;
    const coreArr = corePosAttr.array as Float32Array;
    const auraArr = auraPosAttr.array as Float32Array;
    const isPerfect100 = fx.quality >= 99;

    if (fx.isGreen) {
      coreMat.color.set(isPerfect100 ? '#4ade80' : '#22c55e');
      coreMat.blending = THREE.AdditiveBlending;
      coreMat.opacity = (isPerfect100 ? 0.84 : 0.72) * fadeOutRef.current;

      auraMat.color.set(isPerfect100 ? '#16a34a' : '#15803d');
      auraMat.opacity = (isPerfect100 ? 0.56 : 0.46) * fadeOutRef.current;
    } else {
      coreMat.color.set('#fed7aa');
      coreMat.blending = THREE.NormalBlending;
      coreMat.opacity = 0.2 * fadeOutRef.current;
    }

    const coreHalfW = fx.isGreen ? (isPerfect100 ? 0.074 : 0.064) : 0.04;
    const auraHalfW = isPerfect100 ? 0.165 : 0.145;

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

      // Smooth teardrop profile: starts slightly behind the ball face so the ball itself stays crisp
      const t = i / (RIBBON_POINTS - 1);
      const headPinch = i === 0 ? 0.48 : 1;
      const taper = Math.pow(1 - t, 1.25) * headPinch;
      const cw = coreHalfW * taper;
      const base = i * 6;

      coreArr[base] = cur.x + _side.x * cw;
      coreArr[base + 1] = cur.y + _side.y * cw;
      coreArr[base + 2] = cur.z + _side.z * cw;
      coreArr[base + 3] = cur.x - _side.x * cw;
      coreArr[base + 4] = cur.y - _side.y * cw;
      coreArr[base + 5] = cur.z - _side.z * cw;

      if (fx.isGreen) {
        const aw = auraHalfW * Math.pow(1 - t, 1.1) * (i === 0 ? 0.65 : 1);
        auraArr[base] = cur.x + _side.x * aw;
        auraArr[base + 1] = cur.y + _side.y * aw;
        auraArr[base + 2] = cur.z + _side.z * aw;
        auraArr[base + 3] = cur.x - _side.x * aw;
        auraArr[base + 4] = cur.y - _side.y * aw;
        auraArr[base + 5] = cur.z - _side.z * aw;
      }
    }

    corePosAttr.needsUpdate = true;
    coreGeom.computeBoundingSphere();

    if (fx.isGreen) {
      auraPosAttr.needsUpdate = true;
      auraGeom.computeBoundingSphere();

      // Seat the soft emerald aura halo just behind the ball along its wake (never covering the leather ball!)
      const sprite = auraSpriteRef.current;
      if (sprite) {
        const wakePt = pts[Math.min(2, pointCountRef.current - 1)];
        sprite.position.set(wakePt.x, wakePt.y, wakePt.z);
        const haloSize = isPerfect100 ? 0.56 : 0.48;
        sprite.scale.set(haloSize, haloSize, 1);
        auraSpriteMat.opacity = (isPerfect100 ? 0.78 : 0.66) * fadeOutRef.current;
      }
    }
  });

  return (
    <group>
      {/* Outer dense emerald glow aura ribbon (Green Release only) */}
      <mesh
        ref={auraRibbonRef}
        geometry={auraGeom}
        material={auraMat}
        frustumCulled={false}
        visible={false}
      />

      {/* Core tapered 3D flight ribbon */}
      <mesh
        ref={coreRibbonRef}
        geometry={coreGeom}
        material={coreMat}
        frustumCulled={false}
        visible={false}
      />

      {/* Soft dense emerald aura glow trailing immediately in the ball's wake */}
      <sprite ref={auraSpriteRef} material={auraSpriteMat} visible={false} />
    </group>
  );
});
