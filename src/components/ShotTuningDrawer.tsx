import { Compass, FlipHorizontal2, Hand, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  DEFAULT_PLAYER_SETTINGS,
  DIFFICULTY_PRESETS,
  type PlayerSettings,
  type ShotDifficulty,
} from '../game/PlayerSettings';

interface ShotTuningDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  settings: PlayerSettings;
  hasHardwareGyro: boolean;
  bodyTracked: boolean;
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
  onEnableGyroWithPermission: () => void;
  onRecenterGyro: () => void;
}

export function ShotTuningDrawer({
  isOpen,
  onClose,
  settings,
  hasHardwareGyro,
  bodyTracked,
  onUpdateSettings,
  onEnableGyroWithPermission,
  onRecenterGyro,
}: ShotTuningDrawerProps) {
  if (!isOpen) return null;

  const difficulties: ShotDifficulty[] = ['arcade', 'pro', 'simulation'];

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-[2px]">
      <div
        className="flex h-full w-full max-w-sm flex-col border-l border-white/12 bg-[#0b0f18]/96 text-white shadow-2xl backdrop-blur-xl"
        role="dialog"
        aria-label="Shot Tuning & Controls"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-[#ff5c16]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-white">
              Shot Tuning
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Close tuning drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* 1. Dominant Shooting Hand Lock */}
          <section>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Hand className="h-3.5 w-3.5 text-[#ff5c16]" />
                Shooting Hand
              </label>
              <span className="text-[11px] text-slate-400">Guide hand locked</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(['Right', 'Left'] as const).map((side) => {
                const active = settings.shootingHand === side;
                return (
                  <button
                    key={side}
                    type="button"
                    onClick={() => onUpdateSettings({ shootingHand: side })}
                    className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      active
                        ? 'border-[#ff5c16] bg-[#ff5c16]/18 text-white'
                        : 'border-white/10 bg-white/[0.03] text-slate-400 hover:bg-white/[0.07]'
                    }`}
                  >
                    {side} Hand
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
              Only your shooting hand triggers shots — moving your guide hand will not accidentally shoot.
            </p>
          </section>

          {/* 2. Power Control Mode */}
          <section>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Power Control Mode
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onUpdateSettings({ powerMode: 'velocity' })}
                className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition ${
                  settings.powerMode === 'velocity'
                    ? 'border-[#ff5c16] bg-[#ff5c16]/18 text-white'
                    : 'border-white/10 bg-white/[0.03] text-slate-400 hover:bg-white/[0.07]'
                }`}
              >
                <div className="text-xs font-bold">Natural Flick</div>
                <div className="mt-0.5 text-[10px] opacity-80">Flick speed = power</div>
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ powerMode: 'charge' })}
                className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition ${
                  settings.powerMode === 'charge'
                    ? 'border-emerald-400 bg-emerald-500/18 text-white'
                    : 'border-white/10 bg-white/[0.03] text-slate-400 hover:bg-white/[0.07]'
                }`}
              >
                <div className="text-xs font-bold">Rhythm Meter</div>
                <div className="mt-0.5 text-[10px] opacity-80">Shoot on green bar</div>
              </button>
            </div>
          </section>

          {/* 3. Sweet-Spot Difficulty Preset */}
          <section>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Power Forgiveness
            </label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {difficulties.map((key) => {
                const preset = DIFFICULTY_PRESETS[key];
                const active = settings.difficulty === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onUpdateSettings({ difficulty: key })}
                    className={`cursor-pointer rounded-xl border px-2 py-2 text-center transition ${
                      active
                        ? 'border-[#ff5c16] bg-[#ff5c16]/18 text-white'
                        : 'border-white/10 bg-white/[0.03] text-slate-400 hover:bg-white/[0.07]'
                    }`}
                  >
                    <div className="text-xs font-extrabold">{preset.label}</div>
                    <div className="mt-0.5 font-mono text-[10px] opacity-80">
                      {Math.round(preset.sweetSpotMin * 100)}–{Math.round(preset.sweetSpotMax * 100)}%
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              {DIFFICULTY_PRESETS[settings.difficulty].description}
            </p>
          </section>

          {/* 4. Shot Sensitivity Slider */}
          <section>
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-300">
                Shot Sensitivity
              </span>
              <span className="font-mono font-bold text-[#ff7b3a]">
                {Math.round(settings.shotSensitivity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.65}
              max={1.35}
              step={0.05}
              value={settings.shotSensitivity}
              onChange={(e) =>
                onUpdateSettings({ shotSensitivity: Number.parseFloat(e.target.value) })
              }
              className="hv-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-500">
              <span>Heavier flick</span>
              <span>Lighter / easier</span>
            </div>
          </section>

          {/* 5. Aim Sensitivity Slider */}
          <section>
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-300">
                Aim Sensitivity
              </span>
              <span className="font-mono font-bold text-sky-300">
                {Math.round(settings.aimSensitivity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={1.4}
              step={0.05}
              value={settings.aimSensitivity}
              onChange={(e) =>
                onUpdateSettings({ aimSensitivity: Number.parseFloat(e.target.value) })
              }
              className="hv-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-500">
              <span>Ultra-steady</span>
              <span>Snappy</span>
            </div>
          </section>

          {/* 6. First-Person Gyro & Camera Mirror */}
          <section className="space-y-2.5 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <Compass className="h-4 w-4 text-emerald-400" />
                <div>
                  <div className="text-xs font-bold text-white">Head Gyro</div>
                  <div className="text-[10px] text-slate-400">
                    {bodyTracked
                      ? 'Active while dribbling • Auto-focus on shoot'
                      : hasHardwareGyro
                        ? 'Hardware gyro on dribble • Auto-focus on shoot'
                        : 'Head gyro on dribble • Auto-focus on shoot'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!settings.gyroEnabled) {
                    onEnableGyroWithPermission();
                  } else {
                    onUpdateSettings({ gyroEnabled: false });
                  }
                }}
                className={`cursor-pointer rounded-lg px-3 py-1 text-[11px] font-bold transition ${
                  settings.gyroEnabled
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : 'bg-white/10 text-slate-400'
                }`}
              >
                {settings.gyroEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {settings.gyroEnabled && (
              <button
                type="button"
                onClick={onRecenterGyro}
                className="w-full cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10"
              >
                Recenter Head &amp; Gyro
              </button>
            )}

            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <FlipHorizontal2 className="h-4 w-4 text-sky-400" />
                <div>
                  <div className="text-xs font-bold text-white">Camera Mirror</div>
                  <div className="text-[10px] text-slate-400">Natural selfie L/R mapping</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateSettings({ mirrorCamera: !settings.mirrorCamera })}
                className={`cursor-pointer rounded-lg px-3 py-1 text-[11px] font-bold transition ${
                  settings.mirrorCamera
                    ? 'bg-sky-500/25 text-sky-300'
                    : 'bg-white/10 text-slate-400'
                }`}
              >
                {settings.mirrorCamera ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3.5">
          <button
            type="button"
            onClick={() => onUpdateSettings({ ...DEFAULT_PLAYER_SETTINGS })}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-xl bg-[#ff5c16] px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-white transition hover:bg-[#ff7033]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
