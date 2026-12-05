import {
  evaluateQualitativeGeometry,
  measureIsotropicBox,
  type QualitativeGeometryResult,
  type ScaleBasis,
} from './geometry.js';
import type {
  ImageDimensions,
  LandmarkCorrespondence,
  NormalizedBox,
} from './types.js';

export interface CalibratedLandmarkInput {
  label: string;
  /** Measured reference distance from the camera to this landmark plane in metres (Z_i > 0). */
  referenceDepthMeters: number;
  /**
   * Either provide an already-measured scale ratio S_i = trialSize / refSize,
   * OR provide referenceBox + trialBox (plus image dimensions) to measure S_i automatically.
   */
  scale?: number;
  referenceBox?: NormalizedBox;
  trialBox?: NormalizedBox;
  /** Optional override for relative scale uncertainty (e.g. 0.02 = ±2%). */
  scaleUncertaintyRatio?: number;
}

export interface CalibratedSolveOptions {
  referenceImage?: ImageDimensions;
  trialImage?: ImageDimensions;
  scaleBasis?: ScaleBasis;
  /** Plausible box edge localization error in [0..1000] units used to estimate per-anchor scale uncertainty. */
  boxEdgeNoiseUnits?: number;
  /** Floor relative scale uncertainty (even for very large boxes) to avoid overconfident intervals. */
  minRelativeScaleNoise?: number;
  /** Minimum depth ratio Z_far / Z_near required for axial baseline stability. */
  minDepthRatio?: number;
  /** Minimum normalized denominator |S_n/Z_n - S_f/Z_f| / max(S_n/Z_n, S_f/Z_f). */
  minNormalizedDenominator?: number;
  /** Maximum allowed leave-one-out relative scale error for 3+ landmarks. */
  maxHeldOutScaleError?: number;
  /** Maximum allowed box aspect ratio log distortion (rejects heavy rotation/occlusion). */
  maxBoxAspectDistortionLog?: number;
  /** Deadband below which |d| is treated as negligible axial movement (zoom-only). */
  axialDeadbandMeters?: number;
  /** Max allowed |d| bound in zoom-only mode when uncertainty straddles 0. */
  zoomOnlyMaxBoundMeters?: number;
  /** Rounding precision in metres for reported distance (default 0.01 m = 1 cm). */
  distanceRoundingMeters?: number;
}

export interface HeldOutCheck {
  label: string;
  observedScale: number;
  predictedScale: number;
  relativeError: number;
  consistent: boolean;
}

export interface CalibratedAxialResult {
  ok: boolean;
  /** True only when numeric d and q are physically plausible, consistent, and perturbation-stable. */
  stable: boolean;
  /** When false, UI should show the numeric correction; when true, fall back to qualitative cue. */
  fallbackToQualitative: boolean;
  reason?: string;
  /** Trial camera forward displacement toward scene in metres (d < 0 => trial is farther back). */
  displacementMeters: number | null;
  /** Correction for photographer to move toward scene (+ = move forward/closer, - = step back). */
  forwardCorrectionMeters: number | null;
  /** Rounded distance magnitude in metres for display (null if unstable or zoom-only). */
  roundedMoveMeters: number | null;
  moveDirection: 'forward' | 'backward' | 'hold' | null;
  /** Trial effective focal length divided by reference (q = f_trial / f_ref). */
  effectiveZoomRatioQ: number | null;
  /** Factor relative to trial setting to restore reference framing (1 / q). */
  restoreEffectiveZoomFactor: number | null;
  /** Short human-readable calibrated cue (or qualitative fallback headline). */
  headline: string;
  /** Plain-language explanation noting effective framing ratio semantics. */
  explanation: string;
  sensitivity: {
    dMin: number | null;
    dMax: number | null;
    dHalfWidth: number | null;
    qMin: number | null;
    qMax: number | null;
    qHalfWidth: number | null;
    signStable: boolean;
    magnitudeStable: boolean;
    scaleNoiseRatios: number[];
  };
  heldOutChecks: HeldOutCheck[];
  measuredLandmarks: Array<{
    label: string;
    depthMeters: number;
    scale: number;
  }>;
  qualitativeFallback?: QualitativeGeometryResult;
}

const DEFAULT_CALIBRATION_OPTIONS: Required<
  Omit<CalibratedSolveOptions, 'referenceImage' | 'trialImage'>
