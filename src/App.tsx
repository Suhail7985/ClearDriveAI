import { useEffect, useMemo, useRef, useState } from 'react';
import { CameraViewport } from './components/CameraViewport';
import { ControlPanel } from './components/ControlPanel';
import { Header } from './components/Header';
import { PipelineStatusStrip } from './components/PipelineStatusStrip';
import { SafetyDisclaimer } from './components/SafetyDisclaimer';
import { StatusBanner } from './components/StatusBanner';
import { TelemetryBar } from './components/TelemetryBar';
import { useCameraStream } from './hooks/useCameraStream';
import { detectRuntimeCapabilities } from './pipeline/capabilities';
import { startFrameScheduler } from './pipeline/frameScheduler';
import type {
  ActiveBackendLabel,
  PipelineMetrics,
  ProcessingConfig,
  ViewMode,
} from './types/pipeline';

const INITIAL_METRICS: PipelineMetrics = {
  fps: null,
  frameIntervalMs: null,
  processingLatencyMs: null,
  width: 0,
  height: 0,
  scheduler: 'none',
  droppedFrames: 0,
  fallbackActive: false,
};

const INITIAL_CONFIG: ProcessingConfig = {
  mode: 'auto',
  masterIntensity: 50,
  glareSuppression: 60,
  fogContrast: 50,
  lowLightBoost: 40,
};

export default function App() {
  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);
  const camera = useCameraStream(capabilities);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewModeRef = useRef<ViewMode>('original');

  const [viewMode, setViewMode] = useState<ViewMode>('original');
  const [config, setConfig] = useState<ProcessingConfig>(INITIAL_CONFIG);
  const [metrics, setMetrics] = useState<PipelineMetrics>(INITIAL_METRICS);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  // Real frame scheduling loop tied directly to the active HTMLVideoElement stream.
  useEffect(() => {
    const video = camera.videoRef.current;
    if (camera.status !== 'live' || !video) {
      setMetrics(INITIAL_METRICS);
      return;
    }

    const stopScheduler = startFrameScheduler({
      video,
      onFrame: (el) => {
        if (viewModeRef.current !== 'enhanced') return;

        const canvas = canvasRef.current;
        if (!canvas || el.videoWidth === 0 || el.videoHeight === 0) return;

        if (canvas.width !== el.videoWidth || canvas.height !== el.videoHeight) {
          canvas.width = el.videoWidth;
          canvas.height = el.videoHeight;
        }

        const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
        if (!ctx) {
          throw new Error('2D canvas rendering context unavailable');
        }

        // Phase 3 pass-through draw: verifies Canvas + bounded frame scheduler pipeline
        // before Phase 5 OpenCV.js operations are enabled.
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      },
      onMetrics: (sample) => {
        const currentVideo = camera.videoRef.current;
        setMetrics({
          fps: sample.fps,
          frameIntervalMs: sample.frameIntervalMs,
          processingLatencyMs: sample.processingLatencyMs,
          width: currentVideo?.videoWidth ?? 0,
          height: currentVideo?.videoHeight ?? 0,
          scheduler: sample.scheduler,
          droppedFrames: sample.droppedFrames,
          fallbackActive: sample.fallbackActive,
        });
      },
      onError: () => {
        setMetrics((prev) => ({ ...prev, fallbackActive: true }));
      },
    });

    return () => {
      stopScheduler();
    };
  }, [camera.status, camera.videoRef]);

  const activeBackend: ActiveBackendLabel =
    camera.status !== 'live'
      ? 'Inactive'
      : viewMode === 'enhanced' && !metrics.fallbackActive
        ? 'Canvas 2D (Pass-through)'
        : 'Video Pass-through';

  return (
    <div className="safe-pb flex min-h-[100svh] flex-col">
      <Header status={camera.status} facing={camera.facing} />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-4 sm:gap-5 sm:px-6 sm:py-6">
        <StatusBanner
          status={camera.status}
          error={camera.error}
          isSecureContext={capabilities.isSecureContext}
          onDismissError={camera.clearError}
        />

        <CameraViewport
          videoRef={camera.videoRef}
          canvasRef={canvasRef}
          status={camera.status}
          facing={camera.facing}
          activeDeviceLabel={camera.activeDeviceLabel}
          viewMode={viewMode}
          enhancementMode={config.mode}
          metrics={metrics}
          canSwitchCamera={camera.canSwitchCamera}
          onStartCamera={() => void camera.startCamera()}
          onStopCamera={camera.stopCamera}
          onSwitchCamera={() => void camera.switchCamera()}
        />

        <TelemetryBar
          metrics={metrics}
          activeBackend={activeBackend}
          capabilities={capabilities}
          isLive={camera.status === 'live'}
        />

        <ControlPanel
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          config={config}
          onConfigChange={setConfig}
        />

        <PipelineStatusStrip status={camera.status} />

        <SafetyDisclaimer />
      </main>
    </div>
  );
}
