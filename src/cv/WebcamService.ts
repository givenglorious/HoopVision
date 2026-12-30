import type { WebcamError, WebcamStatus } from './types';

export interface WebcamStartResult {
  stream: MediaStream;
  width: number;
  height: number;
}

export function mapMediaError(err: unknown): WebcamError {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      code: 'UNSUPPORTED',
      message: 'Camera API is unavailable in this browser or context.',
      hint: 'Use a modern Chromium/Firefox/Safari browser over HTTPS or localhost.',
    };
  }

  const domErr = err as { name?: string; message?: string };
  const name = domErr?.name ?? '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Webcam permission was denied.',
      hint: 'Allow camera access in your browser address bar, then click Retry Camera.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'NO_CAMERA',
      message: 'No webcam was detected on this device.',
      hint: 'Connect a webcam and ensure it is enabled in your operating system privacy settings.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      code: 'CAMERA_IN_USE',
      message: 'Your webcam is currently busy or locked by another application.',
      hint: 'Close other apps using the camera (Zoom, Teams, OBS, browser tabs) and retry.',
    };
  }

  return {
    code: 'UNKNOWN',
    message: domErr?.message || 'Unable to initialize the webcam.',
    hint: 'Check your camera connection and browser permissions, then try again.',
  };
}

export class WebcamService {
  private stream: MediaStream | null = null;
  private status: WebcamStatus = 'idle';
  private lastError: WebcamError | null = null;

  public getStatus(): WebcamStatus {
    return this.status;
  }

  public getLastError(): WebcamError | null {
    return this.lastError;
  }

  public getStream(): MediaStream | null {
    return this.stream;
  }

  public async start(videoElement: HTMLVideoElement): Promise<WebcamStartResult> {
    this.stop();
    this.status = 'requesting';
    this.lastError = null;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const mapped = mapMediaError(null);
      this.status = 'error';
      this.lastError = mapped;
      throw mapped;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            // Native 4:3 full-FOV 320x240 (4x fewer pixels uploaded to GPU than 640x480,
            // while still sharper than MediaPipe's internal 224x224 landmark network!)
            width: { ideal: 320 },
            height: { ideal: 240 },
            frameRate: { ideal: 30, max: 30 },
          },
          audio: false,
        });
      } catch (constraintErr) {
        const name = (constraintErr as { name?: string })?.name;
        if (name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw constraintErr;
        }
      }

      this.stream = stream;
      videoElement.srcObject = stream;
      videoElement.muted = true;
      videoElement.playsInline = true;

      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error('Video stream failed to load metadata.'));
        };
        const cleanup = () => {
          videoElement.removeEventListener('loadedmetadata', onLoaded);
          videoElement.removeEventListener('error', onErr);
        };
        if (videoElement.readyState >= 1) {
          resolve();
          return;
        }
        videoElement.addEventListener('loadedmetadata', onLoaded);
        videoElement.addEventListener('error', onErr);
      });

      await videoElement.play();
      this.status = 'active';

      return {
        stream,
        width: videoElement.videoWidth || 640,
        height: videoElement.videoHeight || 480,
      };
    } catch (err) {
      this.stop();
      const mapped = mapMediaError(err);
      this.status = 'error';
      this.lastError = mapped;
      throw mapped;
    }
  }

  public stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.status = 'idle';
  }
}
