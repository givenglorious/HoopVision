import { useEffect, useRef } from 'react';
import {
  HAND_CONNECTIONS,
  type CalibrationProfile,
  type GestureState,
  type HandTrackingFrame,
  type TrackedHand,
} from '../cv/types';

interface HandTrackerPreviewProps {
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  pauseRedrawRef?: React.MutableRefObject<boolean>;
  calibration: CalibrationProfile;
  gestureState?: GestureState;
  upwardVelocity?: number;
  width?: number;
  height?: number;
  className?: string;
  showCalibrationZone?: boolean;
}

function drawHandSkeleton(
  ctx: CanvasRenderingContext2D,
  hand: TrackedHand,
  w: number,
  h: number,
  color: string,
) {
  ctx.save();
  ctx.lineWidth = 2.0;
  ctx.strokeStyle = color;

  for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
    const a = hand.landmarks[startIdx];
    const b = hand.landmarks[endIdx];
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(a.x * w, a.y * h);
    ctx.lineTo(b.x * w, b.y * h);
    ctx.stroke();
  }

  for (let i = 0; i < hand.landmarks.length; i++) {
    const lm = hand.landmarks[i];
    const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
    ctx.beginPath();
    ctx.arc(lm.x * w, lm.y * h, isTip ? 3.5 : 2.1, 0, Math.PI * 2);
    ctx.fillStyle = isTip ? '#ffffff' : color;
    ctx.fill();
  }

  // Draw palm centroid ring
  const cx = hand.palmCenter.x * w;
  const cy = hand.palmCenter.y * h;
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Hand label
  ctx.font = 'bold 10px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(hand.side === 'Left' ? 'L' : 'R', cx, cy + 3.5);
  ctx.restore();
}

/**
 * Privacy-first real-time webcam tracking preview.
 * Visualizes ONLY MediaPipe hand skeletons, palm centers, aim reticle, and calibration zone
 * on a stylized court radar grid — never displaying the player's face or body.
 */
