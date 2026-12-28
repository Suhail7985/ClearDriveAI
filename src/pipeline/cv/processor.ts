import type {
  FrameQualityResult,
  ProcessingConfig,
  VisibilityAnalysis,
} from '../../types/pipeline';
import { analyzeLuminance } from './analyze';
import { computeFogStretchParams } from './fog';
import { buildGlareLut } from './glare';
import { buildLowLightLut } from './lowLight';

export interface ProcessFrameResult {
  analysis: VisibilityAnalysis;
  quality: FrameQualityResult;
  appliedWeights: {
    glare: number;
    fog: number;
    lowLight: number;
  };
}

// Temporal EMA state inside the Worker to prevent brightness pumping/flicker.
interface TemporalState {
  initialized: boolean;
  glareWeight: number;
  fogWeight: number;
  lowLightWeight: number;
  fogLow: number;
  fogScale: number;
}

const EMA_ALPHA = 0.18;
const state: TemporalState = {
  initialized: false,
  glareWeight: 0,
  fogWeight: 0,
  lowLightWeight: 0,
  fogLow: 0,
  fogScale: 1,
};

function ema(prev: number, next: number, alpha = EMA_ALPHA): number {
  return prev + (next - prev) * alpha;
}

export function resetTemporalState(): void {
  state.initialized = false;
  state.glareWeight = 0;
  state.fogWeight = 0;
  state.lowLightWeight = 0;
  state.fogLow = 0;
  state.fogScale = 1;
}

/**
 * Pure TypeScript classical computer vision pipeline designed to run inside a
 * Web Worker as a reliable fallback when WebGL2 shaders are unavailable.
 *
 * Includes:
 * - Road-ROI weighted luminance histogram (lower 65% of frame)
 * - Fixed ordering: low-light shadow lift runs BEFORE fog histogram calculation
 * - Temporal EMA smoothing on weights & stretch bounds to prevent flicker
 */
export function processFrameInPlace(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  config: ProcessingConfig,
): ProcessFrameResult {
  if (width <= 0 || height <= 0 || data.length !== width * height * 4) {
    return {
      analysis: {
        meanLuminance: 0,
        brightRegionRatio: 0,
        shadowRegionRatio: 0,
        estimatedContrast: 0,
      },
      quality: { valid: false, reason: 'Invalid frame dimensions or buffer length' },
      appliedWeights: { glare: 0, fog: 0, lowLight: 0 },
    };
  }

  const analysis = analyzeLuminance(data, 4);
  const master = Math.max(0, Math.min(1, config.masterIntensity / 100));

  let targetGlare = 0;
  let targetFog = 0;
  let targetLowLight = 0;

  switch (config.mode) {
    case 'headlight':
      targetGlare = master * (config.glareSuppression / 100);
      break;
    case 'fog':
      targetFog = master * (config.fogContrast / 100);
      break;
    case 'combined':
      targetGlare = master * (config.glareSuppression / 100);
      targetFog = master * (config.fogContrast / 100);
      targetLowLight = master * (config.lowLightBoost / 100);
      break;
    case 'auto': {
      const brightFactor = Math.min(1, analysis.brightRegionRatio * 8);
      const lowContrastFactor = Math.max(0, Math.min(1, (58 - analysis.estimatedContrast) / 38));
      const darkFactor = Math.max(0, Math.min(1, (105 - analysis.meanLuminance) / 75));

      targetGlare = master * (config.glareSuppression / 100) * Math.max(0.2, brightFactor);
      targetFog = master * (config.fogContrast / 100) * Math.max(0.15, lowContrastFactor);
      targetLowLight = master * (config.lowLightBoost / 100) * Math.max(0.1, darkFactor);
      break;
    }
  }

  if (!state.initialized) {
    state.glareWeight = targetGlare;
    state.fogWeight = targetFog;
    state.lowLightWeight = targetLowLight;
    state.initialized = true;
  } else {
    state.glareWeight = ema(state.glareWeight, targetGlare);
    state.fogWeight = ema(state.fogWeight, targetFog);
    state.lowLightWeight = ema(state.lowLightWeight, targetLowLight);
  }

  const glareWeight = state.glareWeight;
  const fogWeight = state.fogWeight;
  const lowLightWeight = state.lowLightWeight;

  if (glareWeight <= 0.001 && fogWeight <= 0.001 && lowLightWeight <= 0.001) {
    return {
      analysis,
      quality: { valid: true },
      appliedWeights: { glare: 0, fog: 0, lowLight: 0 },
    };
  }

  const hasLowLight = lowLightWeight > 0.001;
  const hasGlare = glareWeight > 0.001;

  // Step 1: Controlled dark-region shadow lift FIRST (so fog histogram matches lifted pixels)
  if (hasLowLight) {
    const lowLightLut = buildLowLightLut(lowLightWeight);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lowLightLut[data[i]];
      data[i + 1] = lowLightLut[data[i + 1]];
      data[i + 2] = lowLightLut[data[i + 2]];
    }
  }

  // Step 2: Road-ROI fog/haze contrast stretch on the post-lifted frame with EMA smoothing
  const rawFog = computeFogStretchParams(data, fogWeight, width, height, 4);
  state.fogLow = ema(state.fogLow, rawFog.lowBound);
  state.fogScale = ema(state.fogScale, rawFog.scale);

  const fogLow = state.fogLow;
  const fogScale = state.fogScale;
  const fogBlend = rawFog.blend;
  const hasFog = fogBlend > 0.001;
  const fogInvBlend = 1 - fogBlend;

  // Step 3: Glare highlight roll-off LUT
  const glareLut = hasGlare ? buildGlareLut(glareWeight) : null;

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (hasFog) {
      const sr = Math.max(0, Math.min(255, (r - fogLow) * fogScale));
      const sg = Math.max(0, Math.min(255, (g - fogLow) * fogScale));
      const sb = Math.max(0, Math.min(255, (b - fogLow) * fogScale));

      r = r * fogInvBlend + sr * fogBlend;
      g = g * fogInvBlend + sg * fogBlend;
      b = b * fogInvBlend + sb * fogBlend;
    }

    if (glareLut) {
      const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
      const factor = glareLut[lum];
      if (factor < 1) {
        r *= factor;
        g *= factor;
        b *= factor;
      }
    }

    data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }

  return {
    analysis,
    quality: { valid: true },
    appliedWeights: {
      glare: glareWeight,
      fog: fogWeight,
      lowLight: lowLightWeight,
    },
  };
}
