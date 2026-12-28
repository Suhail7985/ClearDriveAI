import { CheckCircle2, CircleDashed, Clock } from 'lucide-react';
import type { CameraStatus } from '../types/pipeline';

interface PipelineStatusStripProps {
  status: CameraStatus;
}

export function PipelineStatusStrip({ status }: PipelineStatusStripProps) {
  const isLive = status === 'live';

  const stages = [
    {
      label: 'Rear Camera',
      detail: isLive ? 'Streaming live' : 'Standby',
      state: isLive ? 'active' : 'ready',
    },
    {
      label: 'Frame Scheduler',
      detail: isLive ? 'rVFC / rAF active' : 'Bounded queue (max 1)',
      state: isLive ? 'active' : 'ready',
    },
    {
      label: 'Classical CV',
      detail: isLive ? 'Web Worker active' : 'Ready (on-device)',
      state: isLive ? 'active' : 'ready',
    },
    {
      label: 'ONNX Runtime',
      detail: 'Phase 6 (interfaces only)',
      state: 'planned',
    },
  ] as const;

  return (
    <section
      aria-label="Processing pipeline status"
      className="rounded-2xl border border-slate-800/85 bg-slate-950/55 p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Pipeline Status
        </h2>
        <span className="text-[11px] text-slate-500">Local on-device only</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stages.map((stage) => {
          const isActive = stage.state === 'active';
          const isReady = stage.state === 'ready';
          return (
            <div
              key={stage.label}
              className={`rounded-xl border px-3 py-2.5 ${
                isActive
                  ? 'border-emerald-500/35 bg-emerald-950/20'
                  : isReady
                    ? 'border-sky-500/25 bg-slate-900/60'
                    : 'border-slate-800/80 bg-[#070b14]/70'
              }`}
            >
              <div className="flex items-center gap-1.5">
                {isActive ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : isReady ? (
                  <Clock className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                ) : (
                  <CircleDashed className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                <span className="truncate text-xs font-medium text-slate-200">{stage.label}</span>
              </div>
              <p className="mt-1 truncate text-[11px] text-slate-400">{stage.detail}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
