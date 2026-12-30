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

const PHONE_CAMERA_RE =
  /phone\s*link|link\s*to\s*windows|iphone|ipad|android|galaxy|pixel|xiaomi|redmi|oppo|vivo|realme|oneplus|samsung|droidcam|iriun|camo|epoccam|continuity|mobile|handphone|smartphone|obs\s*virtual|snap\s*camera|virtual\s*cam/i;

const LAPTOP_CAMERA_RE =
  /integrated|built-?in|internal|truevision|wide\s*vision|easycamera|hd\s*(user|webcam|camera)|usb\s*video|webcam|facetime|chicony|realtek|bison|sunplus|quanta|lenovo|asus|acer|dell|msi/i;

/**
 * Picks the laptop's built-in/wired webcam over Windows Phone Link / DroidCam / iPhone virtual cameras.
 * Returns null when device labels are not yet exposed or only phone cameras are present.
 */
export function selectLaptopCameraDeviceId(
  devices: ReadonlyArray<{ kind: string; deviceId: string; label: string }>,
): string | null {
  const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId && d.label.trim());
  if (cameras.length === 0) return null;

  let bestId: string | null = null;
  let bestScore = -Infinity;

  for (const cam of cameras) {
    const label = cam.label.trim();
    if (PHONE_CAMERA_RE.test(label)) continue;
    const score = LAPTOP_CAMERA_RE.test(label) ? 50 : 10;
    if (score > bestScore) {
      bestScore = score;
      bestId = cam.deviceId;
    }
  }

  return bestId;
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

  private async requestVideoStream(deviceId?: string | null): Promise<MediaStream> {
    const baseVideo: MediaTrackConstraints = {
      // Native 4:3 full-FOV 320x240 (4x fewer pixels uploaded to GPU than 640x480,
      // while still sharper than MediaPipe's internal 224x224 landmark network!)
      width: { ideal: 320 },
      height: { ideal: 240 },
      frameRate: { ideal: 30, max: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
    };

    try {
      return await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: false });
    } catch (constraintErr) {
      const name = (constraintErr as { name?: string })?.name;
      if (name === 'OverconstrainedError') {
        return navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId } } : true,
          audio: false,
        });
      }
      throw constraintErr;
    }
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
      // 1. If device labels are already unlocked, directly target the laptop webcam (skip phone/virtual cams!)
      let preferredId: string | null = null;
      if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const preDevices = await navigator.mediaDevices.enumerateDevices();
        preferredId = selectLaptopCameraDeviceId(preDevices);
      }

      let stream = await this.requestVideoStream(preferredId);

      // 2. After permission unlocks labels, if OS defaulted to a phone/virtual camera (e.g. Phone Link / DroidCam)
      //    while a real laptop camera exists, immediately switch to the laptop camera!
      if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const activeTrack = stream.getVideoTracks()[0];
        const activeLabel = activeTrack?.label ?? '';
        const activeId = activeTrack?.getSettings?.().deviceId ?? null;
        const postDevices = await navigator.mediaDevices.enumerateDevices();
        const laptopId = selectLaptopCameraDeviceId(postDevices);

        if (laptopId && laptopId !== activeId && (!preferredId || PHONE_CAMERA_RE.test(activeLabel))) {
          for (const t of stream.getTracks()) t.stop();
          stream = await this.requestVideoStream(laptopId);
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
