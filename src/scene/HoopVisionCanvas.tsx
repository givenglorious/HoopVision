import { memo, useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { BodyGyroPose } from '../cv/BodyTracker';
import type { CalibrationManager } from '../cv/CalibrationManager';
import { GestureRecognizer } from '../cv/GestureRecognizer';
import type { GestureOutput, HandTrackingFrame } from '../cv/types';
import type { GamePhase } from '../game/GameState';
import type { PlayerSettings } from '../game/PlayerSettings';
import { BasketballPhysics } from '../physics/BasketballPhysics';
import { COURT } from '../physics/constants';
import { HoopScoring, type ShotOutcome } from '../physics/HoopScoring';
import { AimGuide } from './AimGuide';
import { ArenaScoreboard } from './ArenaScoreboard';
import { BasketballHoop } from './BasketballHoop';
import { BasketballMesh } from './BasketballMesh';
import { CourtScene } from './CourtScene';
import { GreenShotEffect, type GreenEffectState } from './GreenShotEffect';
import type { GyroOrientation } from './useFirstPersonGyro';
import { VirtualHands } from './VirtualHands';

export interface HudTelemetry {
  gestureState: GestureOutput['state'];
  livePower: number;
  lastShotPower: number;
  upwardVelocity: number;
  aimX: number;
  aimY: number;
  onTarget: boolean;
}

interface HoopVisionCanvasProps {
  gamePhase: GamePhase;
  roundNonce: number;
  score: number;
  bestScore: number;
  timeSeconds: number;
  streak: number;
  settings: PlayerSettings;
  gyroRef: React.MutableRefObject<GyroOrientation>;
  bodyPoseRef: React.MutableRefObject<BodyGyroPose>;
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  ballInFlightOutRef?: React.MutableRefObject<boolean>;
  calibrationManager: CalibrationManager;
  soundEngine: SoundEngine;
  onShotLaunched: (
    powerNormalized: number,
    releaseQuality: number,
    isGreenRelease: boolean,
  ) => void;
  onShotOutcome: (
    outcome: ShotOutcome,
    powerNormalized: number,
    releaseQuality: number,
    isGreenRelease: boolean,
  ) => void;
  onTelemetry: (telemetry: HudTelemetry) => void;
  onTickRound: (dtSeconds: number, ballInFlight: boolean) => void;
}

function createDefaultGestureOutput(shootingSide: PlayerSettings['shootingHand']): GestureOutput {
  return {
    state: 'WAITING_FOR_HANDS',
    aimOffset: { x: 0, y: 0 },
    targetX: 0,
    depthOffset: 0,
    livePower: 0,
    lastShotPower: 0,
    upwardVelocity: 0,
    forwardPushVelocity: 0,
    shootingSide,
    cooldownProgress: 0,
    resetProgress: 0,
    triggeredShot: null,
    handsCenter3D: { ...COURT.HOLD_BASE_POS },
    handSpanWorld: COURT.BALL_RADIUS * 2.2,
  };
}

interface CameraRigProps {
  gyroEnabled: boolean;
  gyroRef: React.MutableRefObject<GyroOrientation>;
  bodyPoseRef: React.MutableRefObject<BodyGyroPose>;
  gestureOutputRef: React.MutableRefObject<GestureOutput>;
  ballFlightRef: React.MutableRefObject<{ inFlight: boolean; x: number; y: number }>;
  dribbleGyroReadyRef: React.MutableRefObject<boolean>;
  releaseKickRef: React.MutableRefObject<number>;
  gamePhase: GamePhase;
}

/**
 * First-person camera driven by REAL SHOULDER & BODY POSE (decoupled from hands!)
 * plus hardware mobile gyro & optional 360° drag free-look:
 * - Lean shoulders left/right -> camera leans smoothly across the court
 * - Bend knees / jump up -> camera dips and rises physically with your body
 * - Turn shoulders/torso -> camera naturally turns left/right around the arena
 * - Tilt shoulders -> subtle natural horizon roll
 * - Moving your hands to aim or dribble NEVER shakes or drags the camera!
 */
const _camTargetPos = new THREE.Vector3();
const _camLookVec = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _camEuler = new THREE.Euler(0, 0, 0, 'YXZ');

function FirstPersonCameraRig({
  gyroEnabled,
  gyroRef,
  bodyPoseRef,
  gestureOutputRef,
  ballFlightRef,
  dribbleGyroReadyRef,
  releaseKickRef,
  gamePhase,
}: CameraRigProps) {
  const { camera } = useThree();
  const smoothedLook = useRef(
    new THREE.Vector3(COURT.CAMERA_LOOK_AT.x, COURT.CAMERA_LOOK_AT.y, COURT.CAMERA_LOOK_AT.z),
  );
  const smoothedPos = useRef(
    new THREE.Vector3(COURT.CAMERA_POS.x, COURT.CAMERA_POS.y, COURT.CAMERA_POS.z),
  );
  const smoothedYaw = useRef(0);
  const smoothedPitch = useRef(0);
  const smoothedRoll = useRef(0);
  const gyroBlendRef = useRef(1);
  const focusBlendRef = useRef(0);
  const baseLookDir = useRef(
    new THREE.Vector3(
      COURT.CAMERA_LOOK_AT.x - COURT.CAMERA_POS.x,
      COURT.CAMERA_LOOK_AT.y - COURT.CAMERA_POS.y,
      COURT.CAMERA_LOOK_AT.z - COURT.CAMERA_POS.z,
    ).normalize(),
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    const g = gyroRef.current;
    const body = bodyPoseRef.current;
    const gesture = gestureOutputRef.current;
    const ball = ballFlightRef.current;

    // Head gyro activates gently after brief idle pause (or in menu); raising hands immediately
    // restores shooting control while camera glides smoothly back onto the hoop (never blocks play!).
    const isShootingFocus =
      gamePhase === 'playing' &&
      (gesture.state === 'HOLDING' || gesture.state === 'AIMING');
    const allowHeadGyro =
      gyroEnabled &&
      (gamePhase === 'menu' ||
        (gesture.state === 'WAITING_FOR_HANDS' && dribbleGyroReadyRef.current)) &&
      !ball.inFlight;

    const gyroRate = allowHeadGyro ? 1.8 : 4.2;
    gyroBlendRef.current +=
      ((allowHeadGyro ? 1 : 0) - gyroBlendRef.current) * (1 - Math.exp(-dt * gyroRate));
    const gb = gyroBlendRef.current;

    const focusRate = isShootingFocus ? 3.2 : 2.1;
    focusBlendRef.current +=
      ((isShootingFocus ? 1 : 0) - focusBlendRef.current) * (1 - Math.exp(-dt * focusRate));
    const fb = focusBlendRef.current;

    const lerp = 1 - Math.exp(-dt * (allowHeadGyro ? 6.5 : 9.0));

    // Smooth cinema focus push-in (+0.16m forward & FOV 64 -> 56.5 deg) driven by focusBlendRef
    const focusZPush = -0.16 * fb;
    const focusPitchLift = 0.025 * fb;

    const bodyOffsetX = body.leanX * 0.42 * gb;
    const bodyOffsetY = body.heightY * 0.24 * gb;
    const bodyOffsetZ = -body.leanZ * 0.24 * gb;

    // Subtle athletic release lift spring + eye-follow tilt up toward the ball's rainbow arc
    if (releaseKickRef.current > 0.0005) {
      releaseKickRef.current *= Math.exp(-dt * 6.5);
    } else {
      releaseKickRef.current = 0;
    }
    const releaseLiftY = releaseKickRef.current * 0.032;
    const releasePitchKick = releaseKickRef.current * 0.022;

    const ballFollowPitch =
      ball.inFlight
        ? THREE.MathUtils.clamp((ball.y - 2.15) * 0.06, 0, 0.16)
        : 0;

    const targetYaw = (body.turnYawRad + g.yaw) * gb;
    const targetPitch =
      (body.lookPitchRad + g.pitch) * gb + focusPitchLift + ballFollowPitch + releasePitchKick;
    const targetRoll = (body.tiltRollRad + g.roll) * gb;

    smoothedYaw.current += (targetYaw - smoothedYaw.current) * lerp;
    smoothedPitch.current += (targetPitch - smoothedPitch.current) * lerp;
    smoothedRoll.current += (targetRoll - smoothedRoll.current) * lerp;

    _camTargetPos.set(
      COURT.CAMERA_POS.x + bodyOffsetX,
      COURT.CAMERA_POS.y + bodyOffsetY + releaseLiftY,
      COURT.CAMERA_POS.z + bodyOffsetZ + focusZPush,
    );
    smoothedPos.current.lerp(_camTargetPos, lerp);

    _camLookVec.copy(baseLookDir.current);
    _camEuler.set(smoothedPitch.current, smoothedYaw.current, 0, 'YXZ');
    _camLookVec.applyEuler(_camEuler);

    _camLookTarget.copy(smoothedPos.current).addScaledVector(_camLookVec, 6.0);
    smoothedLook.current.lerp(_camLookTarget, Math.min(1, lerp * 1.4));

    // Smooth shooter's focus FOV zoom (64 deg wide court <-> 56.5 deg crisp focus, zero darkening!)
    const persp = camera as THREE.PerspectiveCamera;
    const targetFov = 64 - 7.5 * fb;
    if (Math.abs(persp.fov - targetFov) > 0.02) {
      persp.fov = targetFov;
      persp.updateProjectionMatrix();
    }

    camera.position.copy(smoothedPos.current);
    camera.lookAt(smoothedLook.current);
    camera.rotation.z += smoothedRoll.current;
  });

  return null;
}

