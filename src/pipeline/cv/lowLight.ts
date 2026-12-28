/**
 * Controlled dark-region enhancement LUT.
 *
 * Lifts underexposed shadow tones smoothly using an adaptive gamma curve
 * weighted so bright regions (headlights/streetlights) are NOT boosted further.
 */
export function buildLowLightLut(strength01: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  const s = Math.max(0, Math.min(1, strength01));
  if (s <= 0.001) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  // Gamma drops from 1.0 -> 0.58 at 100% strength for controlled shadow lift
  const gamma = 1 - s * 0.42;

  for (let i = 0; i < 256; i++) {
    const norm = i / 255;
    const lifted = Math.pow(norm, gamma);
    // Fade lift weight out above mid-high luminance so highlights stay controlled
    const shadowWeight = Math.max(0, 1 - norm * norm);
    const out = norm + (lifted - norm) * shadowWeight;
    lut[i] = Math.max(0, Math.min(255, Math.round(out * 255)));
  }

  return lut;
}
