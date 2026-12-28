import { useCallback, useEffect, useRef, useState } from 'react';
import { SoundEngine } from './audio/SoundEngine';
import { CalibrationModal } from './components/CalibrationModal';
import { CameraErrorBanner } from './components/CameraErrorBanner';
import { GameHUD } from './components/GameHUD';
import { MainMenu } from './components/MainMenu';
import { ShotTuningDrawer } from './components/ShotTuningDrawer';
import { useHandTracking } from './cv/useHandTracking';
import {
  applyShotOutcome,
  createInitialGameSnapshot,
  recordShotAttempt,
  startNewRound,
  tickRoundTimer,
  type GameSnapshot,
} from './game/GameState';
import {
  loadPlayerSettings,
  savePlayerSettings,
  type PlayerSettings,
} from './game/PlayerSettings';
import type { ShotOutcome } from './physics/HoopScoring';
import { HoopVisionCanvas, type HudTelemetry } from './scene/HoopVisionCanvas';
import { useFirstPersonGyro } from './scene/useFirstPersonGyro';

const INITIAL_TELEMETRY: HudTelemetry = {
  gestureState: 'WAITING_FOR_HANDS',
  livePower: 0,
  lastShotPower: 0,
  upwardVelocity: 0,
  aimX: 0,
  aimY: 0,
  onTarget: false,
};

