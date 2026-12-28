/**
 * Experimental bright-region highlight compression (glare reduction).
 *
 * Applies a smooth soft-knee tone roll-off above a luminance threshold,
 * scaling RGB proportionally to preserve relative color while reducing
 * harsh visual glare on screen.
 *
 * Note: This is a classical tone-mapping operation, NOT semantic headlight
 * detection. Clipped white pixels (255,255,255) cannot recover lost detail.
 */
export function buildGlareLut(strength01: number): Float32Array {
  const lut = new Float32Array(256);
  const s = Math.max(0, Math.min(1, strength01));
  if (s <= 0.001) {
    for (let i = 0; i < 256; i++) lut[i] = 1;
    return lut;
  }

  // Threshold moves lower as strength increases (210 -> 155)
  const threshold = 210 - s * 55;
  // Maximum compression at pure white (255 -> ~210 at 100% strength)
  const maxAttenuation = s * 0.24;

  const kneeSpan = 255 - threshold;
  for (let y = 0; y < 256; y++) {
    if (y <= threshold) {
      lut[y] = 1;
    } else {
      const t = (y - threshold) / kneeSpan; // 0..1
      // Smoothstep roll-off so there are no harsh banding rings
      const smooth = t * t * (3 - 2 * t);
      lut[y] = 1 - smooth * maxAttenuation;
    }
  }
  return lut;
}
