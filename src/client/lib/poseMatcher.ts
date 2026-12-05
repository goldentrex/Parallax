import {
  evaluatePoseComparison,
  type PoseComparisonResult,
  type PoseLandmark,
} from '../../shared/poseComparison.js';
import type { ImageDimensions } from '../../shared/types.js';

const MEDIAPIPE_VISION_ESM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm';
const MEDIAPIPE_WASM_ROOT_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const POSE_LANDMARKER_LITE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

interface MediaPipePoseDetectionResult {
  landmarks?: Array<
    Array<{
      x: number;
      y: number;
      z?: number;
      visibility?: number;
    }>
  >;
}

interface MediaPipePoseLandmarkerInstance {
  detect(image: HTMLImageElement | ImageBitmap | HTMLCanvasElement): MediaPipePoseDetectionResult;
  close?: () => void;
}

interface MediaPipeTasksVisionModule {
  FilesetResolver: {
    forVisionTasks(wasmRootUrl: string): Promise<unknown>;
  };
  PoseLandmarker: {
    createFromOptions(
      vision: unknown,
      options: {
        baseOptions: {
          modelAssetPath: string;
          delegate?: 'GPU' | 'CPU';
        };
        runningMode: 'IMAGE';
        numPoses: number;
        minPoseDetectionConfidence?: number;
        minPosePresenceConfidence?: number;
      }
    ): Promise<MediaPipePoseLandmarkerInstance>;
  };
}

export interface LocalPoseAnalysisSuccess {
  ok: true;
  comparison: PoseComparisonResult;
  referencePoses: PoseLandmark[][];
  trialPoses: PoseLandmark[][];
  referenceImage: ImageDimensions;
  trialImage: ImageDimensions;
  latencyMs: number;
  delegateUsed: 'GPU' | 'CPU';
}

export interface LocalPoseAnalysisUnavailable {
  ok: false;
  reason: string;
  latencyMs: number;
}

export type LocalPoseAnalysisOutcome =
  | LocalPoseAnalysisSuccess
  | LocalPoseAnalysisUnavailable;

export interface AnalyzePoseMatchOptions {
  referenceUrl: string;
  trialUrl: string;
  framingComparable: boolean;
  referenceDimensions?: ImageDimensions | null;
  trialDimensions?: ImageDimensions | null;
}

let cachedLandmarkerPromise: Promise<{
  landmarker: MediaPipePoseLandmarkerInstance;
  delegateUsed: 'GPU' | 'CPU';
}> | null = null;

/**
 * Dynamically imports `@mediapipe/tasks-vision` from jsDelivr ESM CDN only when
 * the user explicitly opts into "Match this pose" — zero initial bundle impact.
 */
async function getOrCreatePoseLandmarker(): Promise<{
  landmarker: MediaPipePoseLandmarkerInstance;
  delegateUsed: 'GPU' | 'CPU';
}> {
  if (cachedLandmarkerPromise) {
    return cachedLandmarkerPromise;
  }

  cachedLandmarkerPromise = (async () => {
    // Dynamic ESM import from CDN; vite-ignore prevents build-time bundling.
    const visionModule = (await import(
      /* @vite-ignore */ MEDIAPIPE_VISION_ESM_URL
    )) as unknown as MediaPipeTasksVisionModule;

    if (!visionModule?.FilesetResolver || !visionModule?.PoseLandmarker) {
      throw new Error('MediaPipe Tasks Vision module did not expose PoseLandmarker.');
    }

    const visionFileset = await visionModule.FilesetResolver.forVisionTasks(
      MEDIAPIPE_WASM_ROOT_URL
    );

    // Try GPU delegate first for fast local inference, with automatic CPU WASM fallback
    // if WebGL2 is restricted or unavailable on the target browser.
    try {
      const landmarker = await visionModule.PoseLandmarker.createFromOptions(
        visionFileset,
        {
          baseOptions: {
            modelAssetPath: POSE_LANDMARKER_LITE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'IMAGE',
          numPoses: 2,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
        }
      );
      return { landmarker, delegateUsed: 'GPU' as const };
    } catch {
      const landmarker = await visionModule.PoseLandmarker.createFromOptions(
        visionFileset,
        {
          baseOptions: {
            modelAssetPath: POSE_LANDMARKER_LITE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'IMAGE',
          numPoses: 2,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
        }
      );
      return { landmarker, delegateUsed: 'CPU' as const };
    }
  })().catch((err) => {
    // Reset cached promise on failure so the user can retry if connectivity returns.
    cachedLandmarkerPromise = null;
    throw err;
  });

  return cachedLandmarkerPromise;
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Could not decode photo locally for pose detection.'));
    img.src = url;
  });
}

