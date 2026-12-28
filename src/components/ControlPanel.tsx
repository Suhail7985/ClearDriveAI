import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CloudFog,
  Layers,
  SlidersHorizontal,
  Sparkles,
  SunMedium,
} from 'lucide-react';
import type {
  EnhancementMode,
  ExposureRange,
  ProcessingConfig,
  ViewMode,
} from '../types/pipeline';

interface ControlPanelProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  config: ProcessingConfig;
  onConfigChange: (next: ProcessingConfig) => void;
  exposureRange: ExposureRange | null;
  exposureCompensation: number;
  onExposureChange: (ev: number) => void;
}

const ENHANCEMENT_MODES: Array<{
  id: EnhancementMode;
  label: string;
  description: string;
  icon: typeof Sparkles;
}> = [
  {
    id: 'auto',
    label: 'Auto',
    description:
      'Adaptive controller using luminance & contrast stats (activates in Phase 5 CV).',
    icon: Sparkles,
  },
  {
    id: 'headlight',
    label: 'Headlight',
    description:
      'Experimental bright-region compression. Does not semantically classify headlights.',
    icon: SunMedium,
  },
  {
    id: 'fog',
    label: 'Fog',
    description:
      'Experimental local contrast stretch for haze. Cannot remove dense fog or recover lost detail.',
    icon: CloudFog,
  },
  {
    id: 'combined',
    label: 'Combined',
    description:
      'Applies glare compression, contrast stretch, and controlled dark-region boost together.',
    icon: Layers,
  },
];

function SliderRow({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={id} className="font-medium text-slate-300">
          {label}
        </label>
        <span className="font-mono-num text-sky-300">{value}%</span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--slider-fill': `${value}%` } as React.CSSProperties}
        className="cd-slider"
      />
    </div>
  );
}

export function ControlPanel({
  viewMode,
  onViewModeChange,
  config,
  onConfigChange,
  exposureRange,
  exposureCompensation,
  onExposureChange,
}: ControlPanelProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const selectedModeMeta = ENHANCEMENT_MODES.find((m) => m.id === config.mode);

  const exposurePct = exposureRange
    ? ((exposureCompensation - exposureRange.min) / (exposureRange.max - exposureRange.min)) * 100
    : 50;

  return (
    <section
      aria-label="Viewing and enhancement controls"
      className="space-y-4 rounded-2xl border border-slate-800/85 bg-slate-950/70 p-4 backdrop-blur-sm sm:p-5"
    >
      {/* View mode toggle: Original | Split | Enhanced */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Viewing Mode</h2>
          <p className="text-xs text-slate-400">
            Drag the divider in Split mode to compare Original vs Enhanced on the same frame.
          </p>
        </div>

        <div
          role="group"
          aria-label="Viewing mode"
          className="grid grid-cols-3 rounded-xl border border-slate-800 bg-[#070b14] p-1 sm:w-72"
        >
          <button
            type="button"
            onClick={() => onViewModeChange('original')}
            className={`min-h-[40px] rounded-lg px-2.5 text-xs font-semibold transition ${
              viewMode === 'original'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Original
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('split')}
            className={`min-h-[40px] rounded-lg px-2.5 text-xs font-semibold transition ${
              viewMode === 'split'
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Split
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('enhanced')}
            className={`min-h-[40px] rounded-lg px-2.5 text-xs font-semibold transition ${
              viewMode === 'enhanced'
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Enhanced
          </button>
        </div>
      </div>

      <div className="border-t border-slate-800/80" />

      {/* Enhancement Mode selector: Auto, Headlight, Fog, Combined */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-100">Processing Mode</h2>
          <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300">
            Live CV Active
          </span>
        </div>

        <div
          role="group"
          aria-label="Processing mode"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {ENHANCEMENT_MODES.map((mode) => {
            const Icon = mode.icon;
            const active = config.mode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onConfigChange({ ...config, mode: mode.id })}
                className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                  active
                    ? 'border-sky-400/60 bg-sky-500/15 text-sky-100 shadow-[inset_0_0_20px_rgba(14,165,233,0.12)]'
                    : 'border-slate-800 bg-[#070b14] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-sky-400' : 'text-slate-500'}`} />
                <span>{mode.label}</span>
              </button>
            );
          })}
        </div>

        {selectedModeMeta && (
          <p className="text-xs leading-relaxed text-slate-400">{selectedModeMeta.description}</p>
        )}
      </div>

      <div className="border-t border-slate-800/80" />

      {/* Intensity Controls */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">Enhancement Intensity</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-sky-300 transition hover:bg-sky-500/10"
          >
            <span>{showAdvanced ? 'Hide modules' : 'Module tuning'}</span>
            {showAdvanced ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <SliderRow
          id="master-intensity"
          label="Master Strength"
          value={config.masterIntensity}
          onChange={(masterIntensity) => onConfigChange({ ...config, masterIntensity })}
        />

        {showAdvanced && (
          <div className="space-y-3 rounded-xl border border-slate-800/80 bg-[#070b14]/90 p-3.5">
            <div className="grid gap-3 sm:grid-cols-3">
              <SliderRow
                id="glare-intensity"
                label="Glare Halo Compression"
                value={config.glareSuppression}
                onChange={(glareSuppression) => onConfigChange({ ...config, glareSuppression })}
              />
              <SliderRow
                id="fog-intensity"
                label="Fog Local Contrast"
                value={config.fogContrast}
                onChange={(fogContrast) => onConfigChange({ ...config, fogContrast })}
              />
              <SliderRow
                id="lowlight-intensity"
                label="Low-Light Lift"
                value={config.lowLightBoost}
                onChange={(lowLightBoost) => onConfigChange({ ...config, lowLightBoost })}
              />
            </div>

            {exposureRange && (
              <div className="space-y-2 border-t border-slate-800/80 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label htmlFor="hw-exposure" className="font-medium text-amber-200">
                    Hardware Camera Exposure (EV)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onExposureChange(Math.max(exposureRange.min, -1.0))
                      }
                      className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
                    >
                      Night Anti-Glare (-1.0)
                    </button>
                    <button
                      type="button"
                      onClick={() => onExposureChange(0)}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 transition hover:text-white"
                    >
                      Auto (0)
                    </button>
                    <span className="font-mono-num ml-1 text-amber-300">
                      {exposureCompensation > 0
                        ? `+${exposureCompensation.toFixed(1)}`
                        : exposureCompensation.toFixed(1)}{' '}
                      EV
                    </span>
                  </div>
                </div>
                <input
                  id="hw-exposure"
                  type="range"
                  min={exposureRange.min}
                  max={exposureRange.max}
                  step={exposureRange.step}
                  value={exposureCompensation}
                  onChange={(e) => onExposureChange(Number(e.target.value))}
                  style={{ '--slider-fill': `${exposurePct}%` } as React.CSSProperties}
                  className="cd-slider"
                />
                <p className="text-[11px] text-slate-400">
                  Lowering EV prevents oncoming headlights from clipping to pure white before processing.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
