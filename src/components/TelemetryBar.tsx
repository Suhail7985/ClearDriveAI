import { Activity, Cpu, Gauge, Timer } from 'lucide-react';
import type {
  ActiveBackendLabel,
  PipelineMetrics,
  RuntimeCapabilities,
} from '../types/pipeline';

interface TelemetryBarProps {
  metrics: PipelineMetrics;
  activeBackend: ActiveBackendLabel;
  capabilities: RuntimeCapabilities;
  isLive: boolean;
}

export function TelemetryBar({
  metrics,
  activeBackend,
  capabilities,
  isLive,
}: TelemetryBarProps) {
  const accelerationStatus = capabilities.hasWebGPU
    ? 'WebGPU API detected'
    : capabilities.hasWebAssembly
      ? 'WASM ready (no WebGPU)'
      : 'CPU only';

  const items = [
    {
      label: 'Measured FPS',
      value: isLive && metrics.fps !== null ? metrics.fps.toFixed(1) : '—',
      sub: isLive
        ? `Scheduler: ${metrics.scheduler === 'none' ? '—' : metrics.scheduler}`
        : 'Waiting for stream',
      icon: Gauge,
      accent: isLive && metrics.fps !== null ? 'text-emerald-300' : 'text-slate-400',
    },
    {
      label: 'Frame Latency',
      value:
        isLive && metrics.processingLatencyMs !== null
          ? `${metrics.processingLatencyMs.toFixed(2)} ms`
          : '—',
      sub:
        isLive && metrics.frameIntervalMs !== null
          ? `Interval: ${metrics.frameIntervalMs.toFixed(1)} ms`
          : 'No frames yet',
      icon: Timer,
      accent:
        isLive && metrics.processingLatencyMs !== null ? 'text-sky-300' : 'text-slate-400',
    },
    {
      label: 'Active Backend',
      value: activeBackend,
      sub: accelerationStatus,
      icon: Cpu,
      accent: isLive ? 'text-slate-100' : 'text-slate-400',
      compactValue: true,
    },
    {
      label: 'Queue / Drops',
      value: isLive ? `${metrics.droppedFrames}` : '—',
      sub:
        metrics.width > 0 && metrics.height > 0
          ? `${metrics.width}×${metrics.height} px`
          : 'Bounded (max 1)',
      icon: Activity,
      accent:
        isLive && metrics.droppedFrames > 0 ? 'text-amber-300' : isLive ? 'text-slate-200' : 'text-slate-400',
    },
  ];

  return (
    <section aria-label="Performance metrics and processing backend">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="rounded-xl border border-slate-800/85 bg-slate-950/70 p-3.5 backdrop-blur-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  {item.label}
                </span>
                <Icon className="h-3.5 w-3.5 text-slate-500" />
              </div>
              <p
                className={`font-mono-num mt-1.5 truncate font-semibold ${
                  item.compactValue ? 'text-xs sm:text-sm' : 'text-lg sm:text-xl'
                } ${item.accent}`}
              >
                {item.value}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-slate-500">{item.sub}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
