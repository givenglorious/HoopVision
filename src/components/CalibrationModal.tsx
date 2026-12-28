import { useEffect, useState } from 'react';
import { CheckCircle2, Crosshair, FlipHorizontal2, Hand, RotateCcw, X } from 'lucide-react';
import type {
  CalibrationProfile,
  HandTrackingFrame,
  TrackerStatus,
  WebcamStatus,
} from '../cv/types';
import { HandTrackerPreview } from './HandTrackerPreview';

interface CalibrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: () => void;
  webcamStatus: WebcamStatus;
  trackerStatus: TrackerStatus;
  uiFrame: HandTrackingFrame | null;
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  calibration: CalibrationProfile;
  mirrorCamera: boolean;
  onToggleMirrorCamera: () => void;
  onCaptureCalibration: () => boolean;
  onResetCalibration: () => void;
  onStartCamera: () => Promise<boolean>;
}

export function CalibrationModal({
  isOpen,
  onClose,
  onComplete,
  webcamStatus,
  trackerStatus,
  uiFrame,
  latestFrameRef,
  calibration,
  mirrorCamera,
  onToggleMirrorCamera,
  onCaptureCalibration,
  onResetCalibration,
  onStartCamera,
}: CalibrationModalProps) {
  const [holdProgress, setHoldProgress] = useState(0);
  const [justCalibrated, setJustCalibrated] = useState(false);

  const bothHandsDetected = (uiFrame?.handCount ?? 0) === 2;

  useEffect(() => {
    if (!isOpen) {
      setHoldProgress(0);
      setJustCalibrated(false);
      return;
    }
    if (webcamStatus === 'idle') {
      void onStartCamera();
    }
  }, [isOpen, webcamStatus, onStartCamera]);

  // Steady two-hand auto-calibration timer (1.5 seconds of holding both hands up)
  useEffect(() => {
    if (!isOpen || !bothHandsDetected || justCalibrated) {
      setHoldProgress(0);
      return;
    }

    const start = performance.now();
    const durationMs = 1500;
    const interval = window.setInterval(() => {
      const elapsed = performance.now() - start;
      const pct = Math.min(1, elapsed / durationMs);
      setHoldProgress(pct);
      if (pct >= 1) {
        window.clearInterval(interval);
        const ok = onCaptureCalibration();
        if (ok) {
          setJustCalibrated(true);
        }
      }
    }, 50);

    return () => window.clearInterval(interval);
  }, [isOpen, bothHandsDetected, justCalibrated, onCaptureCalibration]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md">
      <div className="relative w-full max-w-2xl rounded-3xl border border-white/15 bg-slate-900/95 p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 cursor-pointer rounded-full p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
          aria-label="Close calibration"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-500/20 text-orange-400">
            <Crosshair className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-white">
              Camera &amp; Hand Calibration
            </h2>
            <p className="text-sm text-slate-400">
              Hold both hands up in front of your chest as if holding a basketball.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-[1.25fr_1fr]">
          <div className="flex flex-col items-center">
            <HandTrackerPreview
              latestFrameRef={latestFrameRef}
              calibration={calibration}
              width={340}
              height={230}
              className="w-full max-w-[340px]"
              showCalibrationZone
            />
            <p className="mt-2.5 text-center text-xs text-slate-400">
              Privacy-first skeleton view: only your 21-point hand landmarks are rendered.
            </p>
          </div>

          <div className="flex flex-col justify-between space-y-4">
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-slate-950/70 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Webcam</span>
                <span
                  className={`font-semibold ${
                    webcamStatus === 'active'
                      ? 'text-emerald-400'
                      : webcamStatus === 'error'
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }`}
                >
                  {webcamStatus === 'active'
                    ? 'Connected'
                    : webcamStatus === 'requesting'
                      ? 'Requesting...'
                      : webcamStatus === 'error'
                        ? 'Error'
                        : 'Starting...'}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">MediaPipe AI</span>
                <span
                  className={`font-semibold ${
                    trackerStatus === 'ready'
                      ? 'text-emerald-400'
                      : trackerStatus === 'error'
                        ? 'text-red-400'
                        : 'text-amber-400'
                  }`}
                >
                  {trackerStatus === 'ready'
                    ? 'Active'
                    : trackerStatus === 'loading_model'
                      ? 'Loading model...'
                      : trackerStatus === 'error'
                        ? 'Failed'
                        : 'Standby'}
                </span>
              </div>

              <div className="my-2 h-px bg-white/10" />

              <div className="grid grid-cols-2 gap-2">
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    uiFrame?.left
                      ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                      : 'border-white/10 bg-white/5 text-slate-500'
                  }`}
                >
                  <Hand className="h-4 w-4" />
                  Left Hand
                </div>
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    uiFrame?.right
                      ? 'border-orange-400/40 bg-orange-500/15 text-orange-300'
                      : 'border-white/10 bg-white/5 text-slate-500'
                  }`}
                >
                  <Hand className="h-4 w-4 scale-x-[-1]" />
                  Right Hand
                </div>
              </div>

              {/* Hold-steady auto-calibration progress bar */}
              <div className="pt-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    {justCalibrated
                      ? 'Calibration locked!'
                      : bothHandsDetected
                        ? 'Hold steady to auto-calibrate...'
                        : 'Waiting for both hands...'}
                  </span>
                  <span>{Math.round((justCalibrated ? 1 : holdProgress) * 100)}%</span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-100 ${
                      justCalibrated ? 'bg-emerald-400' : 'bg-orange-500'
                    }`}
                    style={{ width: `${(justCalibrated ? 1 : holdProgress) * 100}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!bothHandsDetected}
                onClick={() => {
                  if (onCaptureCalibration()) {
                    setJustCalibrated(true);
                  }
                }}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CheckCircle2 className="h-4 w-4" />
                Capture Holding Position Now
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onToggleMirrorCamera}
                  className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
                  title="Flip Left/Right camera orientation"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5 text-sky-400" />
                  {mirrorCamera ? 'Mirror: ON' : 'Mirror: OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onResetCalibration();
                    setJustCalibrated(false);
                  }}
                  className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
              <button
                type="button"
                onClick={onComplete}
                className="flex w-full cursor-pointer items-center justify-center rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
              >
                {calibration.isCalibrated ? 'Ready to Shoot →' : 'Continue →'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
