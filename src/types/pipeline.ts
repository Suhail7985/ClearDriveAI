export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'live'
  | 'paused-background'
  | 'error';

export type CameraFacing = 'environment' | 'user' | 'unknown';

export type CameraErrorCode =
  | 'insecure-context'
  | 'unsupported-api'
  | 'permission-denied'
  | 'device-not-found'
  | 'device-busy'
  | 'overconstrained'
  | 'playback-failed'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  title: string;
  message: string;
  hint: string;
}

export interface VideoInputDeviceInfo {
  deviceId: string;
  label: string;
}

export type ViewMode = 'original' | 'split' | 'enhanced';

export type EnhancementMode = 'auto' | 'headlight' | 'fog' | 'combined';

export interface ProcessingConfig {
  mode: EnhancementMode;
  masterIntensity: number; // 0..100
  glareSuppression: number; // 0..100
  fogContrast: number; // 0..100
  lowLightBoost: number; // 0..100
}

export interface ExposureRange {
  min: number;
  max: number;
  step: number;
}

export type SchedulerType = 'rVFC' | 'rAF' | 'none';

export type ActiveBackendLabel =
  | 'Inactive'
  | 'Video Pass-through'
  | 'Canvas 2D (Pass-through)'
  | 'WebGL2 GPU Shaders'
  | 'Classical CV (Web Worker)'
  | 'OpenCV.js WASM (Worker)'
  | 'ONNX WebGPU'
  | 'ONNX WASM';

export interface PipelineMetrics {
  /** Measured displayed/scheduled frames per second over a rolling window. Null when idle. */
  fps: number | null;
  /** Average milliseconds between delivered frames. Null when idle. */
  frameIntervalMs: number | null;
  /** Measured canvas draw / pipeline execution time per frame in milliseconds. Null when idle. */
  processingLatencyMs: number | null;
  /** Actual video frame dimensions reported by HTMLVideoElement. */
  width: number;
  height: number;
  /** Which browser frame scheduling API is active. */
  scheduler: SchedulerType;
  /** Frames skipped because the bounded queue already had a frame in flight. */
  droppedFrames: number;
  /** True if the last frame processing call threw and fell back to original video. */
  fallbackActive: boolean;
}

export interface RuntimeCapabilities {
  isSecureContext: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  hasRequestVideoFrameCallback: boolean;
  hasWebGPU: boolean;
  hasWebGL2: boolean;
  hasWebAssembly: boolean;
  hasWebWorker: boolean;
  hasOffscreenCanvas: boolean;
}

export interface VisibilityAnalysis {
  meanLuminance: number; // 0..255
  brightRegionRatio: number; // 0..1
  shadowRegionRatio: number; // 0..1
  estimatedContrast: number; // std dev proxy 0..127.5
}

export interface FrameQualityResult {
  valid: boolean;
  reason?: string;
}
