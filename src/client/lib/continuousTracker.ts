import type {
  GuidanceCueId,
  QualitativeGeometryResult,
} from '../../shared/geometry';
import {
  createLocalParallaxTracker,
  rgbaToGrayscale,
  type LocalParallaxTracker,
} from '../../shared/localOpticalFlow';
import type {
  ImageDimensions,
  LandmarkCorrespondence,
  NormalizedBox,
} from '../../shared/types';
import { computeCoverCropRect } from './liveCamera';

export type ContinuousTrackerStateStatus = 'idle' | 'tracking' | 'lost';

export interface ContinuousTrackerDiagnostics {
  state: ContinuousTrackerStateStatus;
  firstCueLatencyMs: number | null;
  fps: number;
  inliersNear: number;
  inliersFar: number;
  lostReason: string | null;
  guidance: QualitativeGeometryResult | null;
  trackedNearBox: NormalizedBox | null;
  trackedFarBox: NormalizedBox | null;
}

export interface ContinuousTrackerCallbacks {
  onStateChange?: (diagnostics: ContinuousTrackerDiagnostics) => void;
  /**
   * Fired only when a stable discrete cue changes AND at least `voiceCooldownMs` (default 4500ms)
   * has elapsed since the previous spoken cue. Never called at frame rate.
   */
  onStableVoiceCue?: (cueId: GuidanceCueId) => void;
  /**
   * Fired immediately when tracking transitions to `'lost'` (or is stopped while active)
   * so pending/playing voice audio can be canceled right away.
   */
  onTrackingLost?: () => void;
}

export interface StartContinuousTrackingInput {
  videoElement: HTMLVideoElement;
  /**
   * Optional confirmed still image/canvas element (`HTMLImageElement | HTMLCanvasElement | ImageBitmap`)
   * from which `nearLandmark.trialBox` and `farLandmark.trialBox` were confirmed.
   * If omitted, the current live video frame is used as the seed frame.
   */
  seedSource?: CanvasImageSource | null;
  /**
   * Optional reference photo image/canvas element used to visually verify HOLD_CLOSE
   * and catch optical-flow drift against the true reference scene.
   */
  referenceSource?: CanvasImageSource | null;
  referenceImage: ImageDimensions;
  nearLandmark: LandmarkCorrespondence & { manuallyConfirmed?: boolean };
  farLandmark: LandmarkCorrespondence & { manuallyConfirmed?: boolean };
  /** Target update interval in ms (default 165ms ≈ 6 Hz). */
  intervalMs?: number;
  /** Cooldown between spoken Gemini voice cues in ms (default 4500ms). */
  voiceCooldownMs?: number;
}

export interface StartContinuousTrackingResult {
  ok: boolean;
  reason?: string;
}

const TRACK_WIDTH = 320;
const DEFAULT_INTERVAL_MS = 90; // ~11 Hz for smaller inter-frame handheld motion
const DEFAULT_VOICE_COOLDOWN_MS = 4500;

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

function getInitialDiagnostics(): ContinuousTrackerDiagnostics {
  return {
    state: 'idle',
    firstCueLatencyMs: null,
    fps: 0,
    inliersNear: 0,
    inliersFar: 0,
    lostReason: null,
    guidance: null,
    trackedNearBox: null,
    trackedFarBox: null,
  };
}

/**
 * Headless Prompt 5A Continuous Local Region Tracker controller.
 *
 * - Samples an aspect-cropped (`computeCoverCropRect`) 320px-wide offscreen canvas at <= 6 Hz (165ms).
 * - Never sends a video stream or per-frame network requests to Gemini.
 * - Immediately clears stale guidance and invokes `onTrackingLost()` on occlusion, camera jump, or low features.
 * - Enforces a 4500ms cooldown on `onStableVoiceCue` transitions.
 */