> = {
  scaleBasis: 'geometricMean',
  boxEdgeNoiseUnits: 3.0,
  minRelativeScaleNoise: 0.015,
  minDepthRatio: 1.25,
  minNormalizedDenominator: 0.08,
  maxHeldOutScaleError: 0.08,
  maxBoxAspectDistortionLog: 0.3,
  axialDeadbandMeters: 0.03,
  zoomOnlyMaxBoundMeters: 0.12,
  distanceRoundingMeters: 0.01,
};

/**
 * Forward pinhole generator for synthetic verification fixtures:
 * S_i = q * Z_i / (Z_i - d)
 */
export function predictPinholeScale(
  referenceDepthMeters: number,
  forwardDisplacementMeters: number,
  effectiveZoomRatioQ: number
): number {
  if (referenceDepthMeters <= 0) {
    throw new Error('referenceDepthMeters must be > 0.');
  }
  if (effectiveZoomRatioQ <= 0) {
    throw new Error('effectiveZoomRatioQ must be > 0.');
  }
  const trialDepth = referenceDepthMeters - forwardDisplacementMeters;
  if (trialDepth <= 0) {
    throw new Error('Trial camera displacement cannot reach or pass the landmark plane.');
  }
  return (effectiveZoomRatioQ * referenceDepthMeters) / trialDepth;
}

interface ResolvedPoint {
  label: string;
  z: number;
  s: number;
  noiseRatio: number;
  boxAspectLogDiff: number;
  referenceBox?: NormalizedBox;
  trialBox?: NormalizedBox;
}

function roundToStep(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.round(value / step) * step;
}

/**
 * Exact 2-point closed-form solver matching Prompt 3:
 * d = (S_near - S_far) / (S_near / Z_near - S_far / Z_far)
 * q = S_i * (1 - d / Z_i)
 */
function solveTwoPoints(
  near: { z: number; s: number },
  far: { z: number; s: number },
  minNormDenom: number
): { ok: true; d: number; q: number } | { ok: false; reason: string } {
  const termNear = near.s / near.z;
  const termFar = far.s / far.z;
  const denom = termNear - termFar;
  const maxTerm = Math.max(Math.abs(termNear), Math.abs(termFar));

  if (!Number.isFinite(denom) || maxTerm === 0 || Math.abs(denom) / maxTerm < minNormDenom) {
    return {
      ok: false,
      reason: 'Near-singular pinhole denominator (scale ratio nearly matches depth ratio).',
    };
  }

  const d = (near.s - far.s) / denom;
  const qNear = near.s * (1 - d / near.z);
  const qFar = far.s * (1 - d / far.z);
  const q = (qNear + qFar) / 2;

  if (!Number.isFinite(d) || !Number.isFinite(q)) {
    return { ok: false, reason: 'Solver produced non-finite estimates.' };
  }
  return { ok: true, d, q };
}

/**
 * Exact linear least-squares fit for N >= 2 landmarks using the linearized pinhole identity:
 *   q + (S_i / Z_i) * d = S_i
 * Reduces to the exact 2-point closed-form formula when N = 2.
 */
function solveLeastSquares(
  points: Array<{ z: number; s: number }>,
  minNormDenom: number
): { ok: true; d: number; q: number } | { ok: false; reason: string } {
  if (points.length === 2) {
    const sorted = [...points].sort((a, b) => a.z - b.z);
    return solveTwoPoints(sorted[0], sorted[1], minNormDenom);
  }

  // Normal equations for A * [q, d]^T = y where A_i = [1, a_i], a_i = S_i / Z_i, y_i = S_i
  const n = points.length;
  let sumA = 0;
  let sumA2 = 0;
  let sumY = 0;
  let sumAY = 0;

  for (const p of points) {
    const a = p.s / p.z;
    sumA += a;
    sumA2 += a * a;
    sumY += p.s;
    sumAY += a * p.s;
  }

  const det = n * sumA2 - sumA * sumA;
  const scaleNorm = n * sumA2;
  if (!Number.isFinite(det) || scaleNorm <= 0 || Math.abs(det) / scaleNorm < minNormDenom * minNormDenom) {
    return {
      ok: false,
      reason: 'Ill-conditioned landmark depth/scale geometry for least-squares fit.',
    };
  }

  const q = (sumA2 * sumY - sumA * sumAY) / det;
  const d = (n * sumAY - sumA * sumY) / det;

  if (!Number.isFinite(d) || !Number.isFinite(q)) {
    return { ok: false, reason: 'Least-squares fit produced non-finite values.' };
  }
  return { ok: true, d, q };
}

