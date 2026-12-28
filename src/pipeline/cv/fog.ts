/**
 * Experimental fog/haze contrast enhancement using a road-ROI weighted
 * luminance histogram percentile stretch (lower 65% of the frame so bright
 * sky/streetlights do not dominate road contrast).
 *
 * Helps mild haze and flat night contrast appear clearer on screen.
 * Cannot remove dense opaque fog or invent missing road detail.
 */
export interface FogStretchParams {
  lowBound: number;
  highBound: number;
  scale: number;
  blend: number;
}

export function computeFogStretchParams(
  data: Uint8ClampedArray,
  strength01: number,
  width = 0,
  height = 0,
  sampleStep = 4,
): FogStretchParams {
  const s = Math.max(0, Math.min(1, strength01));
  if (s <= 0.001 || data.length === 0) {
    return { lowBound: 0, highBound: 255, scale: 1, blend: 0 };
  }

  // Weight toward the lower 65% (road corridor) when frame dimensions are known.
  const startRow = width > 0 && height > 0 ? Math.floor(height * 0.35) : 0;
  const startByte = startRow * width * 4;

  const hist = new Uint32Array(256);
  let total = 0;
  const stepBytes = Math.max(1, sampleStep) * 4;
  for (let i = startByte; i < data.length; i += stepBytes) {
    const y = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
    hist[y > 255 ? 255 : y] += 1;
    total += 1;
  }

  if (total === 0) {
    return { lowBound: 0, highBound: 255, scale: 1, blend: 0 };
  }

  const lowTarget = Math.floor(total * 0.03);
  const highTarget = Math.floor(total * 0.97);

  let cumulative = 0;
  let lowBound = 0;
  let highBound = 255;

  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative >= lowTarget) {
      lowBound = i;
      break;
    }
  }

  cumulative = 0;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative >= highTarget) {
      highBound = i;
      break;
    }
  }

  // Clamp bounds to avoid extreme amplification on pure dark or pure white frames
  lowBound = Math.min(lowBound, 90);
  highBound = Math.max(highBound, lowBound + 80);

  const scale = 255 / (highBound - lowBound);
  // Limit max gain so sensor noise isn't amplified excessively
  const clampedScale = Math.min(scale, 1 + s * 1.1);

  return {
    lowBound,
    highBound,
    scale: clampedScale,
    blend: s * 0.75,
  };
}