export function createContinuousTrackerController(
  callbacks?: ContinuousTrackerCallbacks
) {
  let diagnostics: ContinuousTrackerDiagnostics = getInitialDiagnostics();
  let tracker: LocalParallaxTracker | null = null;
  let timerId: ReturnType<typeof setInterval> | null = null;
  let canvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  let ctx:
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null = null;
  let frameW = TRACK_WIDTH;
  let frameH = 240;

  let sessionSeq = 0;
  let startWallMs = 0;
  let lastSpokenCueId: GuidanceCueId | null = null;
  let candidateCueId: GuidanceCueId | null = null;
  let candidateFrames = 0;
  let lastVoiceAtMs = -Infinity;
  let voiceCooldownMs = DEFAULT_VOICE_COOLDOWN_MS;
  let tickTimestamps: number[] = [];
  let stepBusy = false;

  function emit(patch: Partial<ContinuousTrackerDiagnostics>) {
    diagnostics = { ...diagnostics, ...patch };
    callbacks?.onStateChange?.({ ...diagnostics });
  }

  function clearTimer() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function ensureCanvas(width: number, height: number): boolean {
    if (!canvas || frameW !== width || frameH !== height) {
      frameW = width;
      frameH = height;
      if (typeof OffscreenCanvas !== 'undefined') {
        canvas = new OffscreenCanvas(width, height);
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      } else if (typeof document !== 'undefined') {
        const el = document.createElement('canvas');
        el.width = width;
        el.height = height;
        canvas = el;
        ctx = el.getContext('2d', { willReadFrequently: true });
      } else {
        return false;
      }
    }
    return Boolean(ctx);
  }

  function captureVideoGray(
    video: HTMLVideoElement,
    targetAspectRatio: number
  ): Float32Array | null {
    if (
      !ctx ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0 ||
      video.readyState < 2
    ) {
      return null;
    }
    const crop = computeCoverCropRect(
      video.videoWidth,
      video.videoHeight,
      targetAspectRatio
    );
    ctx.drawImage(
      video,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      frameW,
      frameH
    );
    const imgData = ctx.getImageData(0, 0, frameW, frameH);
    return rgbaToGrayscale(imgData.data, frameW, frameH);
  }

  function captureImageGray(
    source: CanvasImageSource | null | undefined
  ): Float32Array | null {
    if (!ctx || !source) return null;
    try {
      ctx.drawImage(source, 0, 0, frameW, frameH);
      const imgData = ctx.getImageData(0, 0, frameW, frameH);
      return rgbaToGrayscale(imgData.data, frameW, frameH);
    } catch {
      return null;
    }
  }

  function captureSeedGray(
    seedSource: CanvasImageSource | null | undefined,
    video: HTMLVideoElement,
    targetAspectRatio: number
  ): Float32Array | null {
    if (!ctx) return null;
    if (seedSource) {
      return captureImageGray(seedSource);
    }
    return captureVideoGray(video, targetAspectRatio);
  }

  function transitionToLost(reason: string, inliersNear = 0, inliersFar = 0) {
    clearTimer();
    tracker = null;
    stepBusy = false;
    lastSpokenCueId = null;
    emit({
      state: 'lost',
      lostReason: reason,
      guidance: null,
      trackedNearBox: null,
      trackedFarBox: null,
      inliersNear,
      inliersFar,
      fps: 0,
    });
    callbacks?.onTrackingLost?.();
  }

  function maybeSpeakStableCue(cueId: GuidanceCueId, immediate = false) {
    if (!callbacks?.onStableVoiceCue) return;
    if (cueId.startsWith('UNCLEAR_')) return;

    if (cueId === candidateCueId) {
      candidateFrames += 1;
    } else {
      candidateCueId = cueId;
      candidateFrames = 1;
    }

    // Require brief stability so mid-movement jitter doesn't chatter,
    // and require 3 consecutive agreeing frames (~270ms at 11Hz) before confirming HOLD_CLOSE.
    const requiredFrames = cueId === 'HOLD_CLOSE' ? 3 : immediate ? 1 : 2;
    if (candidateFrames < requiredFrames) {
      return;
    }

    if (cueId === lastSpokenCueId) return;

    const now = nowMs();
    if (!immediate && cueId !== 'HOLD_CLOSE' && now - lastVoiceAtMs < voiceCooldownMs) {
      return;
    }

    lastVoiceAtMs = now;
    lastSpokenCueId = cueId;
    callbacks.onStableVoiceCue(cueId);
  }

  return {
    getDiagnostics(): ContinuousTrackerDiagnostics {
      return { ...diagnostics };
    },

    start(input: StartContinuousTrackingInput): StartContinuousTrackingResult {
      clearTimer();
      sessionSeq += 1;
      const activeSeq = sessionSeq;
      stepBusy = false;
      tickTimestamps = [];
      lastSpokenCueId = null;
      candidateCueId = null;
      candidateFrames = 0;
      voiceCooldownMs = input.voiceCooldownMs ?? DEFAULT_VOICE_COOLDOWN_MS;

      const { videoElement, referenceImage, nearLandmark, farLandmark } = input;
      if (
        !videoElement ||
        videoElement.videoWidth <= 0 ||
        videoElement.videoHeight <= 0 ||
        videoElement.readyState < 2
      ) {
        const reason = 'Live camera video is not ready for local tracking.';
        transitionToLost(reason);
        return { ok: false, reason };
      }

      const refAspect =
        referenceImage.width > 0 && referenceImage.height > 0
          ? referenceImage.width / referenceImage.height
          : videoElement.videoWidth / videoElement.videoHeight;

      const outW = TRACK_WIDTH;
      const outH = Math.max(64, Math.round(outW / refAspect));

      if (!ensureCanvas(outW, outH)) {
        const reason = 'Offscreen 2D canvas is unavailable for local tracking.';
        transitionToLost(reason);
        return { ok: false, reason };
      }

      startWallMs = nowMs();

      const seedGray = captureSeedGray(
        input.seedSource,
        videoElement,
        refAspect
      );
      if (!seedGray) {
        const reason = 'Could not read initial camera frame for local tracking.';
        transitionToLost(reason);
        return { ok: false, reason };
      }

      const referenceGray = captureImageGray(input.referenceSource);

      const created = createLocalParallaxTracker({
        seedGray,
        referenceGray,
        width: outW,
        height: outH,
        referenceImage,
        nearLandmark,
        farLandmark,
      });

      if (!created.ok) {
        transitionToLost(created.reason);
        return { ok: false, reason: created.reason };
      }

      tracker = created.tracker;

      // Run immediate initial step against the live video frame to measure firstCueLatencyMs
      const liveGray = captureVideoGray(videoElement, refAspect);
      if (!liveGray) {
        const reason = 'Live camera stream paused before tracking started.';
        transitionToLost(reason);
        return { ok: false, reason };
      }

      const firstStep = tracker.stepFrame(liveGray);
      if (firstStep.state === 'lost') {
        transitionToLost(
          firstStep.reason,
          firstStep.inliersNear,
          firstStep.inliersFar
        );
        return { ok: false, reason: firstStep.reason };
      }

      const firstCueLatencyMs = Math.max(1, Math.round(nowMs() - startWallMs));
      const intervalMs = Math.max(60, input.intervalMs ?? DEFAULT_INTERVAL_MS);
      tickTimestamps.push(nowMs());

      emit({
        state: 'tracking',
        firstCueLatencyMs,
        fps: Number((1000 / intervalMs).toFixed(1)),
        inliersNear: firstStep.inliersNear,
        inliersFar: firstStep.inliersFar,
        lostReason: null,
        guidance: firstStep.guidance,
        trackedNearBox: firstStep.trackedNearBox,
        trackedFarBox: firstStep.trackedFarBox,
      });

      maybeSpeakStableCue(firstStep.guidance.cueId, true);

      const runTick = () => {
        if (activeSeq !== sessionSeq || !tracker || stepBusy) return;
        stepBusy = true;
        try {
          if (
            videoElement.paused ||
            videoElement.ended ||
            videoElement.videoWidth <= 0 ||
            videoElement.videoHeight <= 0
          ) {
            transitionToLost('Camera paused or changed. Tap Re-analyze to resume.');
            return;
          }

          const gray = captureVideoGray(videoElement, refAspect);
          if (!gray) {
            transitionToLost('Could not read live camera frame. Tap Re-analyze.');
            return;
          }

          const res = tracker.stepFrame(gray);
          if (res.state === 'lost') {
            transitionToLost(res.reason, res.inliersNear, res.inliersFar);
            return;
          }

          const now = nowMs();
          tickTimestamps.push(now);
          while (tickTimestamps.length > 8) {
            tickTimestamps.shift();
          }
          let measuredFps = Number((1000 / intervalMs).toFixed(1));
          if (tickTimestamps.length >= 2) {
            const spanMs =
              tickTimestamps[tickTimestamps.length - 1] - tickTimestamps[0];
            if (spanMs > 0) {
              measuredFps = Number(
                (((tickTimestamps.length - 1) * 1000) / spanMs).toFixed(1)
              );
            }
          }

          emit({
            state: 'tracking',
            fps: measuredFps,
            inliersNear: res.inliersNear,
            inliersFar: res.inliersFar,
            lostReason: null,
            guidance: res.guidance,
            trackedNearBox: res.trackedNearBox,
            trackedFarBox: res.trackedFarBox,
          });

          maybeSpeakStableCue(res.guidance.cueId);
        } finally {
          stepBusy = false;
        }
      };

      timerId = setInterval(() => {
        // Yield onto a macrotask/idle slice when available to keep UI responsive
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          (
            window as Window & {
              requestIdleCallback: (
                cb: () => void,
                opts?: { timeout: number }
              ) => number;
            }
          ).requestIdleCallback(runTick, { timeout: 50 });
        } else {
          runTick();
        }
      }, intervalMs);

      return { ok: true };
    },

    stop() {
      const wasTracking = diagnostics.state === 'tracking';
      sessionSeq += 1;
      clearTimer();
      tracker = null;
      stepBusy = false;
      tickTimestamps = [];
      lastSpokenCueId = null;
      emit(getInitialDiagnostics());
      if (wasTracking) {
        callbacks?.onTrackingLost?.();
      }
    },
  };
}
