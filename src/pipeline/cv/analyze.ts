import type { VisibilityAnalysis } from '../../types/pipeline';

/**
 * Computes real BT.709 luminance statistics from RGBA pixel data.
 * Strides by `sampleStep` pixels for fast real-time mobile execution.
 */
export function analyzeLuminance(
  data: Uint8ClampedArray,
  sampleStep = 4,
): VisibilityAnalysis {
  const pixelCount = data.length >> 2;
  if (pixelCount === 0) {
    return {
      meanLuminance: 0,
      brightRegionRatio: 0,
      shadowRegionRatio: 0,
      estimatedContrast: 0,
    };
  }

  let samples = 0;
  let sum = 0;
  let sumSq = 0;
  let brightCount = 0;
  let shadowCount = 0;

  const stepBytes = Math.max(1, sampleStep) * 4;
  for (let i = 0; i < data.length; i += stepBytes) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    samples += 1;
    sum += y;
    sumSq += y * y;
    if (y >= 220) brightCount += 1;
    else if (y <= 50) shadowCount += 1;
  }

  if (samples === 0) {
    return {
      meanLuminance: 0,
      brightRegionRatio: 0,
      shadowRegionRatio: 0,
      estimatedContrast: 0,
    };
  }

  const mean = sum / samples;
  const variance = Math.max(0, sumSq / samples - mean * mean);

  return {
    meanLuminance: mean,
    brightRegionRatio: brightCount / samples,
    shadowRegionRatio: shadowCount / samples,
    estimatedContrast: Math.sqrt(variance),
  };
}
