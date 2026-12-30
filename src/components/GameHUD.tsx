import { memo } from 'react';
import {
  Crosshair,
  Flame,
  Hand,
  Home,
  RotateCcw,
  SlidersHorizontal,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CalibrationProfile,
  GestureState,
  HandTrackingFrame,
  TrackerStatus,
  WebcamStatus,
} from '../cv/types';
import type { GameSnapshot } from '../game/GameState';
import { DIFFICULTY_PRESETS, type PlayerSettings } from '../game/PlayerSettings';
import type { HudTelemetry } from '../scene/HoopVisionCanvas';
import { HandTrackerPreview } from './HandTrackerPreview';

interface GameHUDProps {
  game: GameSnapshot;
  playerName: string;
  playerLocation: string;
  leaderboardRank: number | null;
  savingScore: boolean;
  telemetry: HudTelemetry;
  settings: PlayerSettings;
  bodyTracked: boolean;
  uiFrame: HandTrackingFrame | null;
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  ballInFlightRef: React.MutableRefObject<boolean>;
  calibration: CalibrationProfile;
  webcamStatus: WebcamStatus;
  trackerStatus: TrackerStatus;
  muted: boolean;
  onToggleMute: () => void;
  onOpenLeaderboard: () => void;
  onOpenCalibration: () => void;
  onOpenTuning: () => void;
  onPlayAgain: () => void;
  onBackToMenu: () => void;
}

function formatGestureStatus(
  state: GestureState,
  handCount: number,
  onTarget: boolean,
  powerMode: PlayerSettings['powerMode'],
): { label: string; tone: string } {
  if (handCount < 2 && state === 'WAITING_FOR_HANDS') {
    return {
      label:
        handCount === 1
          ? 'READY • SHOW BOTH HANDS TO SHOOT'
          : 'READY • RAISE BOTH HANDS TO SHOOT',
      tone: 'border-amber-400/35 bg-[#0b0f18]/92 text-amber-200',
    };
  }
  switch (state) {
    case 'HOLDING':
    case 'AIMING':
      if (onTarget) {
        return {
          label:
            powerMode === 'charge'
              ? 'RIM LOCKED • FLICK ON GREEN'
              : 'RIM LOCKED • FLICK WRIST TO SHOOT',
          tone: 'border-emerald-400/45 bg-emerald-950/75 text-emerald-200',
        };
      }
      return {
        label: 'AIMING — CENTER RETICLE ON RIM',
        tone: 'border-white/15 bg-[#0b0f18]/85 text-slate-200',
      };
    case 'SHOOTING':
      return {
        label: 'SHOT RELEASED',
        tone: 'border-[#ff5c16]/50 bg-[#ff5c16]/20 text-orange-100',
      };
    case 'COOLDOWN':
      return {
        label: 'BALL IN FLIGHT',
        tone: 'border-white/15 bg-[#0b0f18]/80 text-slate-300',
      };
    case 'RESET':
      return {
        label: 'CATCHING BALL',
        tone: 'border-white/15 bg-[#0b0f18]/80 text-slate-300',
      };
    default:
      return {
        label: 'RAISE BOTH HANDS',
        tone: 'border-amber-400/35 bg-[#0b0f18]/85 text-amber-200',
      };
  }
}

