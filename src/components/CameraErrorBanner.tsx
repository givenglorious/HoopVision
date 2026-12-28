import { AlertTriangle, Camera, RefreshCw } from 'lucide-react';
import type { WebcamError } from '../cv/types';

interface CameraErrorBannerProps {
  webcamError: WebcamError | null;
  trackerError: string | null;
  onRetry: () => void;
}

export function CameraErrorBanner({
  webcamError,
  trackerError,
  onRetry,
}: CameraErrorBannerProps) {
  if (!webcamError && !trackerError) return null;

  const title = webcamError ? webcamError.message : 'Hand Tracking Model Error';
  const hint = webcamError
    ? webcamError.hint
    : trackerError || 'Ensure network access to load MediaPipe vision assets and retry.';

  return (
    <div className="fixed inset-x-0 top-3 z-50 mx-auto max-w-lg px-4">
      <div className="rounded-2xl border border-red-500/40 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-md">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-500/20 text-red-400">
            {webcamError ? <Camera className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />}
          </div>
          <div className="flex-1">
            <h3 className="text-base font-bold text-white">{title}</h3>
            <p className="mt-1 text-sm text-slate-300">{hint}</p>
            {webcamError?.code === 'PERMISSION_DENIED' && (
              <p className="mt-2 text-xs text-slate-400">
                HOOPVISION processes your webcam locally for hand tracking only — your face and body are never displayed or recorded.
              </p>
            )}
            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-orange-400"
              >
                <RefreshCw className="h-4 w-4" />
                Retry Camera
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
