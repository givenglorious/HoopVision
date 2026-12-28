import { useCallback, useEffect, useRef, useState } from 'react';

export interface GyroOrientation {
  yaw: number; // Radians left/right head turn (hardware + free-look)
  pitch: number; // Radians up/down head tilt
  roll: number; // Radians subtle horizon roll
  hasHardwareGyro: boolean;
  isDraggingLook: boolean;
}

interface BaselineAngles {
  alpha: number;
  beta: number;
  gamma: number;
}

function wrapDeltaDeg(curr: number, base: number): number {
  let d = curr - base;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * First-person arena Gyro & interactive Free-Look controller:
 * - On gyro-equipped devices (mobile/tablet/IMU laptops): tracks physical device orientation
 *   up to ±65 deg yaw and -28..+48 deg pitch so you can look all around the full stadium.
 * - On desktop/laptop: supports smooth pointer-horizon parallax + click-and-drag 360° court
 *   free-look (drag canvas to inspect bleachers, center court, banners, opposite hoop;
 *   double-click or raise both hands to smoothly recenter on the basket).
 */
export function useFirstPersonGyro(enabled: boolean) {
  const gyroRef = useRef<GyroOrientation>({
    yaw: 0,
    pitch: 0,
    roll: 0,
    hasHardwareGyro: false,
    isDraggingLook: false,
  });

  const baselineRef = useRef<BaselineAngles | null>(null);
  const targetDragYawRef = useRef(0);
  const targetDragPitchRef = useRef(0);
  const pointerParallaxYawRef = useRef(0);
  const pointerParallaxPitchRef = useRef(0);
  const dragStartRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  const [hasHardwareGyro, setHasHardwareGyro] = useState(false);

  const recenter = useCallback(() => {
    baselineRef.current = null;
    targetDragYawRef.current = 0;
    targetDragPitchRef.current = 0;
    pointerParallaxYawRef.current = 0;
    pointerParallaxPitchRef.current = 0;
    gyroRef.current.yaw = 0;
    gyroRef.current.pitch = 0;
    gyroRef.current.roll = 0;
  }, []);

  const requestPermissionIfNeeded = useCallback(async (): Promise<boolean> => {
    try {
      const DeviceOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (DeviceOrient && typeof DeviceOrient.requestPermission === 'function') {
        const res = await DeviceOrient.requestPermission();
        return res === 'granted';
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      targetDragYawRef.current = 0;
      targetDragPitchRef.current = 0;
      gyroRef.current.yaw = 0;
      gyroRef.current.pitch = 0;
      gyroRef.current.roll = 0;
      gyroRef.current.isDraggingLook = false;
      return;
    }

    const degToRad = Math.PI / 180;

    // 1. Hardware Gyroscope (`deviceorientation`)
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
      if (!baselineRef.current) {
        baselineRef.current = { alpha: ev.alpha, beta: ev.beta, gamma: ev.gamma };
      }

      if (!gyroRef.current.hasHardwareGyro) {
        gyroRef.current.hasHardwareGyro = true;
        setHasHardwareGyro(true);
      }

      const b = baselineRef.current;
      const dAlpha = wrapDeltaDeg(ev.alpha, b.alpha);
      const dBeta = clamp(ev.beta - b.beta, -45, 55);
      const dGamma = clamp(ev.gamma - b.gamma, -35, 35);

      const targetYaw = clamp(dAlpha * 0.9, -68, 68) * degToRad;
      const targetPitch = clamp(dBeta * 0.72, -30, 48) * degToRad;
      const targetRoll = clamp(-dGamma * 0.25, -5, 5) * degToRad;

      gyroRef.current.yaw += (targetYaw - gyroRef.current.yaw) * 0.22;
      gyroRef.current.pitch += (targetPitch - gyroRef.current.pitch) * 0.22;
      gyroRef.current.roll += (targetRoll - gyroRef.current.roll) * 0.22;
    };

    // 2. Desktop / Laptop Playable Free-Look Gyro (pointer parallax + click-drag 360° look)
    const isInteractiveUiTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(target.closest('button, input, a, [role="dialog"]'));
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || isInteractiveUiTarget(ev.target)) return;
      dragStartRef.current = {
        x: ev.clientX,
        y: ev.clientY,
        yaw: targetDragYawRef.current,
        pitch: targetDragPitchRef.current,
      };
      gyroRef.current.isDraggingLook = true;
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (gyroRef.current.hasHardwareGyro) return;

      if (dragStartRef.current) {
        const dx = ev.clientX - dragStartRef.current.x;
        const dy = ev.clientY - dragStartRef.current.y;
        // Drag freely around the entire stadium (-165..+165 deg yaw, -32..+52 deg pitch)
        targetDragYawRef.current = clamp(
          dragStartRef.current.yaw - dx * 0.0045,
          -165 * degToRad,
          165 * degToRad,
        );
        targetDragPitchRef.current = clamp(
          dragStartRef.current.pitch - dy * 0.0035,
          -32 * degToRad,
          52 * degToRad,
        );
      } else {
        // Subtle ambient parallax as pointer glides across screen
        const nx = (ev.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const ny = (ev.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        pointerParallaxYawRef.current = -nx * 10 * degToRad;
        pointerParallaxPitchRef.current = -ny * 6.5 * degToRad;
      }

      gyroRef.current.yaw = targetDragYawRef.current + pointerParallaxYawRef.current;
      gyroRef.current.pitch = clamp(
        targetDragPitchRef.current + pointerParallaxPitchRef.current,
        -34 * degToRad,
        54 * degToRad,
      );
      gyroRef.current.roll = clamp(-pointerParallaxYawRef.current * 0.14, -0.05, 0.05);
    };

    const onPointerUp = () => {
      dragStartRef.current = null;
      gyroRef.current.isDraggingLook = false;
    };

    const onDoubleClick = (ev: MouseEvent) => {
      if (isInteractiveUiTarget(ev.target)) return;
      targetDragYawRef.current = 0;
      targetDragPitchRef.current = 0;
      gyroRef.current.yaw = 0;
      gyroRef.current.pitch = 0;
    };

    window.addEventListener('deviceorientation', onOrientation, true);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('dblclick', onDoubleClick);

    return () => {
      window.removeEventListener('deviceorientation', onOrientation, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('dblclick', onDoubleClick);
    };
  }, [enabled]);

  return {
    gyroRef,
    hasHardwareGyro,
    recenter,
    requestPermissionIfNeeded,
  };
}
