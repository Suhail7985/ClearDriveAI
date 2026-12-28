/**
 * Phase 6 modular interfaces for future ONNX Runtime Web integration.
 *
 * IMPORTANT: No model weights are bundled or referenced yet.
 * Before integrating ANY model, verify and document every field in
 * `ModelVerificationRecord`.
 */

export type OnnxExecutionProvider = 'webgpu' | 'wasm';

export interface ModelVerificationRecord {
  modelIdentifier: string;
  sourcePaperOrRepo: string;
  weightsUrlVerified: boolean;
  license: string;
  onnxOpsetCompatible: boolean;
  inputShape: readonly number[];
  outputShape: readonly number[];
  sizeBytes: number;
  testedMobileLatencyMs: number | null;
}

export interface VisionModelProvider {
  readonly isInitialized: boolean;
  readonly activeProvider: OnnxExecutionProvider | null;
  readonly verification: ModelVerificationRecord | null;
  initialize(preferredProvider: OnnxExecutionProvider): Promise<void>;
  runInference(input: Float32Array, width: number, height: number): Promise<Float32Array>;
  dispose(): Promise<void>;
}
