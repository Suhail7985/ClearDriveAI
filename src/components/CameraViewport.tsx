import { useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronsLeftRight,
  Loader2,
  RefreshCw,
  Video,
} from 'lucide-react';
import type {
  ActiveBackendLabel,
  CameraFacing,
  CameraStatus,
  EnhancementMode,
  PipelineMetrics,
  ViewMode,
} from '../types/pipeline';

interface CameraViewportProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  status: CameraStatus;
  facing: CameraFacing;
  activeDeviceLabel: string | null;
  viewMode: ViewMode;
  enhancementMode: EnhancementMode;
  activeBackend: ActiveBackendLabel;
  metrics: PipelineMetrics;
  canSwitchCamera: boolean;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onSwitchCamera: () => void;
}

const MODE_LABELS: Record<EnhancementMode, string> = {
  auto: 'Auto',
  headlight: 'Headlight',
  fog: 'Fog',
  combined: 'Combined',
};

export function CameraViewport({
  videoRef,
  canvasRef,
  status,
  facing,
  activeDeviceLabel,
  viewMode,
  enhancementMode,
  activeBackend,
  metrics,
  canSwitchCamera,
  onStartCamera,
  onStopCamera,
  onSwitchCamera,
}: CameraViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [splitPct, setSplitPct] = useState(50);

  const isLive = status === 'live';
  const isRequesting = status === 'requesting';
  const isSplit = isLive && viewMode === 'split' && !metrics.fallbackActive;
  const showFullCanvas = isLive && viewMode === 'enhanced' && !metrics.fallbackActive;
  const showVideo = isLive && (viewMode === 'original' || isSplit || metrics.fallbackActive);
  const mirrorFeed = isLive && facing === 'user';

  const updateSplitFromClientX = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(5, Math.min(95, raw)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSplit) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || !isSplit) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <section aria-label="Live camera preview" className="space-y-3">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative flex min-h-[340px] h-[52svh] max-h-[600px] w-full select-none items-center justify-center overflow-hidden rounded-2xl border border-slate-800/90 bg-[#02050a] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.85)] sm:min-h-[420px] ${
          isSplit ? 'cursor-ew-resize touch-none' : ''
        }`}
      >
        {/* Actual live HTMLVideoElement stream (always mounted for ref stability) */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ${
            showVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${mirrorFeed ? '-scale-x-100' : ''}`}
        />

        {/* Processed Canvas (WebGL2 GPU shaders or Web Worker CV fallback) */}
        <canvas
          ref={canvasRef}
          style={isSplit ? { clipPath: `inset(0 0 0 ${splitPct}%)` } : undefined}
          className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-150 ${
            showFullCanvas || isSplit ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${mirrorFeed && activeBackend !== 'WebGL2 GPU Shaders' ? '-scale-x-100' : ''}`}
        />

        {/* Draggable Split-Screen Comparison Divider */}
        {isSplit && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-sky-400/90 shadow-[0_0_12px_rgba(56,189,248,0.85)]"
              style={{ left: `${splitPct}%` }}
            >
              <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300 bg-slate-950/90 text-sky-300 shadow-lg">
                <ChevronsLeftRight className="h-4 w-4" />
              </div>
            </div>
            <span className="pointer-events-none absolute bottom-12 left-3 z-10 rounded-md border border-slate-500/40 bg-black/65 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-200 backdrop-blur-md">
              Original
            </span>
            <span className="pointer-events-none absolute bottom-12 right-3 z-10 rounded-md border border-sky-400/50 bg-sky-950/75 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-200 backdrop-blur-md">
              Enhanced
            </span>
          </>
        )}

        {/* Subtle automotive viewport corner guides (pure UI framing, NOT fake detections) */}
        {isLive && (
          <div className="pointer-events-none absolute inset-3 sm:inset-4">
            <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-md border-l-2 border-t-2 border-sky-400/50" />
            <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-md border-r-2 border-t-2 border-sky-400/50" />
            <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-md border-b-2 border-l-2 border-sky-400/50" />
            <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-md border-b-2 border-r-2 border-sky-400/50" />
          </div>
        )}

        {/* Top HUD overlay badges when live */}
        {isLive && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/35 to-transparent p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-black/60 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-emerald-300 backdrop-blur-md">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                LIVE
              </span>
              <span
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur-md ${
                  viewMode === 'original'
                    ? 'border-slate-500/50 bg-black/60 text-slate-200'
                    : 'border-sky-400/45 bg-sky-950/65 text-sky-200'
                }`}
              >
                {viewMode === 'original'
                  ? 'Original Feed'
                  : viewMode === 'split'
                    ? `Split · ${MODE_LABELS[enhancementMode]}`
                    : `Enhanced · ${MODE_LABELS[enhancementMode]}`}
              </span>
            </div>

            <div className="font-mono-num flex items-center gap-2 rounded-full border border-slate-700/80 bg-black/60 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md">
              <span>{metrics.fps !== null ? `${metrics.fps.toFixed(1)} FPS` : '— FPS'}</span>
              <span className="text-slate-600">|</span>
              <span>
                {metrics.width > 0 && metrics.height > 0
                  ? `${metrics.width}×${metrics.height}`
                  : '—'}
              </span>
            </div>
          </div>
        )}

        {/* Bottom HUD note when live */}
        {isLive && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-end justify-between gap-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-3 sm:p-4">
            <p className="truncate text-[11px] text-slate-300/90">
              {activeDeviceLabel
                ? activeDeviceLabel
                : facing === 'environment'
                  ? 'Rear camera stream'
                  : facing === 'user'
                    ? 'Front camera stream'
                    : 'Active camera stream'}
            </p>
            {viewMode !== 'original' && (
              <span className="rounded-md border border-sky-400/40 bg-sky-950/75 px-2 py-0.5 text-[10px] font-medium text-sky-200 backdrop-blur-md">
                {metrics.fallbackActive ? 'Fallback: Original video' : activeBackend}
              </span>
            )}
          </div>
        )}

        {/* Empty / Standby / Requesting state */}
        {!isLive && (
          <div className="relative z-10 flex max-w-sm flex-col items-center px-6 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-700/80 bg-slate-900/90 shadow-lg">
              {isRequesting ? (
                <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
              ) : (
                <Video className="h-8 w-8 text-slate-400" />
              )}
            </div>
            <h2 className="text-base font-semibold text-slate-100 sm:text-lg">
              {isRequesting
                ? 'Requesting camera access…'
                : status === 'paused-background'
                  ? 'Camera paused'
                  : 'Live preview standby'}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400 sm:text-sm">
              {isRequesting
                ? 'Approve the Chrome camera prompt to start your live rear camera feed.'
                : 'Permission is requested only after you press Start Camera. No video leaves your device.'}
            </p>
          </div>
        )}
      </div>

      {/* Primary camera action controls (large touch targets for mobile) */}
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center">
        <button
          type="button"
          onClick={onStartCamera}
          disabled={isLive || isRequesting}
          className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 shadow-[0_8px_24px_-8px_rgba(14,165,233,0.7)] transition hover:bg-sky-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 disabled:shadow-none"
        >
          {isRequesting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Camera className="h-4 w-4" />
          )}
          <span>{isRequesting ? 'Starting…' : 'Start Camera'}</span>
        </button>

        <button
          type="button"
          onClick={onStopCamera}
          disabled={!isLive && !isRequesting}
          className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/25 active:scale-[0.99] disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900/60 disabled:text-slate-500"
        >
          <CameraOff className="h-4 w-4" />
          <span>Stop Camera</span>
        </button>

        <button
          type="button"
          onClick={onSwitchCamera}
          disabled={!isLive || !canSwitchCamera}
          className="col-span-2 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-700/90 bg-slate-900/85 px-4 py-3 text-sm font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-[0.99] disabled:cursor-not-allowed disabled:border-slate-800/80 disabled:bg-slate-900/40 disabled:text-slate-600 sm:flex-none"
          title="Switch between rear and front cameras where supported"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Switch Camera</span>
        </button>
      </div>
    </section>
  );
}
