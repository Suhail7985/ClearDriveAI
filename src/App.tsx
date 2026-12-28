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
import { analyzeLuminance, estimateAirlight } from './pipeline/cv/analyze';
import { startFrameScheduler } from './pipeline/frameScheduler';
import { WebGL2Enhancer } from './pipeline/gl/webglEnhancer';
import type {
  ActiveBackendLabel,
  PipelineMetrics,
  ProcessingConfig,
  ViewMode,
  VisibilityAnalysis,
} from './types/pipeline';
import type { VisionWorkerRequest, VisionWorkerResponse } from './workers/vision.worker';

const MAX_WORKER_WIDTH = 640;
const ANALYSIS_SAMPLE_WIDTH = 160;
const ANALYSIS_EVERY_N_FRAMES = 6;
const EMA_ALPHA = 0.18;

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
  mode: 'combined',
  masterIntensity: 80,
  glareSuppression: 85,
  fogContrast: 80,
  lowLightBoost: 55,
};

function computeTargetWeights(config: ProcessingConfig, analysis: VisibilityAnalysis | null) {
  const master = Math.max(0, Math.min(1, config.masterIntensity / 100));
  switch (config.mode) {
    case 'headlight':
      return { glare: master * (config.glareSuppression / 100), fog: 0, lowLight: 0 };
    case 'fog':
      return { glare: 0, fog: master * (config.fogContrast / 100), lowLight: 0 };
    case 'combined':
      return {
        glare: master * (config.glareSuppression / 100),
        fog: master * (config.fogContrast / 100),
        lowLight: master * (config.lowLightBoost / 100),
      };
    case 'auto': {
      const a = analysis ?? {
        meanLuminance: 90,
        brightRegionRatio: 0.05,
        shadowRegionRatio: 0.3,
        estimatedContrast: 42,
      };
      // Responsive adaptive scaling (avoids crippling effects to <10%)
      const brightFactor = Math.max(0.5, Math.min(1, 0.45 + a.brightRegionRatio * 7));
      const lowContrastFactor = Math.max(
        0.45,
        Math.min(1, (78 - a.estimatedContrast) / 42),
      );
      const darkFactor = Math.max(0.35, Math.min(1, (130 - a.meanLuminance) / 85));
      return {
        glare: master * (config.glareSuppression / 100) * brightFactor,
        fog: master * (config.fogContrast / 100) * lowContrastFactor,
        lowLight: master * (config.lowLightBoost / 100) * darkFactor,
      };
    }
  }
}

