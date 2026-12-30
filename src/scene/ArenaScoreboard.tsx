import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';

interface ArenaScoreboardProps {
  score: number;
  bestScore: number;
  timeSeconds: number;
  streak: number;
}

/**
 * Real diegetic 3D LED Arena Jumbotron & backboard shot-clock display.
 * Updates its crisp LED CanvasTexture only when displayed integers change (zero 60fps overhead).
 */
export const ArenaScoreboard = memo(function ArenaScoreboard({
  score,
  bestScore,
  timeSeconds,
  streak,
}: ArenaScoreboardProps) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    return { canvas: c, texture: t };
  }, []);

  const { clockCanvas, clockTexture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 80;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    return { clockCanvas: c, clockTexture: t };
  }, []);

  useEffect(() => {
    // 1. Render main LED Jumbotron display (non-mipmapped 512x160 = zero GPU stall on score updates)
    const ctx = canvas.getContext('2d')!;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, w, h);

    // Subtle LED scanline dot matrix
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    for (let y = 0; y < h; y += 5) {
      ctx.fillRect(0, y, w, 1);
    }

    // Top orange broadcast accent bar
    ctx.fillStyle = '#f97316';
    ctx.fillRect(0, 0, w, 7);

    // Header label
    ctx.fillStyle = '#94a3b8';
    ctx.font = '800 14px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('HOOPVISION ARENA • LIVE', w * 0.5, 30);

    // Divider lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.33, 44);
    ctx.lineTo(w * 0.33, h - 16);
    ctx.moveTo(w * 0.67, 44);
    ctx.lineTo(w * 0.67, h - 16);
    ctx.stroke();

    // Left: SCORE
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('SCORE', w * 0.165, 64);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 58px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(String(score).padStart(2, '0'), w * 0.165, 128);

    // Center: CLOCK
    const urgent = timeSeconds <= 10;
    ctx.fillStyle = urgent ? '#f87171' : '#fb923c';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('GAME CLOCK', w * 0.5, 64);
    ctx.fillStyle = urgent ? '#ef4444' : '#ff7b29';
    ctx.font = '900 60px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`:${String(timeSeconds).padStart(2, '0')}`, w * 0.5, 130);

    // Right: BEST / STREAK
    ctx.fillStyle = streak >= 2 ? '#34d399' : '#fbbf24';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText(streak >= 2 ? 'STREAK' : 'BEST', w * 0.835, 64);
    ctx.fillStyle = streak >= 2 ? '#4ade80' : '#fcd34d';
    ctx.font = '900 58px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(
      streak >= 2 ? `${streak}x` : String(bestScore).padStart(2, '0'),
      w * 0.835,
      128,
    );

    texture.needsUpdate = true;
  }, [score, bestScore, timeSeconds, streak, canvas, texture]);

  useEffect(() => {
    // 2. Render compact red LED shot-clock box only when the second ticks (not on score changes)
    const urgent = timeSeconds <= 10;
    const cCtx = clockCanvas.getContext('2d')!;
    cCtx.fillStyle = '#09090b';
    cCtx.fillRect(0, 0, 160, 80);
    cCtx.strokeStyle = urgent ? '#ef4444' : '#f97316';
    cCtx.lineWidth = 4;
    cCtx.strokeRect(3, 3, 154, 74);

    cCtx.fillStyle = urgent ? '#ff3b30' : '#ff6b1a';
    cCtx.font = '900 52px ui-monospace, SFMono-Regular, Menlo, monospace';
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    cCtx.fillText(String(timeSeconds).padStart(2, '0'), 80, 42);

    clockTexture.needsUpdate = true;
  }, [timeSeconds, clockCanvas, clockTexture]);

  useEffect(() => {
    return () => {
      texture.dispose();
      clockTexture.dispose();
    };
  }, [texture, clockTexture]);

  return (
    <group>
      {/* Back-wall Monumental LED Arena Jumbotron positioned well clear above the backboard & shot clock */}
      <group position={[0, 11.8, -11.4]}>
        <mesh castShadow>
          <boxGeometry args={[8.4, 2.45, 0.34]} />
          <meshStandardMaterial color="#0f172a" metalness={0.78} roughness={0.26} />
        </mesh>
        <mesh position={[0, 0, 0.19]}>
          <planeGeometry args={[8.0, 2.18]} />
          <meshStandardMaterial
            map={texture}
            emissiveMap={texture}
            emissive="#ffffff"
            emissiveIntensity={1.15}
            roughness={0.18}
          />
        </mesh>
      </group>

      {/* Pro Stanchion-Mounted LED Clock Box above the Backboard */}
      <group position={[0, 4.32, -0.58]}>
        <mesh castShadow>
          <boxGeometry args={[0.78, 0.42, 0.2]} />
          <meshStandardMaterial color="#111827" metalness={0.7} roughness={0.3} />
        </mesh>
        {/* Support post from backboard frame to clock box */}
        <mesh position={[0, -0.25, -0.02]}>
          <boxGeometry args={[0.14, 0.24, 0.12]} />
          <meshStandardMaterial color="#1e293b" metalness={0.65} roughness={0.35} />
        </mesh>
        <mesh position={[0, 0, 0.105]}>
          <planeGeometry args={[0.7, 0.34]} />
          <meshStandardMaterial
            map={clockTexture}
            emissiveMap={clockTexture}
            emissive="#ffffff"
            emissiveIntensity={1.2}
            roughness={0.18}
          />
        </mesh>
      </group>
    </group>
  );
});
