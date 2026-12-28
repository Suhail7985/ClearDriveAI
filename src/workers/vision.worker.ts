import { processFrameInPlace } from '../pipeline/cv/processor';
import type {
  FrameQualityResult,
  ProcessingConfig,
  VisibilityAnalysis,
} from '../types/pipeline';

export interface VisionWorkerRequest {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  config: ProcessingConfig;
}

export interface VisionWorkerResponse {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  processingMs: number;
  analysis: VisibilityAnalysis;
  appliedWeights: { glare: number; fog: number; lowLight: number };
  quality: FrameQualityResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<VisionWorkerRequest>) => {
  const { id, width, height, buffer, config } = event.data;
  const start = performance.now();

  try {
    const pixels = new Uint8ClampedArray(buffer);
    const result = processFrameInPlace(pixels, width, height, config);
    const processingMs = performance.now() - start;

    const response: VisionWorkerResponse = {
      id,
      width,
      height,
      buffer: pixels.buffer,
      processingMs,
      analysis: result.analysis,
      appliedWeights: result.appliedWeights,
      quality: result.quality,
    };

    self.postMessage(response, { transfer: [pixels.buffer] });
  } catch (err) {
    const response: VisionWorkerResponse = {
      id,
      width,
      height,
      buffer,
      processingMs: performance.now() - start,
      analysis: {
        meanLuminance: 0,
        brightRegionRatio: 0,
        shadowRegionRatio: 0,
        estimatedContrast: 0,
      },
      appliedWeights: { glare: 0, fog: 0, lowLight: 0 },
      quality: {
        valid: false,
        reason: err instanceof Error ? err.message : 'Worker processing error',
      },
      error: err instanceof Error ? err.message : 'Worker processing error',
    };

    self.postMessage(response, { transfer: [buffer] });
  }
};