function isPhysicallyPlausible(
  d: number,
  q: number,
  minZ: number,
  maxZ: number
): { ok: true } | { ok: false; reason: string } {
  if (d >= 0.85 * minZ) {
    return {
      ok: false,
      reason: `Estimated forward displacement (${d.toFixed(2)} m) places the camera too close to or past the near plane (${minZ.toFixed(2)} m).`,
    };
  }
  const maxReasonableBack = Math.max(10, 4 * maxZ);
  if (d < -maxReasonableBack) {
    return {
      ok: false,
      reason: `Estimated backward displacement (${d.toFixed(2)} m) is physically implausible for this scene.`,
    };
  }
  if (q < 0.2 || q > 8.0) {
    return {
      ok: false,
      reason: `Estimated effective zoom ratio (${q.toFixed(2)}×) is outside plausible camera framing bounds.`,
    };
  }
  return { ok: true };
}

function validateBoxSpanAndClipping(box: NormalizedBox): {
  ok: boolean;
  minSpan: number;
  reason?: string;
} {
  const vals = [box.ymin, box.xmin, box.ymax, box.xmax];
  if (vals.some((v) => !Number.isFinite(v))) {
    return { ok: false, minSpan: 0, reason: 'Box has non-finite coordinates.' };
  }
  if (box.ymin < 0 || box.xmin < 0 || box.ymax > 1000 || box.xmax > 1000) {
    return { ok: false, minSpan: 0, reason: 'Box is out of [0, 1000] bounds.' };
  }
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  const minSpan = Math.min(w, h);
  if (w < 15 || h < 15) {
    return {
      ok: false,
      minSpan,
      reason: `Landmark box is too small (${w.toFixed(1)}×${h.toFixed(1)}) for stable calibrated math.`,
    };
  }
  if (box.ymin <= 3 || box.xmin <= 3 || box.ymax >= 997 || box.xmax >= 997) {
    return {
      ok: false,
      minSpan,
      reason: 'Landmark box is clipped by the image border.',
    };
  }
  return { ok: true, minSpan };
}

function buildQualitativeFallback(
  points: ResolvedPoint[],
  options: CalibratedSolveOptions
): QualitativeGeometryResult | undefined {
  if (!options.referenceImage || !options.trialImage || points.length < 2) {
    return undefined;
  }
  const sorted = [...points].sort((a, b) => a.z - b.z);
  const near = sorted[0];
  const far = sorted[sorted.length - 1];
  if (!near.referenceBox || !near.trialBox || !far.referenceBox || !far.trialBox) {
    return undefined;
  }
  const nearLandmark: LandmarkCorrespondence = {
    label: near.label,
    referenceBox: near.referenceBox,
    trialBox: near.trialBox,
  };
  const farLandmark: LandmarkCorrespondence = {
    label: far.label,
    referenceBox: far.referenceBox,
    trialBox: far.trialBox,
  };
  return evaluateQualitativeGeometry({
    referenceImage: options.referenceImage,
    trialImage: options.trialImage,
    nearLandmark,
    farLandmark,
    scaleBasis: options.scaleBasis,
  });
}

function makeUnstableResult(
  reason: string,
  measuredLandmarks: Array<{ label: string; depthMeters: number; scale: number }>,
  partial?: Partial<CalibratedAxialResult>,
  qualitativeFallback?: QualitativeGeometryResult
): CalibratedAxialResult {
  return {
    ok: false,
    stable: false,
    fallbackToQualitative: true,
    reason,
    displacementMeters: partial?.displacementMeters ?? null,
    forwardCorrectionMeters: partial?.forwardCorrectionMeters ?? null,
    roundedMoveMeters: null,
    moveDirection: null,
    effectiveZoomRatioQ: partial?.effectiveZoomRatioQ ?? null,
    restoreEffectiveZoomFactor: partial?.restoreEffectiveZoomFactor ?? null,
    headline:
      qualitativeFallback?.headline ??
      'Calibrated distance is uncertain — use qualitative guidance or re-confirm landmarks.',
    explanation: reason,
    sensitivity: partial?.sensitivity ?? {
      dMin: null,
      dMax: null,
      dHalfWidth: null,
      qMin: null,
      qMax: null,
      qHalfWidth: null,
      signStable: false,
      magnitudeStable: false,
      scaleNoiseRatios: [],
    },
    heldOutChecks: partial?.heldOutChecks ?? [],
    measuredLandmarks,
    qualitativeFallback,
  };
}

