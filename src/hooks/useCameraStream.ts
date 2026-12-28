import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CameraErrorInfo,
  CameraFacing,
  CameraStatus,
  ExposureRange,
  RuntimeCapabilities,
  VideoInputDeviceInfo,
} from '../types/pipeline';

interface UseCameraStreamResult {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  facing: CameraFacing;
  activeDeviceId: string | null;
  activeDeviceLabel: string | null;
  devices: VideoInputDeviceInfo[];
  canSwitchCamera: boolean;
  error: CameraErrorInfo | null;
  resolution: { width: number; height: number };
  exposureRange: ExposureRange | null;
  exposureCompensation: number;
  setExposureCompensation: (ev: number) => Promise<void>;
  startCamera: (options?: { facing?: CameraFacing; deviceId?: string }) => Promise<void>;
  stopCamera: () => void;
  switchCamera: () => Promise<void>;
  clearError: () => void;
}

function mapCameraError(err: unknown): CameraErrorInfo {
  const name = err instanceof DOMException ? err.name : '';
  const rawMessage = err instanceof Error ? err.message : String(err);

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: 'permission-denied',
        title: 'Camera permission denied',
        message: 'Browser access to the camera was blocked or dismissed.',
        hint: 'Tap the lock/settings icon in your Chrome address bar, allow Camera permission, then press Start Camera again.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'device-not-found',
        title: 'No camera detected',
        message: 'This device did not expose a usable video input device.',
        hint: 'Confirm a camera is connected and not disabled by system privacy settings.',
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: 'device-busy',
        title: 'Camera is currently in use',
        message: 'Another app or browser tab may be holding the camera stream.',
        hint: 'Close other camera apps/tabs, wait a moment, and press Start Camera.',
      };
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: 'overconstrained',
        title: 'Requested camera mode unavailable',
        message: 'The selected camera or resolution constraints are not supported on this device.',
        hint: 'Try pressing Start Camera again to fall back to the default available camera.',
      };
    case 'SecurityError':
      return {
        code: 'insecure-context',
        title: 'Secure context required',
        message: 'The browser blocked camera access due to an insecure origin.',
        hint: 'Open ClearDrive AI over HTTPS (or localhost on desktop).',
      };
    default:
      return {
        code: 'unknown',
        title: 'Unable to start camera',
        message: rawMessage || 'An unexpected camera error occurred.',
        hint: 'Verify Chrome camera permissions and reload the page if the issue persists.',
      };
  }
}

