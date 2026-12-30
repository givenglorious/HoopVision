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

const RIBBON_POINTS = 26;
const SPARK_COUNT = 18;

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
  grad.addColorStop(0, 'rgba(220, 252, 231, 0.96)');
  grad.addColorStop(0.28, 'rgba(34, 197, 94, 0.88)');
  grad.addColorStop(0.62, 'rgba(21, 128, 61, 0.44)');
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
 * Flight-following Green Release Lightsaber trail & companion emerald spark wake:
 * - Normal shots: subtle thin ivory-amber slipstream ribbon
 * - Green Release (88–100%): razor-slim, SOLID (non-translucent) luminous white-emerald lightsaber core
 *   wrapped in a rich, deeply saturated green plasma sheath + companion emerald halo & sparkling energy embers.
 */
export const GreenShotEffect = memo(function GreenShotEffect({ effectRef }: GreenShotEffectProps) {
  const { camera } = useThree();
  const coreRibbonRef = useRef<THREE.Mesh | null>(null);
  const auraRibbonRef = useRef<THREE.Mesh | null>(null);
  const auraSpriteRef = useRef<THREE.Sprite | null>(null);
  const sparksRef = useRef<THREE.Points | null>(null);

  const {
    coreGeom,
    corePosAttr,
    coreMat,
    auraGeom,
    auraPosAttr,
    auraMat,
    auraTex,
    auraSpriteMat,
    sparkGeom,
    sparkPosAttr,
    sparkMat,
    sparkSeeds,
  } = useMemo(() => {
    const core = createRibbonGeometry();
    const aura = createRibbonGeometry();
    const tex = createAuraGlowTexture();

    // Slim solid lightsaber inner core (NormalBlending + toneMapped:false = crisp opaque plasma, never watery!)
    const cMat = new THREE.MeshBasicMaterial({
      color: '#ecfdf5',
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });

    // Rich deeply saturated green outer lightsaber sheath (opaque-feeling bold emerald color, slim profile)
    const aMat = new THREE.MeshBasicMaterial({
      color: '#16a34a',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });

    // Companion emerald plasma wake halo behind the ball
    const sMat = new THREE.SpriteMaterial({
      map: tex,
      color: '#22c55e',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    // Companion emerald energy sparks trailing cleanly along the lightsaber wake (1 draw call!)
    const sGeom = new THREE.BufferGeometry();
    const sPos = new Float32Array(SPARK_COUNT * 3);
    const sAttr = new THREE.BufferAttribute(sPos, 3);
    sAttr.setUsage(THREE.DynamicDrawUsage);
    sGeom.setAttribute('position', sAttr);

    const pMat = new THREE.PointsMaterial({
      map: tex,
      color: '#4ade80',
      size: 0.085,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    const seeds = Array.from({ length: SPARK_COUNT }, (_, i) => ({
      tSlot: (i + 0.5) / SPARK_COUNT,
      angle: i * 2.399963, // golden-angle spiral distribution around blade
      radius: 0.045 + (i % 5) * 0.026,
      spinRate: 4.5 + (i % 4) * 1.8,
    }));

    return {
      coreGeom: core.geom,
      corePosAttr: core.posAttr,
      coreMat: cMat,
      auraGeom: aura.geom,
      auraPosAttr: aura.posAttr,
      auraMat: aMat,
      auraTex: tex,
      auraSpriteMat: sMat,
      sparkGeom: sGeom,
      sparkPosAttr: sAttr,
      sparkMat: pMat,
      sparkSeeds: seeds,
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
      sparkGeom.dispose();
      sparkMat.dispose();
    };
  }, [coreGeom, coreMat, auraGeom, auraMat, auraTex, auraSpriteMat, sparkGeom, sparkMat]);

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
      if (sampleAccumRef.current >= 0.014) {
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
      fadeOutRef.current = Math.max(0, fadeOutRef.current - dt * 4.4);
    }

    const showRibbon = fadeOutRef.current > 0.01 && pointCountRef.current >= 2;
    const showGreenAura = showRibbon && fx.isGreen;

    if (coreRibbonRef.current) coreRibbonRef.current.visible = showRibbon;
    if (auraRibbonRef.current) auraRibbonRef.current.visible = showGreenAura;
    if (auraSpriteRef.current) auraSpriteRef.current.visible = showGreenAura;
    if (sparksRef.current) sparksRef.current.visible = showGreenAura;

    if (!showRibbon) return;

    const pts = pointsRef.current;
    const coreArr = corePosAttr.array as Float32Array;
    const auraArr = auraPosAttr.array as Float32Array;
    const isPerfect100 = fx.quality >= 99;

    if (fx.isGreen) {
      // Solid white-hot emerald lightsaber core + deeply saturated opaque-rich green sheath
      coreMat.color.set(isPerfect100 ? '#f0fdf4' : '#dcfce7');
      coreMat.blending = THREE.NormalBlending;
      coreMat.opacity = 0.98 * fadeOutRef.current;

      auraMat.color.set(isPerfect100 ? '#22c55e' : '#16a34a');
      auraMat.blending = THREE.NormalBlending;
      auraMat.opacity = (isPerfect100 ? 0.94 : 0.88) * fadeOutRef.current;
    } else {
      coreMat.color.set('#fed7aa');
      coreMat.blending = THREE.NormalBlending;
      coreMat.opacity = 0.2 * fadeOutRef.current;
    }

    // Slim lightsaber geometry: razor-tight bright core wrapped in a crisp saturated green sheath!
    const coreHalfW = fx.isGreen ? (isPerfect100 ? 0.032 : 0.026) : 0.032;
    const auraHalfW = isPerfect100 ? 0.084 : 0.068;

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

      // Crisp saber blade taper: stays razor-uniform near the ball, tapers cleanly to a fine point
      const t = i / (RIBBON_POINTS - 1);
      const headPinch = i === 0 ? 0.65 : 1;
      const taper = Math.pow(1 - t, fx.isGreen ? 0.72 : 1.25) * headPinch;
      const cw = coreHalfW * taper;
      const base = i * 6;

      coreArr[base] = cur.x + _side.x * cw;
      coreArr[base + 1] = cur.y + _side.y * cw;
      coreArr[base + 2] = cur.z + _side.z * cw;
      coreArr[base + 3] = cur.x - _side.x * cw;
      coreArr[base + 4] = cur.y - _side.y * cw;
      coreArr[base + 5] = cur.z - _side.z * cw;

      if (fx.isGreen) {
        const aw = auraHalfW * Math.pow(1 - t, 0.78) * (i === 0 ? 0.78 : 1);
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

      // Companion emerald plasma wake glow trailing immediately behind the basketball
      const sprite = auraSpriteRef.current;
      if (sprite) {
        const wakePt = pts[Math.min(1, pointCountRef.current - 1)];
        sprite.position.set(wakePt.x, wakePt.y, wakePt.z);
        const haloSize = isPerfect100 ? 0.56 : 0.44;
        sprite.scale.set(haloSize, haloSize, 1);
        auraSpriteMat.opacity = (isPerfect100 ? 0.92 : 0.8) * fadeOutRef.current;
      }

      // Companion emerald energy sparks orbiting & trailing off the green lightsaber blade!
      const sArr = sparkPosAttr.array as Float32Array;
      const maxIdx = Math.max(1, pointCountRef.current - 1);
      for (let i = 0; i < SPARK_COUNT; i++) {
        const seed = sparkSeeds[i];
        const ptIdx = Math.min(maxIdx, Math.floor(seed.tSlot * maxIdx));
        const anchor = pts[ptIdx];
        const ang = seed.angle + elapsedSec * seed.spinRate;
        const spread = seed.radius * (0.55 + seed.tSlot * 1.45);
        sArr[i * 3] = anchor.x + Math.cos(ang) * spread;
        sArr[i * 3 + 1] = anchor.y + Math.sin(ang) * spread * 0.85;
        sArr[i * 3 + 2] = anchor.z + Math.sin(ang * 0.7) * spread * 0.5;
      }
      sparkPosAttr.needsUpdate = true;
      sparkGeom.computeBoundingSphere();
      sparkMat.opacity = (isPerfect100 ? 0.98 : 0.86) * fadeOutRef.current;
      sparkMat.size = isPerfect100 ? 0.1 : 0.08;
    }
  });

  return (
    <group>
      {/* Rich saturated solid-color emerald lightsaber sheath (rendered behind core) */}
      <mesh
        ref={auraRibbonRef}
        geometry={auraGeom}
        material={auraMat}
        renderOrder={1}
        frustumCulled={false}
        visible={false}
      />

      {/* Razor-slim bright solid white-emerald lightsaber inner blade */}
      <mesh
        ref={coreRibbonRef}
        geometry={coreGeom}
        material={coreMat}
        renderOrder={2}
        frustumCulled={false}
        visible={false}
      />

      {/* Companion soft emerald plasma halo immediately behind the ball */}
      <sprite ref={auraSpriteRef} material={auraSpriteMat} renderOrder={1} visible={false} />

      {/* Companion sparkling emerald energy embers trailing along the saber wake */}
      <points
        ref={sparksRef}
        geometry={sparkGeom}
        material={sparkMat}
        renderOrder={3}
        frustumCulled={false}
        visible={false}
      />
    </group>
  );
});