function SimulationScene({
  gamePhase,
  roundNonce,
  score,
  bestScore,
  timeSeconds,
  streak,
  settings,
  gyroRef,
  bodyPoseRef,
  latestFrameRef,
  ballInFlightOutRef,
  calibrationManager,
  soundEngine,
  onShotLaunched,
  onShotOutcome,
  onTelemetry,
  onTickRound,
}: HoopVisionCanvasProps) {
  const ballMeshRef = useRef<THREE.Mesh | null>(null);
  const ballShadowRef = useRef<THREE.Mesh | null>(null);
  const netSwayRef = useRef({ intensity: 0, dirX: 0, dirZ: 0, splashAge: 10 });
  const rimShakeRef = useRef(0);
  const ballFlightRef = useRef<{ inFlight: boolean; x: number; y: number }>({
    inFlight: false,
    x: 0,
    y: COURT.HOLD_BASE_POS.y,
  });
  const dribbleGyroReadyRef = useRef(false);
  const idleStartMsRef = useRef<number | null>(null);
  const prevGestureStateRef = useRef<GestureOutput['state']>('WAITING_FOR_HANDS');
  const lastGripSfxMsRef = useRef(0);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const physicsRef = useRef<BasketballPhysics>(new BasketballPhysics());
  const scoringRef = useRef<HoopScoring>(new HoopScoring());
  const gestureRef = useRef<GestureRecognizer>(new GestureRecognizer());
  const gestureOutputRef = useRef<GestureOutput>(
    createDefaultGestureOutput(settings.shootingHand),
  );

  const lastHudSyncMs = useRef(0);
  const lastSentTelemetryRef = useRef<HudTelemetry | null>(null);
  const timerAccumRef = useRef(0);
  const lastSoundTimes = useRef<Record<string, number>>({});
  const waitingForBallResolutionRef = useRef(false);
  const resolvedAtMsRef = useRef(0);
  const activeShotPowerRef = useRef(0.5);
  const activeShotQualityRef = useRef(0);
  const activeShotGreenRef = useRef(false);
  const releaseKickRef = useRef(0);
  const catchReturnRef = useRef<{
    active: boolean;
    progress: number;
    fromX: number;
    fromY: number;
    fromZ: number;
  }>({
    active: false,
    progress: 1,
    fromX: 0,
    fromY: COURT.HOLD_BASE_POS.y,
    fromZ: COURT.HOLD_BASE_POS.z,
  });
  const greenEffectRef = useRef<GreenEffectState>({
    active: false,
    isGreen: false,
    shotId: -1,
    quality: 0,
    startTimeMs: 0,
    originX: 0,
    originY: COURT.HOLD_BASE_POS.y,
    originZ: COURT.HOLD_BASE_POS.z,
    ballInFlight: false,
    ballX: 0,
    ballY: COURT.HOLD_BASE_POS.y,
    ballZ: COURT.HOLD_BASE_POS.z,
  });
  const swishPlayedShotIdRef = useRef(-1);
  const wasOnTargetRef = useRef(false);
  const lastAimLockSfxMsRef = useRef(0);
  const lastSneakerAimXRef = useRef(0);
  const lastSneakerSfxMsRef = useRef(0);

  useEffect(() => {
    physicsRef.current.holdAt(COURT.HOLD_BASE_POS);
    scoringRef.current.reset();
    gestureRef.current.resetAll(performance.now());
    gestureOutputRef.current = createDefaultGestureOutput(settingsRef.current.shootingHand);
    waitingForBallResolutionRef.current = false;
    resolvedAtMsRef.current = 0;
    timerAccumRef.current = 0;
    greenEffectRef.current.active = false;
    catchReturnRef.current.active = false;
    idleStartMsRef.current = null;
    dribbleGyroReadyRef.current = false;
    prevGestureStateRef.current = 'WAITING_FOR_HANDS';
    releaseKickRef.current = 0;
    if (ballInFlightOutRef) ballInFlightOutRef.current = false;
  }, [roundNonce, ballInFlightOutRef]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const nowMs = performance.now();
    const physics = physicsRef.current;
    const scoring = scoringRef.current;
    const recognizer = gestureRef.current;
    const curSettings = settingsRef.current;

    const body = physics.getState();

    if (gamePhase === 'playing') {
      timerAccumRef.current += dt;
      const tickStep = timeSeconds <= 5 ? 0.25 : 1.0;
      if (timerAccumRef.current >= tickStep) {
        onTickRound(timerAccumRef.current, body.isInFlight);
        timerAccumRef.current = 0;
      }
    } else {
      timerAccumRef.current = 0;
    }

    // Never lock out shooting during gentle visual transitions; lock new releases only after 0:00 buzzer!
    const canShootNow = gamePhase === 'playing' && timeSeconds > 0 && !body.isInFlight;

    const gOut = recognizer.update(
      latestFrameRef.current,
      calibrationManager,
      canShootNow,
      nowMs,
      curSettings,
    );
    gestureOutputRef.current = gOut;

    // Tactile leather palm grip SFX when both hands lock onto the still basketball
    const isGrippingNow = gOut.state === 'HOLDING' || gOut.state === 'AIMING';
    const wasIdle = prevGestureStateRef.current === 'WAITING_FOR_HANDS';
    if (
      gamePhase === 'playing' &&
      isGrippingNow &&
      wasIdle &&
      nowMs - lastGripSfxMsRef.current > 500
    ) {
      lastGripSfxMsRef.current = nowMs;
      soundEngine.playLeatherGrip();
    }
    prevGestureStateRef.current = gOut.state;

    // Occasional realistic sneaker pivot chirp when shifting aim noticeably across the court
    if (
      gamePhase === 'playing' &&
      gOut.state === 'AIMING' &&
      Math.abs(gOut.aimOffset.x - lastSneakerAimXRef.current) > 0.22 &&
      nowMs - lastSneakerSfxMsRef.current > 2800
    ) {
      lastSneakerAimXRef.current = gOut.aimOffset.x;
      lastSneakerSfxMsRef.current = nowMs;
      soundEngine.playSneakerSqueak();
    } else if (!isGrippingNow) {
      lastSneakerAimXRef.current = gOut.aimOffset.x;
    }

    if (gOut.triggeredShot && canShootNow) {
      const shot = gOut.triggeredShot;
      const quality = shot.releaseQuality ?? 0;
      const isGreen = Boolean(shot.isGreenRelease);

      physics.launch(shot);
      waitingForBallResolutionRef.current = true;
      resolvedAtMsRef.current = 0;
      activeShotPowerRef.current = shot.powerNormalized;
      activeShotQualityRef.current = quality;
      activeShotGreenRef.current = isGreen;
      swishPlayedShotIdRef.current = -1;
      catchReturnRef.current.active = false;
      releaseKickRef.current = 0.7 + shot.powerNormalized * 0.5;

      // Every thrown shot gets a smooth tapered slipstream ribbon; Green Releases ignite emerald + burst!
      greenEffectRef.current = {
        active: true,
        isGreen,
        shotId: shot.shotId,
        quality,
        startTimeMs: nowMs,
        originX: shot.releasePosition.x,
        originY: shot.releasePosition.y,
        originZ: shot.releasePosition.z - 0.06,
        ballInFlight: true,
        ballX: shot.releasePosition.x,
        ballY: shot.releasePosition.y,
        ballZ: shot.releasePosition.z,
      };
      if (isGreen) {
        soundEngine.playGreenRelease(quality);
      }

      soundEngine.playRelease(shot.powerNormalized);
      onShotLaunched(shot.powerNormalized, quality, isGreen);
    }

    const currentBody = physics.getState();
    if (currentBody.isInFlight) {
      const events = physics.step(dt);

      for (const ev of events) {
        const isRimRoll = ev.type === 'rim' && ev.impactSpeed < 0.72;
        const soundKey = isRimRoll ? 'rim_roll' : ev.type;
        const prevT = lastSoundTimes.current[soundKey] ?? 0;
        const minGap = isRimRoll ? 52 : ev.type === 'rim' ? 80 : 105;
        if (nowMs - prevT >= minGap) {
          lastSoundTimes.current[soundKey] = nowMs;
          if (isRimRoll) {
            soundEngine.playRimRoll(ev.impactSpeed);
            rimShakeRef.current = Math.min(1, rimShakeRef.current + ev.impactSpeed * 0.14);
          } else if (ev.type === 'rim' || ev.type === 'bracket') {
            soundEngine.playRimClank(ev.impactSpeed);
            rimShakeRef.current = Math.min(1, rimShakeRef.current + ev.impactSpeed * 0.25);
          } else if (ev.type === 'backboard') {
            soundEngine.playBackboardThud(ev.impactSpeed);
          } else if (ev.type === 'floor') {
            soundEngine.playFloorBounce(ev.impactSpeed);
          } else if (ev.type === 'wall') {
            soundEngine.playWallPadThud(ev.impactSpeed);
          } else if (ev.type === 'net') {
            if (swishPlayedShotIdRef.current !== currentBody.shotId) {
              swishPlayedShotIdRef.current = currentBody.shotId;
              soundEngine.playSwish(!currentBody.hitRim);
            }
            netSwayRef.current = {
              intensity: currentBody.hitRim ? 0.95 : 1.32,
              dirX: THREE.MathUtils.clamp(currentBody.velocity.x * 0.35, -1, 1),
              dirZ: THREE.MathUtils.clamp(currentBody.velocity.z * 0.35, -1, 1),
              splashAge: 0,
            };
          }
        }
      }

      const outcome = scoring.evaluate(currentBody);
      if (outcome) {
        waitingForBallResolutionRef.current = false;
        resolvedAtMsRef.current = nowMs;
        if (outcome.made) {
          if (netSwayRef.current.splashAge > 0.12) {
            netSwayRef.current = {
              intensity: currentBody.hitRim ? 1.0 : 1.35,
              dirX: THREE.MathUtils.clamp(currentBody.velocity.x * 0.3, -1, 1),
              dirZ: -0.55,
              splashAge: 0,
            };
          }
          // Only trigger swish if net contact didn't already play it for this exact shot (zero overlap!)
          if (swishPlayedShotIdRef.current !== outcome.shotId) {
            swishPlayedShotIdRef.current = outcome.shotId;
            soundEngine.playSwish(!currentBody.hitRim);
          }
        } else if (!currentBody.hitRim && !currentBody.hitBackboard) {
          soundEngine.playAirballMiss();
        }
        onShotOutcome(
          outcome,
          activeShotPowerRef.current,
          activeShotQualityRef.current,
          activeShotGreenRef.current,
        );
      }

      const postResolveDelayPassed =
        !waitingForBallResolutionRef.current &&
        resolvedAtMsRef.current > 0 &&
        nowMs - resolvedAtMsRef.current >= 420;
      // Allow extra time when ball is actively circling/rattling on the rim so orbiting shots finish naturally!
      const ballNearRim =
        currentBody.position.y > COURT.HOOP_Y - 0.45 &&
        Math.hypot(currentBody.position.x - COURT.HOOP_X, currentBody.position.z - COURT.HOOP_Z) < 0.8;
      const safetyReturn = currentBody.flightTime >= (ballNearRim ? 4.8 : 3.2);

      if (
        (postResolveDelayPassed || safetyReturn) &&
        (gOut.state === 'RESET' ||
          gOut.state === 'HOLDING' ||
          gOut.state === 'AIMING' ||
          gOut.state === 'WAITING_FOR_HANDS')
      ) {
        // Start smooth 220ms rebound-pass return arc back into the player's hands (no 1-frame snap!)
        catchReturnRef.current = {
          active: true,
          progress: 0,
          fromX: currentBody.position.x,
          fromY: currentBody.position.y,
          fromZ: currentBody.position.z,
        };
        physics.holdAt(gOut.handsCenter3D);
        waitingForBallResolutionRef.current = false;
        soundEngine.playCatch();
      } else if (postResolveDelayPassed) {
        recognizer.notifyBallReadyToReturn(nowMs);
      }
    } else {
      // Ball stays completely STILL in the ready holding pocket when idle (zero bounce/spin lag!)
      const isIdleNoHands = gamePhase === 'playing' && gOut.state === 'WAITING_FOR_HANDS';
      if (isIdleNoHands) {
        if (idleStartMsRef.current === null) {
          idleStartMsRef.current = nowMs;
        }
      } else {
        idleStartMsRef.current = null;
      }
      dribbleGyroReadyRef.current =
        isIdleNoHands &&
        idleStartMsRef.current !== null &&
        nowMs - idleStartMsRef.current >= 750;

      physics.holdAt(gOut.handsCenter3D, 0);
    }

    const finalBody = physics.getState();
    ballFlightRef.current.inFlight = finalBody.isInFlight;
    ballFlightRef.current.x = finalBody.position.x;
    ballFlightRef.current.y = finalBody.position.y;
    if (ballInFlightOutRef) {
      // Pause heavy CV strictly while ball is in flight; resume immediately on return so shooting never locks out!
      ballInFlightOutRef.current = finalBody.isInFlight;
    }
    greenEffectRef.current.ballInFlight = finalBody.isInFlight;
    greenEffectRef.current.ballX = finalBody.position.x;
    greenEffectRef.current.ballY = finalBody.position.y;
    greenEffectRef.current.ballZ = finalBody.position.z;

    let renderX = finalBody.position.x;
    let renderY = finalBody.position.y;
    let renderZ = finalBody.position.z;

    const cr = catchReturnRef.current;
    if (cr.active && !finalBody.isInFlight) {
      cr.progress = Math.min(1, cr.progress + dt / 0.14);
      const ease = 1 - Math.pow(1 - cr.progress, 3);
      renderX = cr.fromX + (finalBody.position.x - cr.fromX) * ease;
      renderY =
        cr.fromY + (finalBody.position.y - cr.fromY) * ease + Math.sin(cr.progress * Math.PI) * 0.18;
      renderZ = cr.fromZ + (finalBody.position.z - cr.fromZ) * ease;
      if (cr.progress >= 1) {
        cr.active = false;
      }
    }

    const mesh = ballMeshRef.current;
    if (mesh) {
      mesh.position.set(renderX, renderY, renderZ);
      mesh.quaternion.set(
        finalBody.quaternion.x,
        finalBody.quaternion.y,
        finalBody.quaternion.z,
        finalBody.quaternion.w,
      );
    }

    // Lightweight dynamic floor contact shadow under the basketball (replaces full-scene shadow pass!)
    const shadow = ballShadowRef.current;
    if (shadow) {
      const h = Math.max(0, renderY - COURT.BALL_RADIUS);
      const scale = 1 + h * 0.45;
      shadow.position.set(renderX, 0.009, renderZ);
      shadow.scale.set(scale, scale, 1);
      const mat = shadow.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.clamp(0.46 / (1 + h * 0.65), 0.06, 0.46);
    }

    const isOnTarget =
      (gOut.state === 'HOLDING' || gOut.state === 'AIMING') &&
      Math.abs(gOut.targetX - COURT.HOOP_X) <= COURT.RIM_RADIUS * 0.55;
    if (isOnTarget && !wasOnTargetRef.current && nowMs - lastAimLockSfxMsRef.current > 700) {
      lastAimLockSfxMsRef.current = nowMs;
      soundEngine.playAimLock();
    }
    wasOnTargetRef.current = isOnTarget;

    if (nowMs - lastHudSyncMs.current >= 150) {
      lastHudSyncMs.current = nowMs;
      const nextTel: HudTelemetry = {
        gestureState: gOut.state,
        livePower: gOut.livePower,
        lastShotPower: gOut.lastShotPower,
        upwardVelocity: gOut.upwardVelocity,
        aimX: gOut.aimOffset.x,
        aimY: gOut.aimOffset.y,
        onTarget: isOnTarget,
      };
      const prev = lastSentTelemetryRef.current;
      const changed =
        !prev ||
        prev.gestureState !== nextTel.gestureState ||
        prev.onTarget !== nextTel.onTarget ||
        Math.abs(prev.livePower - nextTel.livePower) >= 0.025 ||
        Math.abs(prev.lastShotPower - nextTel.lastShotPower) >= 0.015 ||
        Math.abs(prev.upwardVelocity - nextTel.upwardVelocity) >= 0.14;
      if (changed) {
        lastSentTelemetryRef.current = nextTel;
        onTelemetry(nextTel);
      }
    }
  });

  return (
    <>
      <FirstPersonCameraRig
        gyroEnabled={settings.gyroEnabled}
        gyroRef={gyroRef}
        bodyPoseRef={bodyPoseRef}
        gestureOutputRef={gestureOutputRef}
        ballFlightRef={ballFlightRef}
        dribbleGyroReadyRef={dribbleGyroReadyRef}
        releaseKickRef={releaseKickRef}
        gamePhase={gamePhase}
      />
      <CourtScene />
      <ArenaScoreboard
        score={score}
        bestScore={bestScore}
        timeSeconds={timeSeconds}
        streak={streak}
      />
      <BasketballHoop
        netSwayRef={netSwayRef}
        rimShakeRef={rimShakeRef}
        buzzerLit={gamePhase !== 'menu' && timeSeconds === 0}
      />
      <BasketballMesh ref={ballMeshRef} />
      <GreenShotEffect effectRef={greenEffectRef} />
      {/* Dynamic floor contact shadow following the basketball (zero shadow-pass GPU overhead!) */}
      <mesh ref={ballShadowRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.009, 3.85]}>
        <circleGeometry args={[COURT.BALL_RADIUS * 1.15, 18]} />
        <meshBasicMaterial color="#050811" transparent opacity={0.35} depthWrite={false} />
      </mesh>
      <VirtualHands
        latestFrameRef={latestFrameRef}
        gestureOutputRef={gestureOutputRef}
      />
      <AimGuide gestureOutputRef={gestureOutputRef} visible={gamePhase === 'playing'} />
    </>
  );
}

export const HoopVisionCanvas = memo(function HoopVisionCanvas(props: HoopVisionCanvasProps) {
  return (
    <div className="fixed inset-0 h-full w-full">
      <Canvas
        shadows={false}
        dpr={1}
        camera={{
          fov: 64,
          near: 0.08,
          far: 110,
          position: [COURT.CAMERA_POS.x, COURT.CAMERA_POS.y, COURT.CAMERA_POS.z],
        }}
        gl={{
          antialias: true,
          stencil: false,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.12,
        }}
      >
        <SimulationScene {...props} />
      </Canvas>
    </div>
  );
});
