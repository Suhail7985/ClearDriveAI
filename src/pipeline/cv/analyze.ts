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

/**
 * Estimates the atmospheric airlight color (RGB 0..1) from the brightest
 * low-saturation pixels in the upper 70% of the downsampled frame.
 * Used by the Dark Channel Prior (DCP) shader to remove tinted haze/fog veil.
 */
export function estimateAirlight(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number] {
  if (width <= 0 || height <= 0 || data.length === 0) {
    return [0.85, 0.87, 0.9];
  }

  const maxRow = Math.max(1, Math.floor(height * 0.7));
  const endByte = maxRow * width * 4;

  // Keep top ~10 brightest pixels (by dark-channel min(R,G,B)) for stable fog color
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  let maxDark = 0;

  for (let i = 0; i < endByte; i += 8) {
    const d = Math.min(data[i], data[i + 1], data[i + 2]);
    if (d > maxDark) maxDark = d;
  }

  const cutoff = Math.max(130, maxDark * 0.86);
  for (let i = 0; i < endByte; i += 8) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const d = Math.min(r, g, b);
    if (d >= cutoff) {
      sumR += r;
      sumG += g;
      sumB += b;
      count += 1;
    }
  }

  if (count === 0) {
    return [0.85, 0.87, 0.9];
  }

  return [
    Math.max(0.55, Math.min(0.99, sumR / count / 255)),
    Math.max(0.55, Math.min(0.99, sumG / count / 255)),
    Math.max(0.55, Math.min(0.99, sumB / count / 255)),
  ];
}
