import type { RuntimeCapabilities } from '../types/pipeline';

/**
 * Inspects actual browser APIs without fabricating hardware acceleration claims.
 * Note: Presence of `navigator.gpu` does not guarantee an adapter or active WebGPU backend.
 */
export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const win = typeof window !== 'undefined' ? window : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const hasMediaDevices = Boolean(nav?.mediaDevices);
  const hasGetUserMedia = typeof nav?.mediaDevices?.getUserMedia === 'function';

  let hasRequestVideoFrameCallback = false;
  if (typeof document !== 'undefined') {
    const probeVideo = document.createElement('video');
    hasRequestVideoFrameCallback = typeof probeVideo.requestVideoFrameCallback === 'function';
  }

  let hasWebGL2 = false;
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      hasWebGL2 = Boolean(canvas.getContext('webgl2'));
    } catch {
      hasWebGL2 = false;
    }
  }

  const hasWebGPU = Boolean(nav && 'gpu' in nav);
  const hasWebAssembly = typeof WebAssembly !== 'undefined';
  const hasWebWorker = typeof Worker !== 'undefined';
  const hasOffscreenCanvas = typeof OffscreenCanvas !== 'undefined';

  return {
    isSecureContext: Boolean(win?.isSecureContext),
    hasMediaDevices,
    hasGetUserMedia,
    hasRequestVideoFrameCallback,
    hasWebGPU,
    hasWebGL2,
    hasWebAssembly,
    hasWebWorker,
    hasOffscreenCanvas,
  };
}
