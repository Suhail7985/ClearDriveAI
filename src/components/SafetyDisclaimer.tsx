import { ShieldAlert } from 'lucide-react';

export function SafetyDisclaimer() {
  return (
    <footer
      aria-label="Experimental safety disclaimer"
      className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div className="space-y-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Experimental Research Prototype — Safety Notice
          </h2>
          <p className="text-xs leading-relaxed text-amber-100/80">
            ClearDrive AI is <strong className="text-amber-100">not a certified driving aid</strong>.
            Do not test or interact with this app while driving. Evaluate strictly with a stationary
            device or controlled road footage. Processed video cannot replace direct vision and
            cannot restore saturated pixels or see through dense fog.
          </p>
        </div>
      </div>
    </footer>
  );
}