export function App() {
  const {
    videoRef,
    webcamStatus,
    webcamError,
    trackerStatus,
    trackerError,
    latestFrameRef,
    latestBodyPoseRef,
    bodyTracked,
    uiFrame,
    calibration,
    calibrationManager,
    setMirrorCamera,
    recenterBodyGyro,
    startCameraAndTracking,
    captureCalibration,
    resetCalibration,
  } = useHandTracking();

  const soundEngineRef = useRef<SoundEngine>(new SoundEngine());
  const [muted, setMuted] = useState(false);
  const [settings, setSettings] = useState<PlayerSettings>(() => loadPlayerSettings());
  const [game, setGame] = useState<GameSnapshot>(() => createInitialGameSnapshot());
  const [roundNonce, setRoundNonce] = useState(0);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [tuningOpen, setTuningOpen] = useState(false);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);

  const { gyroRef, hasHardwareGyro, recenter, requestPermissionIfNeeded } =
    useFirstPersonGyro(settings.gyroEnabled);

  useEffect(() => {
    setMirrorCamera(settings.mirrorCamera);
    savePlayerSettings(settings);
  }, [settings, setMirrorCamera]);

  const handleUpdateSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleRecenterAllGyro = useCallback(() => {
    recenter();
    recenterBodyGyro();
  }, [recenter, recenterBodyGyro]);

  const handleEnableGyroWithPermission = useCallback(() => {
    void requestPermissionIfNeeded().then((granted) => {
      if (granted) {
        setSettings((prev) => ({ ...prev, gyroEnabled: true }));
        handleRecenterAllGyro();
      }
    });
  }, [requestPermissionIfNeeded, handleRecenterAllGyro]);

  const prevPhaseRef = useRef(game.phase);
  const lastClutchSecondRef = useRef(-1);

  useEffect(() => {
    if (prevPhaseRef.current === 'playing' && game.phase === 'gameover') {
      soundEngineRef.current.playBuzzer();
    }
    if (game.phase !== 'playing') {
      lastClutchSecondRef.current = -1;
    }
    soundEngineRef.current.setArenaAmbience(game.phase === 'playing');
    prevPhaseRef.current = game.phase;
  }, [game.phase]);

  // Adrenaline heartbeat + countdown tick during final 10 seconds
  const ceilSec = Math.ceil(game.timeRemaining);
  useEffect(() => {
    if (game.phase === 'playing' && ceilSec <= 10 && ceilSec >= 1) {
      if (lastClutchSecondRef.current !== ceilSec) {
        lastClutchSecondRef.current = ceilSec;
        soundEngineRef.current.playClutchTick(ceilSec);
      }
    }
  }, [game.phase, ceilSec]);

  const handleStartRound = useCallback(async () => {
    soundEngineRef.current.unlock();
    if (webcamStatus !== 'active' || trackerStatus !== 'ready') {
      const ok = await startCameraAndTracking();
      if (!ok) return;
    }
    setRoundNonce((n) => n + 1);
    setGame((prev) => startNewRound(prev));
  }, [webcamStatus, trackerStatus, startCameraAndTracking]);

  const handleOpenCalibration = useCallback(() => {
    soundEngineRef.current.unlock();
    setCalibrationOpen(true);
  }, []);

  const handleCalibrationComplete = useCallback(async () => {
    setCalibrationOpen(false);
    if (game.phase === 'menu') {
      await handleStartRound();
    }
  }, [game.phase, handleStartRound]);

  const handleShotLaunched = useCallback((_powerNormalized: number) => {
    setGame((prev) => recordShotAttempt(prev));
  }, []);

  const difficultyRef = useRef(settings.difficulty);
  difficultyRef.current = settings.difficulty;

  const handleShotOutcome = useCallback(
    (outcome: ShotOutcome, powerNormalized: number) => {
      setGame((prev) => {
        const next = applyShotOutcome(
          prev,
          outcome,
          performance.now(),
          powerNormalized,
          difficultyRef.current,
        );
        if (outcome.made) {
          soundEngineRef.current.playScoreChime(next.streak);
        } else if (outcome.classification === 'RIM OUT') {
          soundEngineRef.current.playRimOutSigh();
        }
        return next;
      });
    },
    [],
  );

  const handleTickRound = useCallback((dtSeconds: number) => {
    setGame((prev) => {
      if (prev.phase !== 'playing') return prev;
      return tickRoundTimer(prev, dtSeconds);
    });
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngineRef.current.setMuted(next);
      return next;
    });
  }, []);

  const handleBackToMenu = useCallback(() => {
    setGame((prev) => ({
      ...createInitialGameSnapshot(prev.bestScore),
      phase: 'menu',
    }));
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#080b12]">
      {/* Hidden video element strictly for local MediaPipe processing (never rendered visually) */}
      <video
        ref={videoRef}
        className="pointer-events-none fixed -left-[9999px] top-0 h-1 w-1 opacity-0"
        playsInline
        muted
        aria-hidden="true"
      />

      {/* Full-viewport First-Person 3D HDR Basketball Arena */}
      <HoopVisionCanvas
        gamePhase={game.phase}
        roundNonce={roundNonce}
        score={game.score}
        bestScore={game.bestScore}
        timeSeconds={Math.ceil(game.timeRemaining)}
        streak={game.streak}
        settings={settings}
        gyroRef={gyroRef}
        bodyPoseRef={latestBodyPoseRef}
        latestFrameRef={latestFrameRef}
        calibrationManager={calibrationManager}
        soundEngine={soundEngineRef.current}
        onShotLaunched={handleShotLaunched}
        onShotOutcome={handleShotOutcome}
        onTelemetry={setTelemetry}
        onTickRound={handleTickRound}
      />

      {/* Editorial Broadcast Main Menu */}
      {game.phase === 'menu' && (
        <MainMenu
          bestScore={game.bestScore}
          webcamStatus={webcamStatus}
          trackerStatus={trackerStatus}
          calibration={calibration}
          settings={settings}
          onPlay={handleStartRound}
          onOpenCalibration={handleOpenCalibration}
          onOpenTuning={() => setTuningOpen(true)}
        />
      )}

      {/* Active Gameplay & Final Buzzer HUD */}
      {game.phase !== 'menu' && (
        <GameHUD
          game={game}
          telemetry={telemetry}
          settings={settings}
          bodyTracked={bodyTracked}
          uiFrame={uiFrame}
          latestFrameRef={latestFrameRef}
          calibration={calibration}
          webcamStatus={webcamStatus}
          trackerStatus={trackerStatus}
          muted={muted}
          onToggleMute={handleToggleMute}
          onOpenCalibration={handleOpenCalibration}
          onOpenTuning={() => setTuningOpen(true)}
          onPlayAgain={handleStartRound}
          onBackToMenu={handleBackToMenu}
        />
      )}

      {/* Camera & Hand Calibration Modal */}
      <CalibrationModal
        isOpen={calibrationOpen}
        onClose={() => setCalibrationOpen(false)}
        onComplete={handleCalibrationComplete}
        webcamStatus={webcamStatus}
        trackerStatus={trackerStatus}
        uiFrame={uiFrame}
        latestFrameRef={latestFrameRef}
        calibration={calibration}
        mirrorCamera={settings.mirrorCamera}
        onToggleMirrorCamera={() =>
          handleUpdateSettings({ mirrorCamera: !settings.mirrorCamera })
        }
        onCaptureCalibration={captureCalibration}
        onResetCalibration={resetCalibration}
        onStartCamera={startCameraAndTracking}
      />

      {/* Real-Time Shot Tuning & Gyro Drawer */}
      <ShotTuningDrawer
        isOpen={tuningOpen}
        onClose={() => setTuningOpen(false)}
        settings={settings}
        hasHardwareGyro={hasHardwareGyro}
        bodyTracked={bodyTracked}
        onUpdateSettings={handleUpdateSettings}
        onEnableGyroWithPermission={handleEnableGyroWithPermission}
        onRecenterGyro={handleRecenterAllGyro}
      />

      {/* Actionable Webcam Permission / Model Error Banner */}
      <CameraErrorBanner
        webcamError={webcamError}
        trackerError={trackerError}
        onRetry={() => {
          void startCameraAndTracking();
        }}
      />
    </main>
  );
}

export default App;
