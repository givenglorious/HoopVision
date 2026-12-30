import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SoundEngine } from './audio/SoundEngine';
import { CalibrationModal } from './components/CalibrationModal';
import { CameraErrorBanner } from './components/CameraErrorBanner';
import { GameHUD } from './components/GameHUD';
import { LeaderboardPanel } from './components/LeaderboardPanel';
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
  fetchLeaderboard,
  loadPlayerProfile,
  savePlayerProfile,
  submitLeaderboardRun,
  type LeaderboardData,
  type PlayerProfile,
} from './game/LeaderboardService';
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
  const ballInFlightRef = useRef<boolean>(false);

  const [settings, setSettings] = useState<PlayerSettings>(() => loadPlayerSettings());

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
  } = useHandTracking(ballInFlightRef, settings.gyroEnabled);

  const soundEngineRef = useRef<SoundEngine>(new SoundEngine());
  const [muted, setMuted] = useState(false);
  const [game, setGame] = useState<GameSnapshot>(() => createInitialGameSnapshot());
  const [roundNonce, setRoundNonce] = useState(0);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [tuningOpen, setTuningOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);

  const [playerProfile, setPlayerProfile] = useState<PlayerProfile>(() => loadPlayerProfile());
  const [leaderboard, setLeaderboard] = useState<LeaderboardData>({
    players: [],
    recentRuns: [],
    source: 'local',
  });
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [savingScore, setSavingScore] = useState(false);

  const activeRunIdRef = useRef<string>('');
  const submittedRunIdRef = useRef<string>('');

  const { gyroRef, hasHardwareGyro, recenter, requestPermissionIfNeeded } =
    useFirstPersonGyro(settings.gyroEnabled);

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    try {
      const data = await fetchLeaderboard();
      setLeaderboard(data);
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLeaderboard();
  }, [refreshLeaderboard]);

  const handleChangeProfile = useCallback((next: PlayerProfile) => {
    setPlayerProfile(next);
    savePlayerProfile(next);
  }, []);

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
  const buzzerPlayedRef = useRef(false);
  const pendingGameOverTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pendingGameOverTimerRef.current !== null) {
        window.clearTimeout(pendingGameOverTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (prevPhaseRef.current === 'playing' && game.phase === 'gameover') {
      if (!buzzerPlayedRef.current) {
        buzzerPlayedRef.current = true;
        soundEngineRef.current.playBuzzer();
      }

      const runId = activeRunIdRef.current;
      const cleanName = playerProfile.name.trim();
      if (cleanName && runId && submittedRunIdRef.current !== runId) {
        submittedRunIdRef.current = runId;
        setSavingScore(true);
        void submitLeaderboardRun({
          runId,
          name: cleanName,
          location: playerProfile.location.trim(),
          score: game.score,
          shotsMade: game.shotsMade,
          shotsAttempted: game.shotsAttempted,
          bestStreak: game.bestStreak,
        })
          .then((updated) => {
            setLeaderboard(updated);
          })
          .finally(() => {
            setSavingScore(false);
          });
      }
    }
    if (game.phase !== 'playing') {
      lastClutchSecondRef.current = -1;
    }
    soundEngineRef.current.setArenaAmbience(game.phase === 'playing');
    prevPhaseRef.current = game.phase;
  }, [
    game.phase,
    game.score,
    game.shotsMade,
    game.shotsAttempted,
    game.bestStreak,
    playerProfile.name,
    playerProfile.location,
  ]);

  // Adrenaline breathing + racing heartbeat during final 10 seconds, plus NBA horn right at 0:00
  const ceilSec = Math.ceil(game.timeRemaining);
  useEffect(() => {
    if (game.phase === 'playing' && ceilSec <= 10 && ceilSec >= 1) {
      if (lastClutchSecondRef.current !== ceilSec) {
        lastClutchSecondRef.current = ceilSec;
        soundEngineRef.current.playClutchTick(ceilSec);
      }
    }
    if (game.phase === 'playing' && game.timeRemaining <= 0 && !buzzerPlayedRef.current) {
      buzzerPlayedRef.current = true;
      soundEngineRef.current.playBuzzer();
    }
  }, [game.phase, ceilSec, game.timeRemaining]);

  const handleStartRound = useCallback(async () => {
    soundEngineRef.current.unlock();
    if (webcamStatus !== 'active' || trackerStatus !== 'ready') {
      const ok = await startCameraAndTracking();
      if (!ok) return;
    }
    if (pendingGameOverTimerRef.current !== null) {
      window.clearTimeout(pendingGameOverTimerRef.current);
      pendingGameOverTimerRef.current = null;
    }
    buzzerPlayedRef.current = false;
    activeRunIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setRoundNonce((n) => n + 1);
    setGame((prev) => startNewRound(prev));
    soundEngineRef.current.playTipOffWhistle();
  }, [webcamStatus, trackerStatus, startCameraAndTracking]);

  const handleOpenCalibration = useCallback(() => {
    soundEngineRef.current.unlock();
    setCalibrationOpen(true);
  }, []);

  const handleCalibrationComplete = useCallback(async () => {
    setCalibrationOpen(false);
    if (game.phase === 'menu' && playerProfile.name.trim()) {
      await handleStartRound();
    }
  }, [game.phase, playerProfile.name, handleStartRound]);

  const handleOpenLeaderboard = useCallback(() => {
    setLeaderboardOpen(true);
    void refreshLeaderboard();
  }, [refreshLeaderboard]);

  const handleShotLaunched = useCallback(
    (_powerNormalized: number, releaseQuality: number, isGreenRelease: boolean) => {
      setGame((prev) =>
        recordShotAttempt(prev, releaseQuality, isGreenRelease, performance.now()),
      );
    },
    [],
  );

  const difficultyRef = useRef(settings.difficulty);
  difficultyRef.current = settings.difficulty;

  const handleShotOutcome = useCallback(
    (
      outcome: ShotOutcome,
      powerNormalized: number,
      releaseQuality: number,
      isGreenRelease: boolean,
    ) => {
      setGame((prev) => {
        const next = applyShotOutcome(
          prev,
          outcome,
          performance.now(),
          powerNormalized,
          difficultyRef.current,
          releaseQuality,
          isGreenRelease,
        );
        if (outcome.made) {
          if (next.notification?.isBuzzerBeater) {
            soundEngineRef.current.playBuzzerBeater();
          } else {
            soundEngineRef.current.playScoreChime(
              next.streak,
              outcome.classification === 'BANK SHOT',
            );
          }
        } else if (outcome.classification === 'RIM OUT') {
          soundEngineRef.current.playRimOutSigh();
        }

        // If the clock already expired while this final shot was in the air, hold briefly so
        // the player enjoys the splash & "BUZZER BEATER!" banner before Final Buzzer opens!
        if (prev.phase === 'playing' && prev.timeRemaining <= 0) {
          if (pendingGameOverTimerRef.current !== null) {
            window.clearTimeout(pendingGameOverTimerRef.current);
          }
          pendingGameOverTimerRef.current = window.setTimeout(
            () => {
              pendingGameOverTimerRef.current = null;
              setGame((cur) => (cur.phase === 'playing' ? { ...cur, phase: 'gameover' } : cur));
            },
            outcome.made ? 1650 : 650,
          );
        }
        return next;
      });
    },
    [],
  );

  const handleTickRound = useCallback((dtSeconds: number, ballInFlight: boolean) => {
    setGame((prev) => {
      if (prev.phase !== 'playing') return prev;
      if (prev.timeRemaining <= 0 && pendingGameOverTimerRef.current !== null) {
        return prev;
      }
      return tickRoundTimer(prev, dtSeconds, ballInFlight);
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

  const currentLeaderboardRank = useMemo(() => {
    const key = playerProfile.name.trim().toLowerCase();
    if (!key) return null;
    const idx = leaderboard.players.findIndex((p) => p.key === key);
    return idx >= 0 ? idx + 1 : null;
  }, [leaderboard.players, playerProfile.name]);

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

      {/* Full-viewport First-Person 3D HDR Basketball Arena (memoized to avoid HUD re-renders) */}
      <HoopVisionCanvas
        gamePhase={game.phase}
        roundNonce={roundNonce}
        score={game.score}
        bestScore={game.bestScore}
        timeSeconds={ceilSec}
        streak={game.streak}
        settings={settings}
        gyroRef={gyroRef}
        bodyPoseRef={latestBodyPoseRef}
        latestFrameRef={latestFrameRef}
        ballInFlightOutRef={ballInFlightRef}
        calibrationManager={calibrationManager}
        soundEngine={soundEngineRef.current}
        onShotLaunched={handleShotLaunched}
        onShotOutcome={handleShotOutcome}
        onTelemetry={setTelemetry}
        onTickRound={handleTickRound}
      />

      {/* Editorial Broadcast Main Menu with Pre-Game Player Check-In */}
      {game.phase === 'menu' && (
        <MainMenu
          bestScore={game.bestScore}
          playerProfile={playerProfile}
          leaderboardCount={leaderboard.players.length}
          webcamStatus={webcamStatus}
          trackerStatus={trackerStatus}
          calibration={calibration}
          settings={settings}
          onChangeProfile={handleChangeProfile}
          onSelectDifficulty={(difficulty) => handleUpdateSettings({ difficulty })}
          onPlay={handleStartRound}
          onOpenLeaderboard={handleOpenLeaderboard}
          onOpenCalibration={handleOpenCalibration}
          onOpenTuning={() => setTuningOpen(true)}
        />
      )}

      {/* Active Gameplay & Final Buzzer HUD */}
      {game.phase !== 'menu' && (
        <GameHUD
          game={game}
          playerName={playerProfile.name}
          playerLocation={playerProfile.location}
          leaderboardRank={currentLeaderboardRank}
          savingScore={savingScore}
          telemetry={telemetry}
          settings={settings}
          bodyTracked={bodyTracked}
          uiFrame={uiFrame}
          latestFrameRef={latestFrameRef}
          ballInFlightRef={ballInFlightRef}
          calibration={calibration}
          webcamStatus={webcamStatus}
          trackerStatus={trackerStatus}
          muted={muted}
          onToggleMute={handleToggleMute}
          onOpenLeaderboard={handleOpenLeaderboard}
          onOpenCalibration={handleOpenCalibration}
          onOpenTuning={() => setTuningOpen(true)}
          onPlayAgain={handleStartRound}
          onBackToMenu={handleBackToMenu}
        />
      )}

      {/* Live Court Leaderboard */}
      <LeaderboardPanel
        isOpen={leaderboardOpen}
        data={leaderboard}
        loading={leaderboardLoading}
        currentPlayerName={playerProfile.name}
        onRefresh={() => void refreshLeaderboard()}
        onClose={() => setLeaderboardOpen(false)}
      />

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