function sanitizeLandmarks(
  raw: MediaPipePoseDetectionResult | null | undefined
): PoseLandmark[][] {
  if (!raw?.landmarks || !Array.isArray(raw.landmarks)) {
    return [];
  }
  return raw.landmarks.map((pose) =>
    pose.map((lm) => ({
      x: Number(lm.x),
      y: Number(lm.y),
      z: lm.z !== undefined ? Number(lm.z) : undefined,
      visibility: lm.visibility !== undefined ? Number(lm.visibility) : undefined,
    }))
  );
}

/**
 * Runs local on-device MediaPipe Pose Landmarker (`runningMode: 'IMAGE'`, `numPoses: 2`)
 * on Reference and Trial stills and evaluates scale-corrected relative joint geometry.
 *
 * Degrades gracefully with `{ ok: false, reason }` if offline or WASM/WebGL is unavailable,
 * never blocking the primary camera framing workflow or photo saving.
 */
export async function analyzePoseMatchLocally(
  options: AnalyzePoseMatchOptions
): Promise<LocalPoseAnalysisOutcome> {
  const startedAt = performance.now();

  if (!options.framingComparable) {
    const refDims: ImageDimensions = options.referenceDimensions ?? {
      width: 1,
      height: 1,
    };
    const trialDims: ImageDimensions = options.trialDimensions ?? {
      width: 1,
      height: 1,
    };
    return {
      ok: true,
      comparison: evaluatePoseComparison({
        referencePoses: [],
        trialPoses: [],
        referenceImage: refDims,
        trialImage: trialDims,
        framingComparable: false,
      }),
      referencePoses: [],
      trialPoses: [],
      referenceImage: refDims,
      trialImage: trialDims,
      latencyMs: Math.round(performance.now() - startedAt),
      delegateUsed: 'CPU',
    };
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false && !cachedLandmarkerPromise) {
      return {
        ok: false,
        reason:
          'Local pose model could not load while offline. You can skip pose matching and take the photo.',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    }

    const [{ landmarker, delegateUsed }, refImg, trialImg] = await Promise.all([
      getOrCreatePoseLandmarker(),
      loadHtmlImage(options.referenceUrl),
      loadHtmlImage(options.trialUrl),
    ]);

    const inferenceStart = performance.now();
    const refRaw = landmarker.detect(refImg);
    const trialRaw = landmarker.detect(trialImg);
    const inferenceLatencyMs = Math.max(
      1,
      Math.round(performance.now() - inferenceStart)
    );

    const referencePoses = sanitizeLandmarks(refRaw);
    const trialPoses = sanitizeLandmarks(trialRaw);

    const referenceImage: ImageDimensions = {
      width: options.referenceDimensions?.width || refImg.naturalWidth || refImg.width,
      height: options.referenceDimensions?.height || refImg.naturalHeight || refImg.height,
    };
    const trialImage: ImageDimensions = {
      width: options.trialDimensions?.width || trialImg.naturalWidth || trialImg.width,
      height: options.trialDimensions?.height || trialImg.naturalHeight || trialImg.height,
    };

    const comparison = evaluatePoseComparison({
      referencePoses,
      trialPoses,
      referenceImage,
      trialImage,
      framingComparable: true,
    });

    return {
      ok: true,
      comparison,
      referencePoses,
      trialPoses,
      referenceImage,
      trialImage,
      latencyMs: inferenceLatencyMs,
      delegateUsed,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: `Local pose landmarker unavailable on this browser (${rawMsg}). You can skip this step and take the photo.`,
      latencyMs: Math.round(performance.now() - startedAt),
    };
  }
}