export default function App() {
  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);
  const camera = useCameraStream(capabilities);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<WebGL2Enhancer | null>(null);
  const glFailedRef = useRef(false);

  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef(false);
  const workerDroppedRef = useRef(0);
  const lastWorkerMsRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  const frameCountRef = useRef(0);

  const analysisRef = useRef<VisibilityAnalysis | null>(null);
  const airlightRef = useRef<[number, number, number]>([0.85, 0.87, 0.9]);
  const emaWeightsRef = useRef({ glare: 0.5, fog: 0.5, lowLight: 0.35 });

  const viewModeRef = useRef<ViewMode>('enhanced');
  const configRef = useRef<ProcessingConfig>(INITIAL_CONFIG);
  const facingRef = useRef(camera.facing);

  const [viewMode, setViewMode] = useState<ViewMode>('enhanced');
  const [config, setConfig] = useState<ProcessingConfig>(INITIAL_CONFIG);
  const [metrics, setMetrics] = useState<PipelineMetrics>(INITIAL_METRICS);
  const [analysis, setAnalysis] = useState<VisibilityAnalysis | null>(null);
  const [appliedWeights, setAppliedWeights] = useState<{
    glare: number;
    fog: number;
    lowLight: number;
  } | null>(null);
  const [usingWebGL2, setUsingWebGL2] = useState(capabilities.hasWebGL2);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    facingRef.current = camera.facing;
  }, [camera.facing]);

  // Initialize WebGL2 GPU shader enhancer lazily when canvas mounts; fallback to Worker CV if unavailable.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !capabilities.hasWebGL2 || glFailedRef.current) return;

    try {
      const enhancer = new WebGL2Enhancer(canvas);
      glRef.current = enhancer;
      setUsingWebGL2(true);
      return () => {
        enhancer.dispose();
        glRef.current = null;
      };
    } catch {
      glFailedRef.current = true;
      setUsingWebGL2(false);
    }
  }, [capabilities.hasWebGL2]);

  // Create/clean up off-main-thread classical CV Web Worker (fallback when WebGL2 is unavailable).
  useEffect(() => {
    if (usingWebGL2 || !capabilities.hasWebWorker) return;

    const worker = new Worker(new URL('./workers/vision.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
      workerBusyRef.current = false;
      const msg = event.data;
      lastWorkerMsRef.current = msg.processingMs;
      analysisRef.current = msg.analysis;
      emaWeightsRef.current = msg.appliedWeights;

      if (msg.error || !msg.quality.valid) {
        setMetrics((prev) => ({ ...prev, fallbackActive: true }));
        return;
      }

      if (viewModeRef.current === 'original') return;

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
  }, [capabilities.hasWebWorker, usingWebGL2]);

  // Real frame scheduling loop tied directly to the active HTMLVideoElement stream.
  useEffect(() => {
    const video = camera.videoRef.current;
    if (camera.status !== 'live' || !video) {
      workerBusyRef.current = false;
      workerDroppedRef.current = 0;
      lastWorkerMsRef.current = null;
      frameCountRef.current = 0;
      setAnalysis(null);
      setMetrics(INITIAL_METRICS);
      return;
    }

    const stopScheduler = startFrameScheduler({
      video,
      onFrame: (el) => {
        if (viewModeRef.current === 'original') return;
        if (el.videoWidth === 0 || el.videoHeight === 0) return;

        frameCountRef.current += 1;

        // Primary path: WebGL2 GPU spatial shaders (zero getImageData roundtrip)
        const glEnhancer = glRef.current;
        if (glEnhancer && !glFailedRef.current) {
          // Sample a tiny 160px frame every N frames for real luminance stats & Auto mode
          if (frameCountRef.current % ANALYSIS_EVERY_N_FRAMES === 1) {
            const scale = Math.min(1, ANALYSIS_SAMPLE_WIDTH / el.videoWidth);
            const aw = Math.max(1, Math.round(el.videoWidth * scale));
            const ah = Math.max(1, Math.round(el.videoHeight * scale));
            if (!analysisCanvasRef.current) {
              analysisCanvasRef.current = document.createElement('canvas');
            }
            const ac = analysisCanvasRef.current;
            if (ac.width !== aw || ac.height !== ah) {
              ac.width = aw;
              ac.height = ah;
            }
            const actx = ac.getContext('2d', { willReadFrequently: true, alpha: false });
            if (actx) {
              actx.drawImage(el, 0, 0, aw, ah);
              const img = actx.getImageData(0, 0, aw, ah);
              analysisRef.current = analyzeLuminance(img.data, 2);
              const est = estimateAirlight(img.data, aw, ah);
              const prevA = airlightRef.current;
              airlightRef.current = [
                prevA[0] + (est[0] - prevA[0]) * 0.2,
                prevA[1] + (est[1] - prevA[1]) * 0.2,
                prevA[2] + (est[2] - prevA[2]) * 0.2,
              ];
            }
          }

          const target = computeTargetWeights(configRef.current, analysisRef.current);
          const cur = emaWeightsRef.current;
          cur.glare += (target.glare - cur.glare) * EMA_ALPHA;
          cur.fog += (target.fog - cur.fog) * EMA_ALPHA;
          cur.lowLight += (target.lowLight - cur.lowLight) * EMA_ALPHA;

          glEnhancer.render(
            el,
            {
              glare: cur.glare,
              fog: cur.fog,
              lowLight: cur.lowLight,
              airlight: airlightRef.current,
            },
            facingRef.current === 'user',
          );
          return;
        }

        // Fallback path: Off-main-thread Classical CV Web Worker
        const worker = workerRef.current;
        if (!worker) return;

        if (workerBusyRef.current) {
          workerDroppedRef.current += 1;
          return;
        }

        const scale = Math.min(1, MAX_WORKER_WIDTH / el.videoWidth);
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
        if (!captureCtx) throw new Error('Capture 2D context unavailable');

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
        if (analysisRef.current) {
          setAnalysis(analysisRef.current);
        }
        setAppliedWeights({ ...emaWeightsRef.current });
        setMetrics({
          fps: sample.fps,
          frameIntervalMs: sample.frameIntervalMs,
          processingLatencyMs:
            !usingWebGL2 &&
            viewModeRef.current !== 'original' &&
            lastWorkerMsRef.current !== null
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
  }, [camera.status, camera.videoRef, usingWebGL2]);

  const activeBackend: ActiveBackendLabel =
    camera.status !== 'live'
      ? 'Inactive'
      : viewMode === 'original' || metrics.fallbackActive
        ? 'Video Pass-through'
        : usingWebGL2
          ? 'WebGL2 GPU Shaders'
          : capabilities.hasWebWorker
            ? 'Classical CV (Web Worker)'
            : 'Canvas 2D (Pass-through)';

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
          activeBackend={activeBackend}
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
          analysis={analysis}
          appliedWeights={viewMode !== 'original' ? appliedWeights : null}
        />

        <ControlPanel
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          config={config}
          onConfigChange={setConfig}
          exposureRange={camera.exposureRange}
          exposureCompensation={camera.exposureCompensation}
          onExposureChange={(ev) => void camera.setExposureCompensation(ev)}
        />

        <PipelineStatusStrip status={camera.status} />

        <SafetyDisclaimer />
      </main>
    </div>
  );
}