/**
 * Pure, separately testable Prompt 3 calibrated axial pinhole solver.
 *
 * Conventions:
 * - Z_i > 0: measured reference depth from camera to landmark plane (metres)
 * - d: trial camera forward displacement toward scene (d < 0 => trial is farther back)
 * - forwardCorrectionMeters = -d (+ => photographer should move forward/closer)
 * - q: trial effective focal length / reference effective focal length on the same framing basis
 * - restoreEffectiveZoomFactor = 1 / q (relative to trial effective framing)
 */
export function solveCalibratedAxialMotion(
  landmarks: CalibratedLandmarkInput[],
  options: CalibratedSolveOptions = {}
): CalibratedAxialResult {
  const cfg = { ...DEFAULT_CALIBRATION_OPTIONS, ...options };

  if (!Array.isArray(landmarks) || landmarks.length < 2) {
    return makeUnstableResult(
      'Calibrated mode requires at least two measured static landmarks at distinct depths.',
      []
    );
  }

  // If image dimensions are provided, enforce valid dimensions and matching aspect/framing first
  if (options.referenceImage || options.trialImage) {
    const refOk =
      !!options.referenceImage &&
      Number.isFinite(options.referenceImage.width) &&
      Number.isFinite(options.referenceImage.height) &&
      options.referenceImage.width > 0 &&
      options.referenceImage.height > 0;
    const trialOk =
      !!options.trialImage &&
      Number.isFinite(options.trialImage.width) &&
      Number.isFinite(options.trialImage.height) &&
      options.trialImage.width > 0 &&
      options.trialImage.height > 0;

    if (options.referenceImage && !refOk) {
      return makeUnstableResult('Reference image dimensions are invalid.', []);
    }
    if (options.trialImage && !trialOk) {
      return makeUnstableResult('Trial image dimensions are invalid.', []);
    }
    if (refOk && trialOk && options.referenceImage && options.trialImage) {
      const aspectRef = options.referenceImage.width / options.referenceImage.height;
      const aspectTrial = options.trialImage.width / options.trialImage.height;
      if (Math.abs(Math.log(aspectTrial / aspectRef)) > 0.08) {
        return makeUnstableResult(
          'Reference and trial photos have different aspect ratios or crops; calibrated math requires comparable framing.',
          []
        );
      }
    }
  }

  const resolved: ResolvedPoint[] = [];

  for (const lm of landmarks) {
    if (!Number.isFinite(lm.referenceDepthMeters) || lm.referenceDepthMeters <= 0) {
      return makeUnstableResult(
        `Landmark "${lm.label}" has an invalid measured reference depth (${lm.referenceDepthMeters}).`,
        []
      );
    }

    let scale: number;
    let noiseRatio: number;
    let boxAspectLogDiff = 0;

    if (
      lm.scaleUncertaintyRatio !== undefined &&
      (!Number.isFinite(lm.scaleUncertaintyRatio) ||
        lm.scaleUncertaintyRatio <= 0 ||
        lm.scaleUncertaintyRatio >= 0.5)
    ) {
      return makeUnstableResult(
        `Landmark "${lm.label}" has an invalid scale uncertainty (${lm.scaleUncertaintyRatio}).`,
        []
      );
    }

    if (typeof lm.scale === 'number') {
      if (!Number.isFinite(lm.scale) || lm.scale <= 0) {
        return makeUnstableResult(
          `Landmark "${lm.label}" has an invalid scale ratio (${lm.scale}).`,
          []
        );
      }
      scale = lm.scale;
      noiseRatio = lm.scaleUncertaintyRatio ?? cfg.minRelativeScaleNoise;
    } else if (lm.referenceBox && lm.trialBox) {
      if (!options.referenceImage || !options.trialImage) {
        return makeUnstableResult(
          'Image dimensions are required when solving calibrated motion from landmark boxes.',
          []
        );
      }
      const refCheck = validateBoxSpanAndClipping(lm.referenceBox);
      const trialCheck = validateBoxSpanAndClipping(lm.trialBox);
      if (!refCheck.ok) {
        return makeUnstableResult(`Landmark "${lm.label}" (reference): ${refCheck.reason}`, []);
      }
      if (!trialCheck.ok) {
        return makeUnstableResult(`Landmark "${lm.label}" (trial): ${trialCheck.reason}`, []);
      }

      const refM = measureIsotropicBox(lm.referenceBox, options.referenceImage, cfg.scaleBasis);
      const trialM = measureIsotropicBox(lm.trialBox, options.trialImage, cfg.scaleBasis);
      scale = trialM.size / refM.size;

      const refBoxAspect = refM.widthIso / refM.heightIso;
      const trialBoxAspect = trialM.widthIso / trialM.heightIso;
      boxAspectLogDiff = Math.abs(Math.log(trialBoxAspect / refBoxAspect));

      if (boxAspectLogDiff > cfg.maxBoxAspectDistortionLog) {
        return makeUnstableResult(
          `Landmark "${lm.label}" shows strong shape distortion between photos (likely rotation, tilt, or partial occlusion).`,
          []
        );
      }

      // Estimate relative scale uncertainty from box edge noise in both reference & trial boxes
      const refRelNoise = cfg.boxEdgeNoiseUnits / refCheck.minSpan;
      const trialRelNoise = cfg.boxEdgeNoiseUnits / trialCheck.minSpan;
      const boxNoise = Math.hypot(refRelNoise, trialRelNoise);
      noiseRatio = lm.scaleUncertaintyRatio ?? Math.max(cfg.minRelativeScaleNoise, boxNoise);
    } else {
      return makeUnstableResult(
        `Landmark "${lm.label}" is missing both a direct scale and reference/trial boxes.`,
        []
      );
    }

    resolved.push({
      label: lm.label,
      z: lm.referenceDepthMeters,
      s: scale,
      noiseRatio,
      boxAspectLogDiff,
      referenceBox: lm.referenceBox,
      trialBox: lm.trialBox,
    });
  }

  resolved.sort((a, b) => a.z - b.z);
  const measuredLandmarks = resolved.map((r) => ({
    label: r.label,
    depthMeters: r.z,
    scale: r.s,
  }));
  const qualFallback = buildQualitativeFallback(resolved, options);

  const minZ = resolved[0].z;
  const maxZ = resolved[resolved.length - 1].z;

  if (maxZ / minZ < cfg.minDepthRatio) {
    return makeUnstableResult(
      `Measured depths (${minZ.toFixed(2)} m and ${maxZ.toFixed(2)} m) are too close together for a stable calibrated estimate (need at least ${cfg.minDepthRatio.toFixed(2)}× depth separation).`,
      measuredLandmarks,
      undefined,
      qualFallback
    );
  }

  // Primary fit
  const primary = solveLeastSquares(resolved, cfg.minNormalizedDenominator);
  if (!primary.ok) {
    return makeUnstableResult(primary.reason, measuredLandmarks, undefined, qualFallback);
  }

  const plausible = isPhysicallyPlausible(primary.d, primary.q, minZ, maxZ);
  if (!plausible.ok) {
    return makeUnstableResult(
      plausible.reason,
      measuredLandmarks,
      {
        displacementMeters: primary.d,
        forwardCorrectionMeters: -primary.d,
        effectiveZoomRatioQ: primary.q,
        restoreEffectiveZoomFactor: primary.q > 0 ? 1 / primary.q : null,
      },
      qualFallback
    );
  }

  // Multi-landmark held-out (leave-one-out) consistency check when N >= 3
  const heldOutChecks: HeldOutCheck[] = [];
  if (resolved.length >= 3) {
    for (let i = 0; i < resolved.length; i++) {
      const held = resolved[i];
      const train = resolved.filter((_, idx) => idx !== i);
      const trainMinZ = Math.min(...train.map((t) => t.z));
      const trainMaxZ = Math.max(...train.map((t) => t.z));
      if (trainMaxZ / trainMinZ < 1.1) {
        continue;
      }
      const subFit = solveLeastSquares(train, cfg.minNormalizedDenominator);
      if (!subFit.ok || held.z - subFit.d <= 0) {
        heldOutChecks.push({
          label: held.label,
          observedScale: held.s,
          predictedScale: Number.NaN,
          relativeError: Number.POSITIVE_INFINITY,
          consistent: false,
        });
        continue;
      }
      const predictedScale = (subFit.q * held.z) / (held.z - subFit.d);
      const relativeError = Math.abs(predictedScale - held.s) / held.s;
      heldOutChecks.push({
        label: held.label,
        observedScale: held.s,
        predictedScale,
        relativeError,
        consistent: relativeError <= cfg.maxHeldOutScaleError,
      });
    }

    const inconsistent = heldOutChecks.find((c) => !c.consistent);
    if (inconsistent) {
      const errorDesc = Number.isFinite(inconsistent.relativeError)
        ? `disagreed with the other landmarks by ${Math.round(inconsistent.relativeError * 100)}% in apparent scale`
        : 'could not be predicted consistently from the other landmarks';
      return makeUnstableResult(
        `Multi-landmark consistency check failed: "${inconsistent.label}" ${errorDesc}. Re-confirm landmark boxes or depths.`,
        measuredLandmarks,
        {
          displacementMeters: primary.d,
          forwardCorrectionMeters: -primary.d,
          effectiveZoomRatioQ: primary.q,
          restoreEffectiveZoomFactor: 1 / primary.q,
          heldOutChecks,
        },
        qualFallback
      );
    }
  }

  // Perturbation sensitivity analysis across worst-case ±scale uncertainty corners.
  // For N <= 4 enumerate all 2^N corners; for N > 4 perturb each landmark individually + opposing near/far groups.
  const perturbedDs: number[] = [];
  const perturbedQs: number[] = [];
  let perturbationBroke = false;

  const cornerMasks: number[][] = [];
  if (resolved.length <= 4) {
    const count = 1 << resolved.length;
    for (let mask = 0; mask < count; mask++) {
      const signs: number[] = [];
      for (let bit = 0; bit < resolved.length; bit++) {
        signs.push((mask & (1 << bit)) !== 0 ? 1 : -1);
      }
      cornerMasks.push(signs);
    }
  } else {
    for (let i = 0; i < resolved.length; i++) {
      const plus = resolved.map((_, idx) => (idx === i ? 1 : 0));
      const minus = resolved.map((_, idx) => (idx === i ? -1 : 0));
      cornerMasks.push(plus, minus);
    }
    const mid = Math.floor(resolved.length / 2);
    cornerMasks.push(
      resolved.map((_, idx) => (idx < mid ? 1 : -1)),
      resolved.map((_, idx) => (idx < mid ? -1 : 1))
    );
  }

  for (const signs of cornerMasks) {
    const perturbed = resolved.map((p, idx) => ({
      z: p.z,
      s: p.s * (1 + signs[idx] * p.noiseRatio),
    }));
    const fit = solveLeastSquares(perturbed, cfg.minNormalizedDenominator * 0.5);
    if (!fit.ok || !isPhysicallyPlausible(fit.d, fit.q, minZ, maxZ).ok) {
      perturbationBroke = true;
      break;
    }
    perturbedDs.push(fit.d);
    perturbedQs.push(fit.q);
  }

  if (perturbationBroke || perturbedDs.length === 0) {
    return makeUnstableResult(
      'Small plausible measurement errors cause the calibrated estimate to break down. Falling back to qualitative guidance.',
      measuredLandmarks,
      {
        displacementMeters: primary.d,
        forwardCorrectionMeters: -primary.d,
        effectiveZoomRatioQ: primary.q,
        restoreEffectiveZoomFactor: 1 / primary.q,
        heldOutChecks,
      },
      qualFallback
    );
  }

  const dMin = Math.min(...perturbedDs);
  const dMax = Math.max(...perturbedDs);
  const dHalfWidth = (dMax - dMin) / 2;
  const qMin = Math.min(...perturbedQs);
  const qMax = Math.max(...perturbedQs);
  const qHalfWidth = (qMax - qMin) / 2;

  const isZoomOnly =
    Math.abs(primary.d) <= cfg.axialDeadbandMeters &&
    Math.max(Math.abs(dMin), Math.abs(dMax)) <= cfg.zoomOnlyMaxBoundMeters;

  const signStable = isZoomOnly
    ? true
    : (dMin > 0 && dMax > 0) || (dMin < 0 && dMax < 0);

  const magnitudeStable = isZoomOnly
    ? qHalfWidth / primary.q <= 0.12
    : dHalfWidth <= Math.max(0.08, 0.45 * Math.abs(primary.d)) &&
      qHalfWidth / primary.q <= 0.2;

  const sensitivity = {
    dMin,
    dMax,
    dHalfWidth,
    qMin,
    qMax,
    qHalfWidth,
    signStable,
    magnitudeStable,
    scaleNoiseRatios: resolved.map((r) => r.noiseRatio),
  };

  if (!signStable || !magnitudeStable) {
    return makeUnstableResult(
      `Calibrated estimate is too sensitive to small box noise (d = ${primary.d.toFixed(2)} m ± ${dHalfWidth.toFixed(2)} m). Falling back to qualitative guidance.`,
      measuredLandmarks,
      {
        displacementMeters: primary.d,
        forwardCorrectionMeters: -primary.d,
        effectiveZoomRatioQ: primary.q,
        restoreEffectiveZoomFactor: 1 / primary.q,
        sensitivity,
        heldOutChecks,
      },
      qualFallback
    );
  }

  const forwardCorrection = -primary.d; // positive => move forward/closer
  const restoreZoomFactor = 1 / primary.q;
  const rawRoundedMove = roundToStep(
    Math.abs(forwardCorrection),
    cfg.distanceRoundingMeters
  );
  const roundedMove = isZoomOnly
    ? 0
    : Math.max(cfg.distanceRoundingMeters, rawRoundedMove);
  const roundedRestoreZoom = Math.round(restoreZoomFactor * 100) / 100;

  let moveDirection: 'forward' | 'backward' | 'hold';
  let headline: string;
  let explanation: string;

  if (isZoomOnly) {
    moveDirection = 'hold';
    if (Math.abs(primary.q - 1) < 0.04) {
      headline = 'Hold position — distance and effective framing match.';
      explanation = `Estimated axial shift is near 0.00 m (±${dHalfWidth.toFixed(2)} m) with effective framing ratio ${primary.q.toFixed(2)}×.`;
    } else if (primary.q > 1) {
      headline = `Stay here and widen framing to about ${roundedRestoreZoom.toFixed(2)}× of the trial zoom.`;
      explanation = `Camera distance matches the reference (within ±${dHalfWidth.toFixed(2)} m), while effective framing is ${primary.q.toFixed(2)}× tighter. Effective framing ratio is relative to the trial shot because lens switches and crops vary.`;
    } else {
      headline = `Stay here and tighten framing to about ${roundedRestoreZoom.toFixed(2)}× of the trial zoom.`;
      explanation = `Camera distance matches the reference (within ±${dHalfWidth.toFixed(2)} m), while effective framing is ${primary.q.toFixed(2)}× wider. Effective framing ratio is relative to the trial shot because lens switches and crops vary.`;
    }
  } else if (forwardCorrection > 0) {
    moveDirection = 'forward';
    const zoomNote =
      Math.abs(restoreZoomFactor - 1) >= 0.06
        ? `, then set effective framing to ~${roundedRestoreZoom.toFixed(2)}× of trial`
        : '';
    headline = `Move forward ~${roundedMove.toFixed(2)} m${zoomNote}.`;
    explanation = `Trial camera is about ${roundedMove.toFixed(2)} m (±${dHalfWidth.toFixed(2)} m) farther back than reference (d = ${primary.d.toFixed(2)} m) with effective framing ratio q = ${primary.q.toFixed(2)}× (restore factor 1/q ≈ ${roundedRestoreZoom.toFixed(2)}× relative to trial).`;
  } else {
    moveDirection = 'backward';
    const zoomNote =
      Math.abs(restoreZoomFactor - 1) >= 0.06
        ? `, then set effective framing to ~${roundedRestoreZoom.toFixed(2)}× of trial`
        : '';
    headline = `Move back ~${roundedMove.toFixed(2)} m${zoomNote}.`;
    explanation = `Trial camera is about ${roundedMove.toFixed(2)} m (±${dHalfWidth.toFixed(2)} m) closer than reference (d = +${primary.d.toFixed(2)} m) with effective framing ratio q = ${primary.q.toFixed(2)}× (restore factor 1/q ≈ ${roundedRestoreZoom.toFixed(2)}× relative to trial).`;
  }

  return {
    ok: true,
    stable: true,
    fallbackToQualitative: false,
    displacementMeters: primary.d,
    forwardCorrectionMeters: forwardCorrection,
    roundedMoveMeters: isZoomOnly ? 0 : roundedMove,
    moveDirection,
    effectiveZoomRatioQ: primary.q,
    restoreEffectiveZoomFactor: restoreZoomFactor,
    headline,
    explanation,
    sensitivity,
    heldOutChecks,
    measuredLandmarks,
  };
}
