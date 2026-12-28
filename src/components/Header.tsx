import { Eye, Radio } from 'lucide-react';
import type { CameraFacing, CameraStatus } from '../types/pipeline';

interface HeaderProps {
  status: CameraStatus;
  facing: CameraFacing;
}

const STATUS_META: Record<
  CameraStatus,
  { label: string; dotClass: string; pillClass: string }
> = {
  idle: {
    label: 'Standby',
    dotClass: 'bg-slate-400',
    pillClass: 'border-slate-700/80 bg-slate-900/80 text-slate-300',
  },
  requesting: {
    label: 'Requesting',
    dotClass: 'bg-amber-400 animate-pulse',
    pillClass: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  },
  live: {
    label: 'Camera Live',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse',
    pillClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  },
  'paused-background': {
    label: 'Paused',
    dotClass: 'bg-sky-400',
    pillClass: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  },
  error: {
    label: 'Error',
    dotClass: 'bg-rose-400',
    pillClass: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  },
};

export function Header({ status, facing }: HeaderProps) {
  const meta = STATUS_META[status];
  const facingLabel =
    status === 'live'
      ? facing === 'environment'
        ? 'REAR'
        : facing === 'user'
          ? 'FRONT'
          : 'CAM'
      : null;

  return (
    <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-[#05080f]/85 backdrop-blur-xl">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-gradient-to-br from-sky-500/20 to-slate-900 shadow-inner">
            <Eye className="h-5 w-5 text-sky-400" strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-semibold tracking-tight text-slate-50 sm:text-lg">
                ClearDrive AI
              </h1>
              <span className="hidden rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-amber-300 sm:inline-flex">
                Prototype
              </span>
            </div>
            <p className="truncate text-[11px] text-slate-400 sm:text-xs">
              Real-Time Road Visibility Enhancement
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {facingLabel && (
            <span className="hidden items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-slate-300 sm:inline-flex">
              <Radio className="h-3 w-3 text-sky-400" />
              {facingLabel}
            </span>
          )}
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${meta.pillClass}`}
            aria-live="polite"
          >
            <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
            <span>{meta.label}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
