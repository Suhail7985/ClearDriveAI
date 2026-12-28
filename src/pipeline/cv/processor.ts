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

/**
 * Pure TypeScript classical computer vision pipeline designed to run inside a
 * Web Worker with zero external WASM download overhead.
 *
 * Modifies `data` in place for minimal GC pressure.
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

  let glareWeight = 0;
  let fogWeight = 0;
  let lowLightWeight = 0;

  switch (config.mode) {
    case 'headlight':
      glareWeight = master * (config.glareSuppression / 100);
      break;
    case 'fog':
      fogWeight = master * (config.fogContrast / 100);
      break;
    case 'combined':
      glareWeight = master * (config.glareSuppression / 100);
      fogWeight = master * (config.fogContrast / 100);
      lowLightWeight = master * (config.lowLightBoost / 100);
      break;
    case 'auto': {
      // Adaptive controller driven by real measured luminance & contrast stats.
      const brightFactor = Math.min(1, analysis.brightRegionRatio * 8); // strong when >12.5% bright
      const lowContrastFactor = Math.max(0, Math.min(1, (58 - analysis.estimatedContrast) / 38));
      const darkFactor = Math.max(0, Math.min(1, (105 - analysis.meanLuminance) / 75));

      glareWeight = master * (config.glareSuppression / 100) * Math.max(0.2, brightFactor);
      fogWeight = master * (config.fogContrast / 100) * Math.max(0.15, lowContrastFactor);
      lowLightWeight = master * (config.lowLightBoost / 100) * Math.max(0.1, darkFactor);
      break;
    }
  }

  // Short-circuit cleanly if no enhancement is active
  if (glareWeight <= 0.001 && fogWeight <= 0.001 && lowLightWeight <= 0.001) {
    return {
      analysis,
      quality: { valid: true },
      appliedWeights: { glare: 0, fog: 0, lowLight: 0 },
    };
  }

  const glareLut = buildGlareLut(glareWeight);
  const lowLightLut = buildLowLightLut(lowLightWeight);
  const fogParams = computeFogStretchParams(data, fogWeight, 4);

  const hasGlare = glareWeight > 0.001;
  const hasLowLight = lowLightWeight > 0.001;
  const hasFog = fogParams.blend > 0.001;
  const fogInvBlend = 1 - fogParams.blend;

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    // 1. Controlled dark-region shadow lift (preserves bright highlights)
    if (hasLowLight) {
      r = lowLightLut[r];
      g = lowLightLut[g];
      b = lowLightLut[b];
    }

    // 2. Experimental fog/haze contrast stretch
    if (hasFog) {
      const sr = Math.max(0, Math.min(255, (r - fogParams.lowBound) * fogParams.scale));
      const sg = Math.max(0, Math.min(255, (g - fogParams.lowBound) * fogParams.scale));
      const sb = Math.max(0, Math.min(255, (b - fogParams.lowBound) * fogParams.scale));

      r = r * fogInvBlend + sr * fogParams.blend;
      g = g * fogInvBlend + sg * fogParams.blend;
      b = b * fogInvBlend + sb * fogParams.blend;
    }

    // 3. Experimental bright-region highlight compression (glare roll-off)
    if (hasGlare) {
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
