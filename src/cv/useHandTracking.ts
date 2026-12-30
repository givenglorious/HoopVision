import { useCallback, useEffect, useRef, useState } from 'react';
import { BodyTracker, NEUTRAL_BODY_POSE, type BodyGyroPose } from './BodyTracker';
import { CalibrationManager, DEFAULT_CALIBRATION } from './CalibrationManager';
import { HandTracker } from './HandTracker';
import type {
  CalibrationProfile,
  HandTrackingFrame,
  TrackerStatus,
  WebcamError,
  WebcamStatus,
} from './types';
import { WebcamService } from './WebcamService';

export interface UseHandTrackingResult {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  webcamStatus: WebcamStatus;
  webcamError: WebcamError | null;
  trackerStatus: TrackerStatus;
  trackerError: string | null;
  latestFrameRef: React.MutableRefObject<HandTrackingFrame | null>;
  latestBodyPoseRef: React.MutableRefObject<BodyGyroPose>;
  bodyTracked: boolean;
  uiFrame: HandTrackingFrame | null;
  calibration: CalibrationProfile;
  calibrationManager: CalibrationManager;
  setMirrorCamera: (mirror: boolean) => void;
  recenterBodyGyro: () => void;
  startCameraAndTracking: () => Promise<boolean>;
  stopCameraAndTracking: () => void;
  captureCalibration: () => boolean;
  resetCalibration: () => void;
}

export function useHandTracking(
  pauseDuringFlightRef?: React.MutableRefObject<boolean>,
): UseHandTrackingResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamServiceRef = useRef<WebcamService | null>(null);
  const handTrackerRef = useRef<HandTracker | null>(null);
  const bodyTrackerRef = useRef<BodyTracker | null>(null);
  const calibrationManagerRef = useRef<CalibrationManager>(new CalibrationManager());

  const latestFrameRef = useRef<HandTrackingFrame | null>(null);
  const latestBodyPoseRef = useRef<BodyGyroPose>({ ...NEUTRAL_BODY_POSE });
  const rafRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef<number>(0);

  const [webcamStatus, setWebcamStatus] = useState<WebcamStatus>('idle');
  const [webcamError, setWebcamError] = useState<WebcamError | null>(null);
  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus>('idle');
  const [trackerError, setTrackerError] = useState<string | null>(null);
  const [uiFrame, setUiFrame] = useState<HandTrackingFrame | null>(null);
  const [bodyTracked, setBodyTracked] = useState<boolean>(false);
  const [calibration, setCalibration] = useState<CalibrationProfile>(DEFAULT_CALIBRATION);

  if (!webcamServiceRef.current) {
    webcamServiceRef.current = new WebcamService();
  }
  if (!handTrackerRef.current) {
    handTrackerRef.current = new HandTracker();
  }
  if (!bodyTrackerRef.current) {
    bodyTrackerRef.current = new BodyTracker();
  }

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopCameraAndTracking = useCallback(() => {
    stopLoop();
    webcamServiceRef.current?.stop();
    latestFrameRef.current = null;
    setWebcamStatus('idle');
    setUiFrame(null);
  }, [stopLoop]);

  const startLoop = useCallback(() => {
    stopLoop();
    let lastHeadRunMs = 0;
    const tick = (nowMs: number) => {
      // Skip heavy main-thread MediaPipe inference while basketball is flying/orbiting the rim
      // so ball flight, ribbon arc, rim rattling, and swishes run at a locked silky 60fps!
      if (pauseDuringFlightRef?.current) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      const video = videoRef.current;
      const tracker = handTrackerRef.current;
      const bodyTracker = bodyTrackerRef.current;
      if (video && tracker && tracker.getStatus() === 'ready') {
        const frame = tracker.detect(video, nowMs);
        if (frame) {
          latestFrameRef.current = frame;
        }
        // Head gyro is only active while dribbling/free (not holding both hands to shoot),
        // so skip FaceLandmarker completely during two-hand aim/shoot for maximum shooting FPS!
        const twoHandsLocked = (latestFrameRef.current?.handCount ?? 0) === 2;
        const headDue = nowMs - lastHeadRunMs >= 100;
        if (bodyTracker && bodyTracker.getIsReady() && !twoHandsLocked && (!frame || headDue)) {
          lastHeadRunMs = nowMs;
          latestBodyPoseRef.current = bodyTracker.detect(video, nowMs);
        }

        if (nowMs - lastUiSyncRef.current >= 220) {
          lastUiSyncRef.current = nowMs;
          const cur = latestFrameRef.current;
          if (cur) {
            setUiFrame((prev) =>
              prev &&
              prev.handCount === cur.handCount &&
              Boolean(prev.left) === Boolean(cur.left) &&
              Boolean(prev.right) === Boolean(cur.right)
                ? prev
                : cur,
            );
          }
          const nextDetected = latestBodyPoseRef.current.detected;
          setBodyTracked((prev) => (prev === nextDetected ? prev : nextDetected));
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopLoop, pauseDuringFlightRef]);

  const startCameraAndTracking = useCallback(async (): Promise<boolean> => {
    const video = videoRef.current;
    const webcam = webcamServiceRef.current;
    const tracker = handTrackerRef.current;

    if (!video || !webcam || !tracker) return false;

    setWebcamError(null);
    setTrackerError(null);
    setWebcamStatus('requesting');

    try {
      await webcam.start(video);
      setWebcamStatus('active');
    } catch (err) {
      setWebcamStatus('error');
      setWebcamError(err as WebcamError);
      return false;
    }

    try {
      if (tracker.getStatus() !== 'ready') {
        setTrackerStatus('loading_model');
        await tracker.initialize();
      }
      setTrackerStatus('ready');
      // Initialize lightweight shoulder/body pose tracker in parallel (non-blocking)
      void bodyTrackerRef.current?.initialize();
      startLoop();
      return true;
    } catch (err) {
      setTrackerStatus('error');
      setTrackerError(
        err instanceof Error ? err.message : 'Failed to initialize MediaPipe hand tracking.',
      );
      return false;
    }
  }, [startLoop]);

  const captureCalibration = useCallback((): boolean => {
    const frame = latestFrameRef.current;
    if (!frame) return false;
    const captured = calibrationManagerRef.current.captureFromFrame(frame);
    if (!captured) return false;
    bodyTrackerRef.current?.recenter();
    setCalibration(captured);
    return true;
  }, []);

  const resetCalibration = useCallback(() => {
    calibrationManagerRef.current.reset();
    bodyTrackerRef.current?.recenter();
    setCalibration(calibrationManagerRef.current.getProfile());
  }, []);

  const setMirrorCamera = useCallback((mirror: boolean) => {
    handTrackerRef.current?.setMirrorX(mirror);
    bodyTrackerRef.current?.setMirrorX(mirror);
  }, []);

  const recenterBodyGyro = useCallback(() => {
    bodyTrackerRef.current?.recenter();
  }, []);

  useEffect(() => {
    return () => {
      stopLoop();
      webcamServiceRef.current?.stop();
      handTrackerRef.current?.dispose();
      bodyTrackerRef.current?.dispose();
    };
  }, [stopLoop]);

  return {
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
    calibrationManager: calibrationManagerRef.current,
    setMirrorCamera,
    recenterBodyGyro,
    startCameraAndTracking,
    stopCameraAndTracking,
    captureCalibration,
    resetCalibration,
  };
}
