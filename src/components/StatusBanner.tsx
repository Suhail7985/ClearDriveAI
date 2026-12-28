import { AlertTriangle, Info, ShieldAlert, X } from 'lucide-react';
import type { CameraErrorInfo, CameraStatus } from '../types/pipeline';

interface StatusBannerProps {
  status: CameraStatus;
  error: CameraErrorInfo | null;
  isSecureContext: boolean;
  onDismissError: () => void;
}

export function StatusBanner({
  status,
  error,
  isSecureContext,
  onDismissError,
}: StatusBannerProps) {
  return (
    <div className="space-y-2.5">
      {!isSecureContext && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-sm text-amber-100"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-amber-200">Insecure origin detected (non-HTTPS)</p>
            <p className="text-xs leading-relaxed text-amber-100/85">
              Android Chrome requires <code className="rounded bg-amber-900/60 px-1">https://</code>{' '}
              (or <code className="rounded bg-amber-900/60 px-1">localhost</code>) to access the rear
              camera. Use Vercel HTTPS or <code className="rounded bg-amber-900/60 px-1">npm run dev:https</code>{' '}
              for phone testing.
            </p>
          </div>
        </div>
      )}

      {status === 'paused-background' && !error && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-sky-500/35 bg-sky-950/30 px-4 py-3 text-sm text-sky-100"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-400" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium text-sky-200">Camera released while app was in background</p>
            <p className="text-xs text-sky-100/80">
              All camera tracks were stopped to save battery and respect privacy. Press{' '}
              <span className="font-semibold text-white">Start Camera</span> to resume.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/45 bg-rose-950/35 px-4 py-3 text-sm text-rose-100"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-rose-200">{error.title}</p>
              <p className="text-xs leading-relaxed text-rose-100/90">{error.message}</p>
              <p className="text-xs leading-relaxed text-rose-200/75">{error.hint}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="rounded-lg p-1 text-rose-300 transition hover:bg-rose-900/50 hover:text-white"
            aria-label="Dismiss error"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
