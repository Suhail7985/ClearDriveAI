import type {
  FrameQualityResult,
  ProcessingConfig,
  VisibilityAnalysis,
} from '../../types/pipeline';

/**
 * Modular interface for Phase 5 classical OpenCV.js processing operations.
 * Each module must be independent, configurable, and release allocated native/WASM memory.
 */
export interface ClassicalVisionProcessor {
  readonly name: string;
  readonly isReady: boolean;
  init(): Promise<void>;
  analyzeFrame(imageData: ImageData): VisibilityAnalysis;
  processFrame(imageData: ImageData, config: ProcessingConfig): {
    output: ImageData;
    analysis: VisibilityAnalysis;
    quality: FrameQualityResult;
  };
  dispose(): void;
}
