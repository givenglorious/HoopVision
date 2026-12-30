import { useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import type { CalibrationProfile, TrackerStatus, WebcamStatus } from '../cv/types';
import {
  detectOptionalLocation,
  sanitizeLocation,
  sanitizePlayerName,
  type PlayerProfile,
} from '../game/LeaderboardService';
import {
  DIFFICULTY_PRESETS,
  type PlayerSettings,
  type ShotDifficulty,
} from '../game/PlayerSettings';

interface MainMenuProps {
  bestScore: number;
  playerProfile: PlayerProfile;
  leaderboardCount: number;
  webcamStatus: WebcamStatus;
  trackerStatus: TrackerStatus;
  calibration: CalibrationProfile;
  settings: PlayerSettings;
  onChangeProfile: (profile: PlayerProfile) => void;
  onSelectDifficulty: (difficulty: ShotDifficulty) => void;
  onPlay: () => void;
  onOpenLeaderboard: () => void;
  onOpenCalibration: () => void;
  onOpenTuning: () => void;
}

/**
 * Restrained editorial broadcast title overlay — zero boxed cards, zero neon clutter.
 * Lets the live 3D arena fill the viewport while collecting player name (+ optional location) before tip-off.
 */
export function MainMenu({
  bestScore,
  playerProfile,
  leaderboardCount,
  webcamStatus,
  trackerStatus,
  calibration,
  settings,
  onChangeProfile,
  onSelectDifficulty,
  onPlay,
  onOpenLeaderboard,
  onOpenCalibration,
  onOpenTuning,
}: MainMenuProps) {
  const isLoading = webcamStatus === 'requesting' || trackerStatus === 'loading_model';
  const [nameError, setNameError] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateHint, setLocateHint] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    const cleanName = sanitizePlayerName(playerProfile.name);
    if (!cleanName) {
      setNameError(true);
      nameInputRef.current?.focus();
      return;
    }
    setNameError(false);
    onChangeProfile({
      name: cleanName,
      location: sanitizeLocation(playerProfile.location),
    });
    onPlay();
  };

  const handleDetectLocation = async () => {
    if (locating) return;
    setLocating(true);
    setLocateHint(null);
    const detected = await detectOptionalLocation();
    setLocating(false);
    if (detected) {
      onChangeProfile({ ...playerProfile, location: detected });
    } else {
      setLocateHint('Type city manually or leave blank');
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-between bg-gradient-to-b from-black/45 via-black/15 to-black/70 p-6 sm:p-10">
      {/* Top hairline bar — bare uppercase editorial typography */}
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.24em] text-white/75">
        <span>BEST {String(bestScore).padStart(2, '0')}</span>
        <div className="flex items-center gap-5 sm:gap-7">
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="cursor-pointer transition hover:text-white"
          >
            BOARD{leaderboardCount > 0 ? ` (${leaderboardCount})` : ''}
          </button>
          <button
            type="button"
            onClick={onOpenCalibration}
            className="cursor-pointer transition hover:text-white"
          >
            {calibration.isCalibrated ? 'RECALIBRATE' : 'CALIBRATE'}
          </button>
          <button
            type="button"
            onClick={onOpenTuning}
            className="cursor-pointer transition hover:text-white"
          >
            TUNE
          </button>
        </div>
      </div>

      {/* Center monumental bare typography + hairline player check-in */}
      <div className="mx-auto flex w-full max-w-md flex-col items-center text-center">
        <h1 className="font-display text-7xl font-black uppercase tracking-[0.06em] text-white drop-shadow-[0_6px_32px_rgba(0,0,0,0.8)] sm:text-9xl">
          HOOP<span className="text-[#ff5c16]">VISION</span>
        </h1>
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.38em] text-white/50">
          v1.02 Beta
        </p>

        {/* Borderless hairline check-in (no bulky boxed card) */}
        <form onSubmit={handleSubmit} className="mt-9 w-full max-w-xs space-y-5 text-left">
          <div>
            <label
              htmlFor="hv-player-name"
              className="block text-[10px] font-semibold uppercase tracking-[0.24em] text-white/60"
            >
              Player Name
            </label>
            <input
              ref={nameInputRef}
              id="hv-player-name"
              type="text"
              value={playerProfile.name}
              maxLength={20}
              autoComplete="nickname"
              placeholder="Enter your name"
              onChange={(e) => {
                setNameError(false);
                onChangeProfile({ ...playerProfile, name: e.target.value });
              }}
              className={`mt-1 w-full border-b bg-transparent pb-2 text-base font-semibold tracking-wide text-white placeholder:text-white/30 focus:outline-none ${
                nameError
                  ? 'border-[#ff5c16]'
                  : 'border-white/30 focus:border-white'
              }`}
            />
            {nameError && (
              <p className="mt-1.5 text-[11px] font-medium text-[#ff7b3a]">
                Please enter your name before stepping on court.
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="hv-player-location"
                className="text-[10px] font-semibold uppercase tracking-[0.24em] text-white/50"
              >
                Location <span className="text-white/30">(Optional)</span>
              </label>
              <button
                type="button"
                onClick={() => void handleDetectLocation()}
                disabled={locating}
                className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/55 transition hover:text-white disabled:opacity-40"
              >
                <MapPin className="h-2.5 w-2.5" />
                {locating ? 'Locating...' : 'Detect'}
              </button>
            </div>
            <input
              id="hv-player-location"
              type="text"
              value={playerProfile.location}
              maxLength={32}
              autoComplete="address-level2"
              placeholder="City, Country"
              onChange={(e) => {
                setLocateHint(null);
                onChangeProfile({ ...playerProfile, location: e.target.value });
              }}
              className="mt-1 w-full border-b border-white/20 bg-transparent pb-2 text-sm font-medium text-white/90 placeholder:text-white/25 focus:border-white/70 focus:outline-none"
            />
            {locateHint && (
              <p className="mt-1 text-[10px] text-white/45">{locateHint}</p>
            )}
          </div>

          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.24em] text-white/50">
              Difficulty
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['easy', 'medium', 'hard'] as const).map((level) => {
                const active = settings.difficulty === level;
                const preset = DIFFICULTY_PRESETS[level];
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => onSelectDifficulty(level)}
                    className={`cursor-pointer border py-1.5 text-center transition ${
                      active
                        ? 'border-[#ff5c16] bg-[#ff5c16]/20 text-white'
                        : 'border-white/15 bg-black/25 text-white/55 hover:border-white/35 hover:text-white'
                    }`}
                  >
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.16em]">
                      {preset.label}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full cursor-pointer border border-white/25 bg-[#ff5c16] py-3 font-display text-lg font-black uppercase tracking-[0.2em] text-white transition hover:bg-[#ff6e2e] disabled:cursor-wait disabled:opacity-60"
            >
              {isLoading ? 'Initializing Camera...' : 'Step On Court'}
            </button>
          </div>
        </form>
      </div>

      {/* Whisper-quiet bottom privacy line */}
      <div className="pointer-events-none flex justify-center text-[10px] font-medium uppercase tracking-[0.22em] text-white/45">
        Webcam hand tracking • local only
      </div>
    </div>
  );
}