export function useCameraStream(capabilities: RuntimeCapabilities): UseCameraStreamResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const statusRef = useRef<CameraStatus>('idle');
  const requestedFacingRef = useRef<CameraFacing>('environment');

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [activeDeviceLabel, setActiveDeviceLabel] = useState<string | null>(null);
  const [devices, setDevices] = useState<VideoInputDeviceInfo[]>([]);
  const [error, setError] = useState<CameraErrorInfo | null>(null);
  const [resolution, setResolution] = useState({ width: 0, height: 0 });
  const [exposureRange, setExposureRange] = useState<ExposureRange | null>(null);
  const [exposureCompensation, setExposureCompensationState] = useState(0);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const stopTracks = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      streamRef.current = null;
    }

    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }

    setResolution({ width: 0, height: 0 });
    setExposureRange(null);
    setExposureCompensationState(0);
  }, []);

  const refreshVideoDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${index + 1}`,
        }));
      setDevices(videoInputs);
      return videoInputs;
    } catch {
      return [];
    }
  }, []);

  const stopCamera = useCallback(() => {
    stopTracks();
    setActiveDeviceId(null);
    setActiveDeviceLabel(null);
    setStatus('idle');
    setError(null);
  }, [stopTracks]);

  const startCamera = useCallback(
    async (options?: { facing?: CameraFacing; deviceId?: string }) => {
      setError(null);

      if (!capabilities.isSecureContext) {
        setStatus('error');
        setError({
          code: 'insecure-context',
          title: 'HTTPS required for camera access',
          message:
            'Android Chrome disables camera APIs on non-HTTPS origins (such as http://192.168.x.x).',
          hint: 'Deploy to Vercel (HTTPS) or run `npm run dev:https` for local LAN testing.',
        });
        return;
      }

      if (!capabilities.hasMediaDevices || !capabilities.hasGetUserMedia) {
        setStatus('error');
        setError({
          code: 'unsupported-api',
          title: 'Camera API not supported',
          message: 'This browser does not expose `navigator.mediaDevices.getUserMedia`.',
          hint: 'Open this page in an up-to-date version of Google Chrome on Android or desktop.',
        });
        return;
      }

      const targetFacing: CameraFacing =
        options?.facing ?? requestedFacingRef.current ?? 'environment';
      requestedFacingRef.current = targetFacing;

      // Always release any existing stream before opening a new one (prevents NotReadableError on mobile).
      stopTracks();
      setStatus('requesting');

      const videoConstraints: MediaTrackConstraints = options?.deviceId
        ? {
            deviceId: { exact: options.deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: targetFacing === 'user' ? 'user' : 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints,
        });
      } catch (err) {
        // Fallback once without resolution constraints if exact constraint failed.
        if (
          err instanceof DOMException &&
          (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError') &&
          !options?.deviceId
        ) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: true,
            });
          } catch (fallbackErr) {
            setStatus('error');
            setError(mapCameraError(fallbackErr));
            return;
          }
        } else {
          setStatus('error');
          setError(mapCameraError(err));
          return;
        }
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        const settings = videoTrack.getSettings();
        const resolvedFacing: CameraFacing =
          settings.facingMode === 'user' || settings.facingMode === 'environment'
            ? settings.facingMode
            : targetFacing;

        setFacing(resolvedFacing);
        requestedFacingRef.current = resolvedFacing;
        setActiveDeviceId(settings.deviceId ?? null);
        setActiveDeviceLabel(videoTrack.label || null);

        // Probe optional Android Chrome hardware exposureCompensation (prevents headlight clipping)
        if (typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            exposureCompensation?: { min?: number; max?: number; step?: number };
          };
          const ec = caps.exposureCompensation;
          if (
            ec &&
            typeof ec.min === 'number' &&
            typeof ec.max === 'number' &&
            ec.max > ec.min
          ) {
            setExposureRange({
              min: ec.min,
              max: ec.max,
              step: typeof ec.step === 'number' && ec.step > 0 ? ec.step : 0.1,
            });
            const currentSettings = settings as MediaTrackSettings & {
              exposureCompensation?: number;
            };
            setExposureCompensationState(
              typeof currentSettings.exposureCompensation === 'number'
                ? currentSettings.exposureCompensation
                : 0,
            );
          } else {
            setExposureRange(null);
            setExposureCompensationState(0);
          }
        }

        videoTrack.onended = () => {
          if (statusRef.current === 'live') {
            stopTracks();
            setActiveDeviceId(null);
            setActiveDeviceLabel(null);
            setStatus('error');
            setError({
              code: 'unknown',
              title: 'Camera stream ended',
              message: 'The active camera track stopped unexpectedly.',
              hint: 'Check if another app claimed the camera, then press Start Camera.',
            });
          }
        };
      }

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        try {
          await video.play();
        } catch (playErr) {
          stopTracks();
          setStatus('error');
          setError({
            code: 'playback-failed',
            title: 'Video playback failed',
            message:
              playErr instanceof Error
                ? playErr.message
                : 'The browser prevented inline video playback.',
            hint: 'Tap Start Camera again to trigger playback from a direct user gesture.',
          });
          return;
        }

        setResolution({
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
        });
      }

      setStatus('live');
      await refreshVideoDevices();
    },
    [capabilities, refreshVideoDevices, stopTracks],
  );

  const switchCamera = useCallback(async () => {
    if (statusRef.current !== 'live' && statusRef.current !== 'requesting') return;

    const currentDevices = devices.length > 0 ? devices : await refreshVideoDevices();
    if (currentDevices.length >= 2) {
      const idx = currentDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = currentDevices[(idx + 1) % currentDevices.length];
      await startCamera({ deviceId: nextDevice.deviceId });
      return;
    }

    const nextFacing: CameraFacing = facing === 'environment' ? 'user' : 'environment';
    await startCamera({ facing: nextFacing });
  }, [activeDeviceId, devices, facing, refreshVideoDevices, startCamera]);

  const clearError = useCallback(() => {
    setError(null);
    if (statusRef.current === 'error') {
      setStatus('idle');
    }
  }, []);

  // Stop camera automatically when tab/page enters background or unmounts.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && (statusRef.current === 'live' || statusRef.current === 'requesting')) {
        stopTracks();
        setActiveDeviceId(null);
        setActiveDeviceLabel(null);
        setStatus('paused-background');
      }
    };

    const handlePageHide = () => {
      stopTracks();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      stopTracks();
    };
  }, [stopTracks]);

  const setExposureCompensation = useCallback(async (ev: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    setExposureCompensationState(ev);
    try {
      await track.applyConstraints({
        advanced: [{ exposureCompensation: ev } as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore constraint rejection on devices that advertise capability but disallow live change.
    }
  }, []);

  const canSwitchCamera = devices.length >= 2 || status === 'live';

  return {
    videoRef,
    status,
    facing,
    activeDeviceId,
    activeDeviceLabel,
    devices,
    canSwitchCamera,
    error,
    resolution,
    exposureRange,
    exposureCompensation,
    setExposureCompensation,
    startCamera,
    stopCamera,
    switchCamera,
    clearError,
  };
}
