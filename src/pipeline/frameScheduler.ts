import type { SchedulerType } from '../types/pipeline';

export interface FrameTickSample {
  nowMs: number;
  frameIntervalMs: number;
  processingLatencyMs: number;
  scheduler: SchedulerType;
  fps: number;
  droppedFrames: number;
  fallbackActive: boolean;
}

export interface FrameSchedulerOptions {
  video: HTMLVideoElement;
  /** Called once per available frame with bounded-queue guard (max 1 in flight). */
  onFrame: (video: HTMLVideoElement, timestampMs: number) => void;
  /** Periodic aggregated metrics callback (~4 Hz) to keep React UI responsive. */
  onMetrics: (sample: FrameTickSample) => void;
  /** Called if onFrame throws so caller can surface original-frame fallback. */
  onError?: (err: unknown) => void;
}

const METRICS_EMIT_INTERVAL_MS = 250;
const MAX_INTERVAL_SAMPLES = 30;

/**
 * Schedules live video frames using `requestVideoFrameCallback` when available,
 * falling back cleanly to `requestAnimationFrame`.
 *
 * Enforces a bounded queue (max 1 frame processing at a time) and reports real,
 * measured FPS, frame intervals, and callback latency without fabrication.
 */
export function startFrameScheduler(options: FrameSchedulerOptions): () => void {
  const video = options.video;
  const useRVFC =
    typeof video.requestVideoFrameCallback === 'function' &&
    typeof video.cancelVideoFrameCallback === 'function';
  const scheduler: SchedulerType = useRVFC ? 'rVFC' : 'rAF';

  let stopped = false;
  let inFlight = false;
  let handle = 0;
  let lastFrameTs = 0;
  let lastVideoTime = -1;
  let lastEmitTs = performance.now();
  let droppedFrames = 0;
  let fallbackActive = false;

  const intervals: number[] = [];
  const latencies: number[] = [];

  const pushSample = (arr: number[], value: number) => {
    arr.push(value);
    if (arr.length > MAX_INTERVAL_SAMPLES) {
      arr.shift();
    }
  };

  const average = (arr: number[]) =>
    arr.length === 0 ? 0 : arr.reduce((sum, v) => sum + v, 0) / arr.length;

  const scheduleNext = () => {
    if (stopped) return;
    if (useRVFC && video.requestVideoFrameCallback) {
      handle = video.requestVideoFrameCallback(handleFrame);
    } else {
      handle = requestAnimationFrame((now) => handleFrame(now));
    }
  };

  const handleFrame = (nowMs: number) => {
    if (stopped) return;

    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.paused || video.ended) {
      scheduleNext();
      return;
    }

    // When using rAF fallback, avoid double-counting identical video frames.
    if (!useRVFC && video.currentTime === lastVideoTime) {
      scheduleNext();
      return;
    }
    lastVideoTime = video.currentTime;

    if (inFlight) {
      droppedFrames += 1;
      scheduleNext();
      return;
    }

    inFlight = true;
    const frameStart = performance.now();

    try {
      options.onFrame(video, nowMs);
      fallbackActive = false;
    } catch (err) {
      fallbackActive = true;
      options.onError?.(err);
    } finally {
      const frameLatency = performance.now() - frameStart;
      pushSample(latencies, frameLatency);
      inFlight = false;
    }

    if (lastFrameTs > 0) {
      const delta = nowMs - lastFrameTs;
      if (delta > 0 && delta < 2000) {
        pushSample(intervals, delta);
      }
    }
    lastFrameTs = nowMs;

    if (nowMs - lastEmitTs >= METRICS_EMIT_INTERVAL_MS && intervals.length > 0) {
      const avgInterval = average(intervals);
      const fps = avgInterval > 0 ? 1000 / avgInterval : 0;
      const avgLatency = average(latencies);

      options.onMetrics({
        nowMs,
        frameIntervalMs: avgInterval,
        processingLatencyMs: avgLatency,
        scheduler,
        fps,
        droppedFrames,
        fallbackActive,
      });

      lastEmitTs = nowMs;
    }

    scheduleNext();
  };

  scheduleNext();

  return () => {
    stopped = true;
    if (useRVFC && video.cancelVideoFrameCallback) {
      video.cancelVideoFrameCallback(handle);
    } else {
      cancelAnimationFrame(handle);
    }
  };
}
