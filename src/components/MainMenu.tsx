import type { CalibrationProfile, TrackerStatus, WebcamStatus } from '../cv/types';
import type { PlayerSettings } from '../game/PlayerSettings';

interface MainMenuProps {
  bestScore: number;
  webcamStatus: WebcamStatus;
  trackerStatus: TrackerStatus;
  calibration: CalibrationProfile;
  settings: PlayerSettings;
  onPlay: () => void;
  onOpenCalibration: () => void;
  onOpenTuning: () => void;
}

/**
 * Pure minimalist title overlay — zero boxed cards, zero badges, zero clutter.
 * Lets the live HDR 3D arena breathe across 100% of the viewport; tap anywhere to play.
 */
export function MainMenu({
  bestScore,
  webcamStatus,
  trackerStatus,
  calibration,
  onPlay,
  onOpenCalibration,
  onOpenTuning,
}: MainMenuProps) {
  const isLoading = webcamStatus === 'requesting' || trackerStatus === 'loading_model';

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Tap anywhere to play HOOPVISION"
      onClick={() => {
        if (!isLoading) onPlay();
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !isLoading) {
          e.preventDefault();
          onPlay();
        }
      }}
      className="fixed inset-0 z-30 flex cursor-pointer flex-col justify-between bg-gradient-to-b from-black/35 via-transparent to-black/50 p-6 sm:p-10"
    >
      {/* Top hairline meta bar — bare text only */}
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.26em] text-white/75">
        <span>BEST {String(bestScore).padStart(2, '0')}</span>
        <div
          className="flex items-center gap-6"
          onClick={(e) => e.stopPropagation()}
        >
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

      {/* Center monumental bare typography floating directly over the live court */}
      <div className="pointer-events-none flex flex-col items-center text-center">
        <h1 className="font-display text-7xl font-black uppercase tracking-[0.06em] text-white drop-shadow-[0_6px_32px_rgba(0,0,0,0.75)] sm:text-9xl">
          HOOP<span className="text-[#ff5c16]">VISION</span>
        </h1>
        <p className="mt-4 animate-pulse text-xs font-bold uppercase tracking-[0.42em] text-white/90 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)] sm:text-sm">
          {isLoading ? 'INITIALIZING CAMERA...' : 'TAP TO PLAY'}
        </p>
      </div>

      {/* Whisper-quiet bottom privacy line */}
      <div className="pointer-events-none flex justify-center text-[10px] font-medium uppercase tracking-[0.22em] text-white/45">
        Webcam hand tracking • local only
      </div>
    </div>
  );
}