export function HandTrackerPreview({
  latestFrameRef,
  pauseRedrawRef,
  calibration,
  gestureState,
  upwardVelocity = 0,
  width = 240,
  height = 160,
  className = '',
  showCalibrationZone = true,
}: HandTrackerPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const calRef = useRef(calibration);
  const stateRef = useRef(gestureState);
  const velRef = useRef(upwardVelocity);

  calRef.current = calibration;
  stateRef.current = gestureState;
  velRef.current = upwardVelocity;

  useEffect(() => {
    let rafId = 0;
    let lastDrawnFrameTs = -1;
    let lastDrawnHandCount = -1;
    let lastIdleDrawMs = 0;
    let resumeStaggerUntilMs = 0;
    let bgCache: HTMLCanvasElement | null = null;
    let bgCacheKey = '';

    const ensureBgCache = (w: number, h: number, cal: CalibrationProfile) => {
      const key = `${w}:${h}:${cal.centerX.toFixed(3)}:${cal.centerY.toFixed(3)}:${cal.isCalibrated}:${showCalibrationZone}`;
      if (bgCache && bgCacheKey === key) return bgCache;
      bgCacheKey = key;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const bctx = off.getContext('2d')!;
      bctx.fillStyle = '#090f1d';
      bctx.fillRect(0, 0, w, h);
      bctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      bctx.lineWidth = 1;
      for (let x = 24; x < w; x += 24) {
        bctx.beginPath();
        bctx.moveTo(x, 0);
        bctx.lineTo(x, h);
        bctx.stroke();
      }
      for (let y = 24; y < h; y += 24) {
        bctx.beginPath();
        bctx.moveTo(0, y);
        bctx.lineTo(w, y);
        bctx.stroke();
      }
      if (showCalibrationZone) {
        const boxW = w * 0.52;
        const boxH = h * 0.44;
        const bx = cal.centerX * w - boxW * 0.5;
        const by = cal.centerY * h - boxH * 0.5;
        bctx.save();
        bctx.setLineDash([5, 4]);
        bctx.strokeStyle = cal.isCalibrated
          ? 'rgba(34, 197, 94, 0.55)'
          : 'rgba(255, 107, 26, 0.55)';
        bctx.lineWidth = 1.4;
        bctx.strokeRect(bx, by, boxW, boxH);
        bctx.restore();
      }
      const cx = cal.centerX * w;
      const cy = cal.centerY * h;
      bctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.moveTo(cx - 6, cy);
      bctx.lineTo(cx + 6, cy);
      bctx.moveTo(cx, cy - 6);
      bctx.lineTo(cx, cy + 6);
      bctx.stroke();
      bgCache = off;
      return off;
    };

    const render = (nowMs: number) => {
      if (pauseRedrawRef?.current) {
        resumeStaggerUntilMs = nowMs + 120;
        rafId = requestAnimationFrame(render);
        return;
      }
      if (nowMs < resumeStaggerUntilMs) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const canvas = canvasRef.current;
      const frame = latestFrameRef.current;
      const handCount = frame?.handCount ?? 0;
      const frameTs = frame ? frame.timestampMs : -2;
      const countChanged = handCount !== lastDrawnHandCount;
      // Smooth ~15Hz radar redraw when hands visible (cached offscreen grid keeps this <0.2ms); 0 redraws when idle
      const shouldDraw =
        countChanged ||
        (handCount > 0 && frameTs !== lastDrawnFrameTs && nowMs - lastIdleDrawMs >= 65);

      if (canvas && shouldDraw) {
        lastDrawnFrameTs = frameTs;
        lastDrawnHandCount = handCount;
        lastIdleDrawMs = nowMs;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const cal = calRef.current;

          ctx.drawImage(ensureBgCache(w, h, cal), 0, 0);

          if (frame) {
            if (frame.left) {
              drawHandSkeleton(ctx, frame.left, w, h, '#38bdf8');
            }
            if (frame.right) {
              drawHandSkeleton(ctx, frame.right, w, h, '#fb923c');
            }

            // Connect both palms + draw virtual ball midpoint & upward velocity arrow
            if (frame.left && frame.right) {
              const lx = frame.left.palmCenter.x * w;
              const ly = frame.left.palmCenter.y * h;
              const rx = frame.right.palmCenter.x * w;
              const ry = frame.right.palmCenter.y * h;
              const mx = (lx + rx) * 0.5;
              const my = (ly + ry) * 0.5;

              ctx.strokeStyle = 'rgba(255, 107, 26, 0.55)';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(lx, ly);
              ctx.lineTo(rx, ry);
              ctx.stroke();

              // Virtual basketball marker between palms
              ctx.beginPath();
              ctx.arc(mx, my, 9, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(255, 107, 26, 0.85)';
              ctx.fill();
              ctx.strokeStyle = '#fff7ed';
              ctx.lineWidth = 1.2;
              ctx.stroke();

              // Upward velocity vector indicator
              const upVel = Math.max(0, velRef.current);
              if (upVel > 0.15) {
                const arrowLen = Math.min(46, upVel * 24);
                ctx.strokeStyle = '#4ade80';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.moveTo(mx, my - 10);
                ctx.lineTo(mx, my - 10 - arrowLen);
                ctx.stroke();
              }
            }
          } else {
            ctx.font = '11px Inter, system-ui, sans-serif';
            ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
            ctx.textAlign = 'center';
            ctx.fillText('Raise both hands into view', w / 2, h / 2 + 4);
          }

          // Top status strip
          ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.fillRect(0, 0, w, 20);
          ctx.font = '600 9.5px Inter, system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(w < 260 ? 'HAND RADAR' : 'HAND RADAR (PRIVACY SAFE)', 7, 13);

          ctx.textAlign = 'right';
          const fps = frame?.fps ?? 0;
          ctx.fillStyle = frame && frame.handCount === 2 ? '#4ade80' : '#fbbf24';
          ctx.fillText(`${frame?.handCount ?? 0}/2 • ${fps} FPS`, w - 7, 13);
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [latestFrameRef, pauseRedrawRef, showCalibrationZone]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={`rounded-xl border border-white/15 shadow-xl ${className}`}
      aria-label="Real-time MediaPipe hand tracking skeleton preview"
    />
  );
}
