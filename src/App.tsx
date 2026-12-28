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
import type { VisionWorkerRequest, VisionWorkerResponse } from './workers/vision.worker';

const MAX_PROCESSING_WIDTH = 640;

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
  masterIntensity: 65,
  glareSuppression: 65,
  fogContrast: 55,
  lowLightBoost: 45,
};

export default function App() {
  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);
  const camera = useCameraStream(capabilities);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef(false);
  const workerDroppedRef = useRef(0);
  const lastWorkerMsRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  const viewModeRef = useRef<ViewMode>('enhanced');
  const configRef = useRef<ProcessingConfig>(INITIAL_CONFIG);

  const [viewMode, setViewMode] = useState<ViewMode>('enhanced');
  const [config, setConfig] = useState<ProcessingConfig>(INITIAL_CONFIG);
  const [metrics, setMetrics] = useState<PipelineMetrics>(INITIAL_METRICS);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  // Create/clean up off-main-thread classical CV Web Worker.
  useEffect(() => {
    if (!capabilities.hasWebWorker) return;

    const worker = new Worker(new URL('./workers/vision.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
      workerBusyRef.current = false;
      const msg = event.data;
      lastWorkerMsRef.current = msg.processingMs;

      if (msg.error || !msg.quality.valid) {
        setMetrics((prev) => ({ ...prev, fallbackActive: true }));
        return;
      }

      if (viewModeRef.current !== 'enhanced') return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      if (canvas.width !== msg.width || canvas.height !== msg.height) {
        canvas.width = msg.width;
        canvas.height = msg.height;
      }

      const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
      if (!ctx) return;

      const output = new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height);
      ctx.putImageData(output, 0, 0);
    };

    worker.onerror = () => {
      workerBusyRef.current = false;
      setMetrics((prev) => ({ ...prev, fallbackActive: true }));
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
      workerBusyRef.current = false;
    };
  }, [capabilities.hasWebWorker]);

  // Real frame scheduling loop tied directly to the active HTMLVideoElement stream.
  useEffect(() => {
    const video = camera.videoRef.current;
    if (camera.status !== 'live' || !video) {
      workerBusyRef.current = false;
      workerDroppedRef.current = 0;
      lastWorkerMsRef.current = null;
      setMetrics(INITIAL_METRICS);
      return;
    }

    const stopScheduler = startFrameScheduler({
      video,
      onFrame: (el) => {
        if (viewModeRef.current !== 'enhanced') return;
        if (el.videoWidth === 0 || el.videoHeight === 0) return;

        const worker = workerRef.current;
        if (!worker) {
          // Fallback to direct Canvas 2D pass-through if Web Workers are unsupported.
          const canvas = canvasRef.current;
          if (!canvas) return;
          if (canvas.width !== el.videoWidth || canvas.height !== el.videoHeight) {
            canvas.width = el.videoWidth;
            canvas.height = el.videoHeight;
          }
          const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
          if (!ctx) throw new Error('2D canvas rendering context unavailable');
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
          return;
        }

        // Bounded queue: skip frame if worker is still processing the previous one.
        if (workerBusyRef.current) {
          workerDroppedRef.current += 1;
          return;
        }

        const scale = Math.min(1, MAX_PROCESSING_WIDTH / el.videoWidth);
        const targetW = Math.max(1, Math.round(el.videoWidth * scale));
        const targetH = Math.max(1, Math.round(el.videoHeight * scale));

        if (!captureCanvasRef.current) {
          captureCanvasRef.current = document.createElement('canvas');
        }
        const captureCanvas = captureCanvasRef.current;
        if (captureCanvas.width !== targetW || captureCanvas.height !== targetH) {
          captureCanvas.width = targetW;
          captureCanvas.height = targetH;
        }

        const captureCtx = captureCanvas.getContext('2d', {
          willReadFrequently: true,
          alpha: false,
        });
        if (!captureCtx) {
          throw new Error('Capture 2D context unavailable');
        }

        captureCtx.drawImage(el, 0, 0, targetW, targetH);
        const frame = captureCtx.getImageData(0, 0, targetW, targetH);

        workerBusyRef.current = true;
        requestIdRef.current += 1;

        const request: VisionWorkerRequest = {
          id: requestIdRef.current,
          width: targetW,
          height: targetH,
          buffer: frame.data.buffer,
          config: configRef.current,
        };

        worker.postMessage(request, [frame.data.buffer]);
      },
      onMetrics: (sample) => {
        const currentVideo = camera.videoRef.current;
        setMetrics({
          fps: sample.fps,
          frameIntervalMs: sample.frameIntervalMs,
          processingLatencyMs:
            viewModeRef.current === 'enhanced' && lastWorkerMsRef.current !== null
              ? lastWorkerMsRef.current
              : sample.processingLatencyMs,
          width: currentVideo?.videoWidth ?? 0,
          height: currentVideo?.videoHeight ?? 0,
          scheduler: sample.scheduler,
          droppedFrames: sample.droppedFrames + workerDroppedRef.current,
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
        ? capabilities.hasWebWorker
          ? 'Classical CV (Web Worker)'
          : 'Canvas 2D (Pass-through)'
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