export const GameHUD = memo(function GameHUD({
  game,
  playerName,
  playerLocation,
  leaderboardRank,
  savingScore,
  telemetry,
  settings,
  bodyTracked,
  uiFrame,
  latestFrameRef,
  ballInFlightRef,
  calibration,
  webcamStatus,
  trackerStatus,
  muted,
  onToggleMute,
  onOpenLeaderboard,
  onOpenCalibration,
  onOpenTuning,
  onPlayAgain,
  onBackToMenu,
}: GameHUDProps) {
  const handCount = uiFrame?.handCount ?? 0;
  const statusBadge = formatGestureStatus(
    telemetry.gestureState,
    handCount,
    telemetry.onTarget,
    settings.powerMode,
  );
  const secondsDisplay = Math.ceil(game.timeRemaining);
  const isUrgent = game.phase === 'playing' && game.timeRemaining <= 10;

  const now = performance.now();
  const showNotification =
    game.notification !== null && now - game.notification.timestampMs < 1850;
  const showGreenFlash =
    game.greenFlash !== null && now - game.greenFlash.timestampMs < 1150;

  const fgPct =
    game.shotsAttempted > 0
      ? Math.round((game.shotsMade / game.shotsAttempted) * 100)
      : 0;

  const diffPreset = DIFFICULTY_PRESETS[settings.difficulty];
  const sweetMinPct = Math.round(diffPreset.sweetSpotMin * 100);
  const sweetMaxPct = Math.round(diffPreset.sweetSpotMax * 100);

  const activePower =
    settings.powerMode === 'charge'
      ? telemetry.livePower
      : telemetry.livePower > 0.04
        ? telemetry.livePower
        : telemetry.lastShotPower;
  const powerPct = Math.round(activePower * 100);
  const inSweetSpot = powerPct >= sweetMinPct && powerPct <= sweetMaxPct;
  const isShootingFocus =
    game.phase === 'playing' &&
    (telemetry.gestureState === 'HOLDING' || telemetry.gestureState === 'AIMING');

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-5">
      {/* TOP MINIMAL BROADCAST ROW */}
      <div className="flex items-start justify-between gap-3">
        {/* Clean hairline typography scorebug — zero heavy boxes */}
        <div className="pointer-events-auto flex items-baseline gap-5 text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)]">
          <div>
            <div className="text-[9px] font-bold uppercase tracking-[0.24em] text-white/55">
              PTS
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-5xl font-black leading-none tabular-nums">
                {game.score}
              </span>
              {game.streak >= 2 && (
                <span className="inline-flex items-center gap-0.5 text-xs font-black text-[#ff7b3a]">
                  <Flame className="h-3.5 w-3.5 fill-[#ff5c16] text-[#ff5c16]" />
                  {game.streak}x
                </span>
              )}
            </div>
          </div>

          <div className="h-7 w-px self-center bg-white/20" />

          <div>
            <div className="text-[9px] font-bold uppercase tracking-[0.24em] text-white/55">
              TIME
            </div>
            <div
              className={`font-display text-5xl font-black leading-none tabular-nums ${
                isUrgent ? 'animate-pulse text-red-400' : 'text-[#ff6a26]'
              }`}
            >
              :{String(secondsDisplay).padStart(2, '0')}
            </div>
          </div>

          <div className="hidden h-7 w-px self-center bg-white/20 sm:block" />

          <div className="hidden sm:block">
            <div className="text-[9px] font-bold uppercase tracking-[0.24em] text-white/50">
              BEST
            </div>
            <div className="font-display text-3xl font-black leading-none tabular-nums text-white/80">
              {game.bestScore}
            </div>
          </div>
        </div>

        {/* Center Minimal Tracking Whisper (zero backdrop-blur over WebGL for max FPS) */}
        <div className="hidden pt-1 md:flex">
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-[10px] font-bold uppercase tracking-[0.18em] ${statusBadge.tone}`}
          >
            <Hand className="h-3 w-3" />
            <span>{statusBadge.label}</span>
            {trackerStatus === 'loading_model' && (
              <span className="text-amber-300">• AI</span>
            )}
            {webcamStatus === 'requesting' && (
              <span className="text-amber-300">• CAM</span>
            )}
          </div>
        </div>

        {/* Right Minimal Icon Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5 text-white/80">
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="cursor-pointer rounded-lg bg-[#090d16]/80 p-1.5 transition hover:bg-[#090d16] hover:text-white"
            title="Leaderboard"
            aria-label="Open Leaderboard"
          >
            <Trophy className="h-4 w-4 text-amber-300" />
          </button>

          <button
            type="button"
            onClick={onOpenTuning}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#090d16]/80 px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider transition hover:bg-[#090d16] hover:text-white"
            title="Shot Tuning & Difficulty"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#ff6a26]" />
            <span className="hidden sm:inline">Tune</span>
          </button>

          <button
            type="button"
            onClick={onOpenCalibration}
            className="cursor-pointer rounded-lg bg-[#090d16]/80 p-1.5 transition hover:bg-[#090d16] hover:text-white"
            title="Calibrate Hands"
            aria-label="Calibrate Hands"
          >
            <Crosshair className="h-4 w-4 text-sky-300" />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="cursor-pointer rounded-lg bg-[#090d16]/80 p-1.5 transition hover:bg-[#090d16] hover:text-white"
            aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-white/45" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" />
            )}
          </button>

          <button
            type="button"
            onClick={onBackToMenu}
            className="cursor-pointer rounded-lg bg-[#090d16]/80 p-1.5 transition hover:bg-[#090d16] hover:text-white"
            aria-label="Back to Main Menu"
          >
            <Home className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* GREEN RELEASE FLASH (on 88–100% release perfection) */}
      {showGreenFlash && !showNotification && game.greenFlash && (
        <div
          key={`green-${game.greenFlash.id}`}
          className="animate-score-pop pointer-events-none fixed inset-x-0 top-20 flex justify-center"
        >
          <div className="border-y border-emerald-400/70 bg-[#041b11]/92 px-6 py-1.5 text-center">
            <div className="font-display text-2xl font-black uppercase leading-none tracking-[0.16em] text-emerald-300">
              {game.greenFlash.quality >= 99 ? 'PERFECT GREEN' : 'GREEN RELEASE'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] font-bold tracking-[0.22em] text-emerald-100/90">
              {game.greenFlash.quality}% TIMING
            </div>
          </div>
        </div>
      )}

      {/* CENTER-TOP SHOT OUTCOME TOAST (with special golden-red NBA BUZZER BEATER callout!) */}
      {showNotification && game.notification && (
        <div
          key={game.notification.id}
          className="animate-score-pop pointer-events-none fixed inset-x-0 top-20 flex justify-center"
        >
          <div
            className={`rounded-xl border px-5 py-2 text-center shadow-2xl ${
              game.notification.isBuzzerBeater
                ? 'border-amber-400/80 bg-gradient-to-b from-[#331008]/96 to-[#140906]/96 text-amber-100 shadow-[0_0_32px_rgba(255,92,22,0.55)]'
                : game.notification.made
                  ? 'border-emerald-400/50 bg-[#071a12]/94 text-emerald-100'
                  : 'border-white/15 bg-[#090d16]/94 text-slate-200'
            }`}
          >
            {game.notification.isBuzzerBeater && (
              <div className="mb-0.5 text-[10px] font-black uppercase tracking-[0.28em] text-[#ff7b3a]">
                Clutch At The Horn
              </div>
            )}
            <div className="font-display text-3xl font-black uppercase leading-none tracking-wider">
              {game.notification.isBuzzerBeater
                ? `BUZZER BEATER! +${game.notification.points}`
                : `${game.notification.made && game.notification.isGreenRelease ? 'GREEN ' : ''}${game.notification.classification}${game.notification.made ? ` +${game.notification.points}` : ''}`}
            </div>
            <div
              className={`mt-1 text-[11px] font-bold tracking-wider ${
                game.notification.isBuzzerBeater
                  ? 'text-amber-300'
                  : game.notification.isGreenRelease || game.notification.powerFeedback === 'PERFECT'
                    ? 'text-emerald-300'
                    : game.notification.powerFeedback === 'TOO SOFT'
                      ? 'text-sky-300'
                      : 'text-orange-300'
              }`}
            >
              {game.notification.isBuzzerBeater
                ? `${game.notification.classification}${game.notification.isGreenRelease ? ` • GREEN ${game.notification.releaseQuality}%` : ''}`
                : game.notification.isGreenRelease
                  ? `GREEN RELEASE • ${game.notification.releaseQuality}%`
                  : `${game.notification.powerFeedback} POWER • ${game.notification.powerPct}%`}
            </div>
          </div>
        </div>
      )}

      {/* RIGHT EDGE: Minimal Hairline Power Gauge */}
      <div className="fixed right-4 top-1/2 -translate-y-1/2 sm:right-6">
        <div className="flex flex-col items-end gap-2 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-44 flex-col justify-between py-0.5 text-right text-[8px] font-bold uppercase tracking-[0.2em]">
              <span className="text-orange-400/90">High</span>
              <span className="text-emerald-400">Sweet</span>
              <span className="text-sky-300/90">Soft</span>
            </div>

            <div
              className={`relative h-44 w-2.5 overflow-hidden rounded-full bg-black/55 transition ${
                showGreenFlash
                  ? 'ring-2 ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.75)]'
                  : 'ring-1 ring-white/15'
              }`}
            >
              <div
                className="absolute inset-x-0 border-y border-emerald-400 bg-emerald-400/30"
                style={{
                  bottom: `${sweetMinPct}%`,
                  height: `${sweetMaxPct - sweetMinPct}%`,
                }}
              />
              <div
                className="absolute inset-x-0 h-[1.5px] bg-emerald-300"
                style={{ bottom: '50%' }}
              />
              <div
                className="absolute inset-x-0 bottom-0 rounded-full bg-gradient-to-t from-sky-400 via-emerald-400 to-[#ff5c16] transition-all duration-75"
                style={{ height: `${Math.max(4, Math.min(100, powerPct))}%` }}
              />
            </div>
          </div>

          <span
            className={`font-mono text-[11px] font-bold tabular-nums ${
              inSweetSpot
                ? 'text-emerald-300'
                : powerPct > sweetMaxPct
                  ? 'text-orange-300'
                  : 'text-white/85'
            }`}
          >
            {powerPct}%
          </span>
        </div>
      </div>

      {/* BOTTOM ROW: Clean Privacy-Safe Hand Radar (dims gently during shooter's focus) */}
      <div className="flex items-end justify-between gap-4">
        <div
          className={`pointer-events-auto flex flex-col gap-1.5 transition-opacity duration-300 ${
            isShootingFocus ? 'opacity-50' : 'opacity-100'
          }`}
        >
          <HandTrackerPreview
            latestFrameRef={latestFrameRef}
            pauseRedrawRef={ballInFlightRef}
            calibration={calibration}
            gestureState={telemetry.gestureState}
            upwardVelocity={telemetry.upwardVelocity}
            width={208}
            height={136}
            showCalibrationZone={false}
          />
          <div className="flex items-center justify-between rounded-lg border border-white/12 bg-[#090d16]/94 px-2.5 py-1 text-[10px] font-semibold text-slate-200">
            <span>
              L:{uiFrame?.left ? '✓' : '—'} • R:{uiFrame?.right ? '✓' : '—'} •{' '}
              <span className={bodyTracked ? 'text-emerald-400' : 'text-slate-500'}>
                HEAD:{bodyTracked ? '✓' : '—'}
              </span>
            </span>
            <span className="font-mono">
              FG {game.shotsMade}/{game.shotsAttempted}
            </span>
          </div>
        </div>

        <div className="hidden text-right text-[10px] font-semibold uppercase tracking-[0.18em] text-white/65 drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)] sm:block">
          {settings.shootingHand} • {diffPreset.label} •{' '}
          {handCount < 2 ? 'Drag to look • Raise hands to shoot' : `${sweetMinPct}–${sweetMaxPct}% sweet spot`}
        </div>
      </div>

      {/* GAME OVER SUMMARY MODAL */}
      {game.phase === 'gameover' && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md border border-white/12 bg-[#080b12]/97 p-7 text-center shadow-2xl">
            {game.buzzerBeaterMade && (
              <div className="mb-1.5 text-[10px] font-black uppercase tracking-[0.28em] text-amber-300">
                Buzzer Beater Finish
              </div>
            )}
            {game.isNewBest && (
              <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.28em] text-[#ff5c16]">
                New Personal Best
              </div>
            )}
            <h2 className="font-display text-4xl font-black uppercase tracking-[0.08em] text-white">
              Final Buzzer
            </h2>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-white/45">
              {playerName || 'Player'}
              {playerLocation ? ` • ${playerLocation}` : ''}
            </p>

            <div className="mt-6 border-y border-white/10 py-5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.26em] text-white/45">
                Final Score
              </div>
              <div className="font-display mt-1 text-7xl font-black leading-none tabular-nums text-white">
                {game.score}
              </div>
              <div className="mt-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/50">
                {savingScore
                  ? 'Saving to leaderboard...'
                  : leaderboardRank !== null
                    ? `Leaderboard Rank #${leaderboardRank}`
                    : 'Score recorded'}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 divide-x divide-white/10 text-center">
              <div className="px-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">
                  Made
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-white">
                  {game.shotsMade}/{game.shotsAttempted}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">
                  FG %
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-white">
                  {fgPct}%
                </div>
              </div>
              <div className="px-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">
                  Best
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#ff5c16]">
                  {game.bestScore}
                </div>
              </div>
            </div>

            <div className="mt-7 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onPlayAgain}
                className="flex w-full cursor-pointer items-center justify-center gap-2 bg-[#ff5c16] px-5 py-3 font-display text-lg font-black uppercase tracking-[0.18em] text-white transition hover:bg-[#ff6e2e]"
              >
                <RotateCcw className="h-4 w-4" />
                Play Again
              </button>
              <button
                type="button"
                onClick={onOpenLeaderboard}
                className="flex w-full cursor-pointer items-center justify-center gap-2 border border-white/15 bg-white/[0.04] px-5 py-2.5 text-xs font-bold uppercase tracking-[0.2em] text-white transition hover:bg-white/10"
              >
                <Trophy className="h-3.5 w-3.5 text-[#ff5c16]" />
                View Leaderboard
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onOpenTuning}
                  className="cursor-pointer border border-white/10 py-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/65 transition hover:border-white/25 hover:text-white"
                >
                  Tune Shot
                </button>
                <button
                  type="button"
                  onClick={onBackToMenu}
                  className="cursor-pointer border border-white/10 py-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/65 transition hover:border-white/25 hover:text-white"
                >
                  Main Menu
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
