import type {
  ImageDimensions,
  LandmarkCorrespondence,
  NormalizedBox,
} from './types.js';

export type ScaleBasis = 'geometricMean' | 'diagonal' | 'width' | 'height';

/**
 * Finite set of deterministic cue IDs shared between the UI (Prompt 2)
 * and fixed-phrase Gemini TTS voice cues (Prompt 4A).
 */
export type GuidanceCueId =
  | 'HOLD_CLOSE'
  | 'MOVE_CLOSER'
  | 'MOVE_CLOSER_AND_WIDEN'
  | 'MOVE_BACK'
  | 'MOVE_BACK_AND_ZOOM_IN'
  | 'ZOOM_OUT'
  | 'ZOOM_IN'
  | 'REFRAME_LEFT'
  | 'REFRAME_RIGHT'
  | 'REFRAME_UP'
  | 'REFRAME_DOWN'
  | 'UNCLEAR_MISSING_ANCHOR'
  | 'UNCLEAR_ASPECT_MISMATCH'
  | 'UNCLEAR_LANDMARK_DISTORTION'
  | 'UNCLEAR_WEAK_SEPARATION';

export type GuidanceSeverity = 'ready' | 'adjust' | 'unclear';

export interface GeometryThresholds {
  /** Maximum allowed log aspect ratio mismatch between reference and trial images (e.g. 0.08 ≈ 8.3%). */
  maxAspectLogDiff: number;
  /** Minimum box span in [0..1000] space along width and height for reliable scale measurement. */
  minBoxSpan: number;
  /** Edge margin in [0..1000] space; boxes touching [0..margin] or [1000-margin..1000] are clipped. */
  edgeClipMargin: number;
  /** Maximum allowed log change in an individual landmark's width/height ratio (detects heavy rotation/occlusion/mismatch). */
  maxBoxAspectDistortionLog: number;
  /**
   * Minimum parallax divergence |ln(S_near / S_far)| to assert a camera forward/backward movement.
   * Default 0.065 (~6.7% relative scale split between near and far).
   */
  parallaxLogThreshold: number;
  /**
   * Minimum uniform scale change |ln(S_mean)| to assert a zoom/framing change when parallax is small.
   * Default 0.06 (~6.2% scale change).
   */
  zoomLogThreshold: number;
  /**
   * Secondary zoom-recheck threshold used alongside a forward/backward move cue.
   * e.g., moved back and zoomed in to keep subject roughly same size (S_far > 1.07).
   */
  recheckZoomLogThreshold: number;
  /**
   * Maximum allowed normalized center offset (in fraction of image diagonal, 0..1)
   * to confirm framing/position agreement when scales are nearly unchanged.
   */
  maxCenterOffsetForClose: number;
  /**
   * Minimum mean IoU between reference and trial anchor boxes required alongside low center offset
   * before claiming HOLD_CLOSE.
   */
  minAnchorIoUForClose: number;
  /**
   * Minimum separation between near and far boxes or scale signal guard.
   * If both boxes heavily overlap (IoU > maxNearFarOverlapIoU), warn weak depth separation.
   */
  maxNearFarOverlapIoU: number;
}

export const DEFAULT_GEOMETRY_THRESHOLDS: Readonly<GeometryThresholds> = {
  maxAspectLogDiff: 0.08,
  minBoxSpan: 15,
  edgeClipMargin: 3,
  maxBoxAspectDistortionLog: 0.35,
  parallaxLogThreshold: 0.065,
  zoomLogThreshold: 0.06,
  recheckZoomLogThreshold: 0.07,
  maxCenterOffsetForClose: 0.065,
  minAnchorIoUForClose: 0.55,
  maxNearFarOverlapIoU: 0.75,
};

export interface AnchorMeasurement {
  label: string;
  scale: number; // S = trial apparent size / reference apparent size
  referenceSize: number; // in diagonal-normalized isotropic units
  trialSize: number;
  boxAspectLogDiff: number;
  /** Center shift (trial - reference) in [0..1] normalized coordinates */
  dx: number;
  dy: number;
  centerDistance: number;
  iou: number;
  manuallyConfirmed: boolean;
}

export interface QualitativeGeometryInput {
  referenceImage: ImageDimensions;
  trialImage: ImageDimensions;
  nearLandmark: (LandmarkCorrespondence & { manuallyConfirmed?: boolean }) | null;
  farLandmark: (LandmarkCorrespondence & { manuallyConfirmed?: boolean }) | null;
  scaleBasis?: ScaleBasis;
  thresholds?: Partial<GeometryThresholds>;
}

export interface QualitativeGeometryResult {
  cueId: GuidanceCueId;
  severity: GuidanceSeverity;
  /** Short, direct instruction for the photographer (and TTS). */
  headline: string;
  /** Secondary follow-up hint if applicable (e.g. "Then recheck zoom once you step closer."). */
  followUp?: string;
  /** Concise explanation for the "Why this cue" panel. */
  why: string;
  /** Action hint when result is unclear (e.g. retake or manually confirm anchors). */
  needsManualConfirmation: boolean;
  /** True if either anchor was manually adjusted/confirmed by the user. */
  manuallyConfirmed: boolean;
  measurements: {
    sNear: number | null;
    sFar: number | null;
    /** Parallax ratio P = S_near / S_far (< 1 means trial camera is farther back -> move closer) */
    parallaxRatio: number | null;
    /** Geometric mean scale = sqrt(S_near * S_far) */
    meanScale: number | null;
    aspectRatioRef: number | null;
    aspectRatioTrial: number | null;
    near: AnchorMeasurement | null;
    far: AnchorMeasurement | null;
  };
  thresholdsUsed: GeometryThresholds;
}

const BANNED_SUBJECT_LABEL_RE =
  /\b(person|people|human|man|woman|boy|girl|child|friend|subject|face|head|hand|arm|leg|body|shirt|jacket|dress|hair|selfie|pose)\b/i;

function isValidDimensions(dim: ImageDimensions | null | undefined): boolean {
  return (
    !!dim &&
    Number.isFinite(dim.width) &&
    Number.isFinite(dim.height) &&
    dim.width > 0 &&
    dim.height > 0
  );
}

function isBoxValidForGeometry(
  box: NormalizedBox | null | undefined,
  thresholds: GeometryThresholds
): { ok: boolean; reason?: string } {
  if (!box) return { ok: false, reason: 'Box is missing.' };
  const vals = [box.ymin, box.xmin, box.ymax, box.xmax];
  if (vals.some((v) => !Number.isFinite(v))) {
    return { ok: false, reason: 'Box contains non-finite coordinates.' };
  }
  if (box.ymin < 0 || box.xmin < 0 || box.ymax > 1000 || box.xmax > 1000) {
    return { ok: false, reason: 'Box coordinates are outside [0, 1000].' };
  }
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  if (w < thresholds.minBoxSpan || h < thresholds.minBoxSpan) {
    return {
      ok: false,
      reason: `Box span (${w.toFixed(1)}×${h.toFixed(1)}) is too small for reliable geometry.`,
    };
  }
  const m = thresholds.edgeClipMargin;
  if (box.ymin <= m || box.xmin <= m || box.ymax >= 1000 - m || box.xmax >= 1000 - m) {
    return {
      ok: false,
      reason: 'Landmark touches or is clipped by the image edge.',
    };
  }
  return { ok: true };
}

/**
 * Converts a [0..1000] box into isotropic units normalized by image diagonal
 * so box size is invariant to pixel resolution and respects image aspect ratio.
 */
export function measureIsotropicBox(
  box: NormalizedBox,
  image: ImageDimensions,
  basis: ScaleBasis = 'geometricMean'
): {
  size: number;
  widthIso: number;
  heightIso: number;
  centerX: number;
  centerY: number;
} {
  const diag = Math.hypot(image.width, image.height);
  const widthIso = ((box.xmax - box.xmin) / 1000) * (image.width / diag);
  const heightIso = ((box.ymax - box.ymin) / 1000) * (image.height / diag);

  let size: number;
  switch (basis) {
    case 'width':
      size = widthIso;
      break;
    case 'height':
      size = heightIso;
      break;
    case 'diagonal':
      size = Math.hypot(widthIso, heightIso);
      break;
    case 'geometricMean':
    default:
      size = Math.sqrt(widthIso * heightIso);
      break;
  }

  return {
    size,
    widthIso,
    heightIso,
    centerX: (box.xmin + box.xmax) / 2000,
    centerY: (box.ymin + box.ymax) / 2000,
  };
}

export function computeBoxIoU(a: NormalizedBox, b: NormalizedBox): number {
  const interYmin = Math.max(a.ymin, b.ymin);
  const interXmin = Math.max(a.xmin, b.xmin);
  const interYmax = Math.min(a.ymax, b.ymax);
  const interXmax = Math.min(a.xmax, b.xmax);
  const interH = Math.max(0, interYmax - interYmin);
  const interW = Math.max(0, interXmax - interXmin);
  const interArea = interW * interH;
  const areaA = Math.max(0, a.xmax - a.xmin) * Math.max(0, a.ymax - a.ymin);
  const areaB = Math.max(0, b.xmax - b.xmin) * Math.max(0, b.ymax - b.ymin);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

function measureAnchor(
  landmark: LandmarkCorrespondence & { manuallyConfirmed?: boolean },
  refImg: ImageDimensions,
  trialImg: ImageDimensions,
  basis: ScaleBasis
): AnchorMeasurement {
  const refM = measureIsotropicBox(landmark.referenceBox, refImg, basis);
  const trialM = measureIsotropicBox(landmark.trialBox, trialImg, basis);
  const scale = trialM.size / refM.size;
  const refAspect = refM.widthIso / refM.heightIso;
  const trialAspect = trialM.widthIso / trialM.heightIso;
  const boxAspectLogDiff = Math.abs(Math.log(trialAspect / refAspect));
  const dx = trialM.centerX - refM.centerX;
  const dy = trialM.centerY - refM.centerY;
  const centerDistance = Math.hypot(dx, dy);
  const iou = computeBoxIoU(landmark.referenceBox, landmark.trialBox);

  return {
    label: landmark.label,
    scale,
    referenceSize: refM.size,
    trialSize: trialM.size,
    boxAspectLogDiff,
    dx,
    dy,
    centerDistance,
    iou,
    manuallyConfirmed: Boolean(landmark.manuallyConfirmed),
  };
}

function pctChange(scale: number): string {
  const pct = Math.round((scale - 1) * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

/**
 * Pure, separately testable Prompt 2 qualitative geometry evaluator.
 *
 * Sign conventions (verified against the pinhole model S_i = q * Z_i / (Z_i - d)):
 * - S_near < S_far (P = S_near / S_far < 1): trial camera moved AWAY (d < 0) => cue MOVE CLOSER.
 * - S_near > S_far (P = S_near / S_far > 1): trial camera moved TOWARD (d > 0) => cue STEP BACK.
 * - S_near ≈ S_far > 1: same position, zoomed IN => cue ZOOM OUT.
 * - S_near ≈ S_far < 1: same position, zoomed OUT => cue ZOOM IN.
 * - S_near ≈ S_far ≈ 1: require framing/position agreement before cueing HOLD_CLOSE;
 *   otherwise cue directional re-aim (landmark shifted right in trial => aim right).
 */
export function evaluateQualitativeGeometry(
  input: QualitativeGeometryInput
): QualitativeGeometryResult {
  const thresholds: GeometryThresholds = {
    ...DEFAULT_GEOMETRY_THRESHOLDS,
    ...(input.thresholds ?? {}),
  };
  const basis: ScaleBasis = input.scaleBasis ?? 'geometricMean';
  const manuallyConfirmed = Boolean(
    input.nearLandmark?.manuallyConfirmed || input.farLandmark?.manuallyConfirmed
  );

  const emptyMeasurements = {
    sNear: null,
    sFar: null,
    parallaxRatio: null,
    meanScale: null,
    aspectRatioRef: isValidDimensions(input.referenceImage)
      ? input.referenceImage.width / input.referenceImage.height
      : null,
    aspectRatioTrial: isValidDimensions(input.trialImage)
      ? input.trialImage.width / input.trialImage.height
      : null,
    near: null,
    far: null,
  };

  if (!isValidDimensions(input.referenceImage) || !isValidDimensions(input.trialImage)) {
    return {
      cueId: 'UNCLEAR_ASPECT_MISMATCH',
      severity: 'unclear',
      headline: 'Could not read image framing dimensions.',
      why: 'Reference or trial photo dimensions are missing or invalid.',
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  const aspectRef = input.referenceImage.width / input.referenceImage.height;
  const aspectTrial = input.trialImage.width / input.trialImage.height;
  const aspectLogDiff = Math.abs(Math.log(aspectTrial / aspectRef));

  if (aspectLogDiff > thresholds.maxAspectLogDiff) {
    return {
      cueId: 'UNCLEAR_ASPECT_MISMATCH',
      severity: 'unclear',
      headline: 'Match the photo orientation and crop, then retake.',
      why: `Reference aspect ratio (${aspectRef.toFixed(2)}) and trial aspect ratio (${aspectTrial.toFixed(2)}) do not match closely enough for reliable scale comparison.`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  if (!input.nearLandmark || !input.farLandmark) {
    const missing = !input.nearLandmark && !input.farLandmark
      ? 'both near and far static landmarks'
      : !input.nearLandmark
        ? 'the foreground (near) static landmark'
        : 'the background (far) static landmark';
    return {
      cueId: 'UNCLEAR_MISSING_ANCHOR',
      severity: 'unclear',
      headline: 'Retake or confirm the missing static landmark.',
      why: `Could not match ${missing} across both photos (it may be occluded or out of frame).`,
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  // Defense-in-depth: never allow a person/subject label to drive camera cues
  if (
    BANNED_SUBJECT_LABEL_RE.test(input.nearLandmark.label) ||
    BANNED_SUBJECT_LABEL_RE.test(input.farLandmark.label)
  ) {
    return {
      cueId: 'UNCLEAR_MISSING_ANCHOR',
      severity: 'unclear',
      headline: 'Choose rigid background and foreground objects, not people.',
      why: 'A moving person or pose cannot be used as a rigid geometry anchor. Retake or manually confirm static scene landmarks.',
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  // Validate all 4 boxes before computing scale
  const boxChecks = [
    { name: 'Near landmark (reference)', check: isBoxValidForGeometry(input.nearLandmark.referenceBox, thresholds) },
    { name: 'Near landmark (trial)', check: isBoxValidForGeometry(input.nearLandmark.trialBox, thresholds) },
    { name: 'Far landmark (reference)', check: isBoxValidForGeometry(input.farLandmark.referenceBox, thresholds) },
    { name: 'Far landmark (trial)', check: isBoxValidForGeometry(input.farLandmark.trialBox, thresholds) },
  ];
  const failedBox = boxChecks.find((b) => !b.check.ok);
  if (failedBox) {
    return {
      cueId: 'UNCLEAR_MISSING_ANCHOR',
      severity: 'unclear',
      headline: 'Keep both landmarks unclipped inside the frame and retake.',
      why: `${failedBox.name}: ${failedBox.check.reason}`,
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  // Guard against near and far landmarks actually being the same overlapping region
  const refNearFarIoU = computeBoxIoU(
    input.nearLandmark.referenceBox,
    input.farLandmark.referenceBox
  );
  const trialNearFarIoU = computeBoxIoU(
    input.nearLandmark.trialBox,
    input.farLandmark.trialBox
  );
  if (
    refNearFarIoU > thresholds.maxNearFarOverlapIoU &&
    trialNearFarIoU > thresholds.maxNearFarOverlapIoU
  ) {
    return {
      cueId: 'UNCLEAR_WEAK_SEPARATION',
      severity: 'unclear',
      headline: 'Pick a clearer foreground and background anchor pair.',
      why: 'The near and far boxes heavily overlap in both photos, leaving weak depth separation.',
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements: emptyMeasurements,
      thresholdsUsed: thresholds,
    };
  }

  const nearM = measureAnchor(
    input.nearLandmark,
    input.referenceImage,
    input.trialImage,
    basis
  );
  const farM = measureAnchor(
    input.farLandmark,
    input.referenceImage,
    input.trialImage,
    basis
  );

  const sNear = nearM.scale;
  const sFar = farM.scale;
  const parallaxRatio = sNear / sFar;
  const parallaxLog = Math.log(parallaxRatio);
  const meanScale = Math.sqrt(sNear * sFar);
  const meanScaleLog = Math.log(meanScale);

  const measurements = {
    sNear,
    sFar,
    parallaxRatio,
    meanScale,
    aspectRatioRef: aspectRef,
    aspectRatioTrial: aspectTrial,
    near: nearM,
    far: farM,
  };

  // Reject severe box shape distortion (partial occlusion, mismatched object, heavy camera roll)
  if (
    nearM.boxAspectLogDiff > thresholds.maxBoxAspectDistortionLog ||
    farM.boxAspectLogDiff > thresholds.maxBoxAspectDistortionLog
  ) {
    const culprit =
      nearM.boxAspectLogDiff >= farM.boxAspectLogDiff ? nearM.label : farM.label;
    return {
      cueId: 'UNCLEAR_LANDMARK_DISTORTION',
      severity: 'unclear',
      headline: 'Confirm the landmark boxes or take a steadier shot.',
      why: `"${culprit}" changed proportions sharply between photos, suggesting partial occlusion, heavy tilt, or a mismatched box.`,
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  // 1. Check depth parallax split first (S_near vs S_far)
  if (parallaxLog <= -thresholds.parallaxLogThreshold) {
    // S_near < S_far => trial camera moved AWAY from scene (d < 0) => cue MOVE CLOSER.
    // Because d < 0 always shrinks Z_far / (Z_far - d) < 1, S_far >= exp(recheckZoomLogThreshold)
    // mathematically guarantees q > S_far > 1 (zoomed in), even if S_near shrank slightly.
    const alsoZoomedIn = Math.log(sFar) >= thresholds.recheckZoomLogThreshold;

    if (alsoZoomedIn) {
      return {
        cueId: 'MOVE_CLOSER_AND_WIDEN',
        severity: 'adjust',
        headline: 'Move closer, then recheck zoom.',
        followUp: 'Step toward the subject and zoom out slightly to restore the background perspective.',
        why: `Near "${nearM.label}" scaled ${pctChange(sNear)} while far "${farM.label}" grew ${pctChange(sFar)} (S_near/S_far = ${parallaxRatio.toFixed(2)}). The camera is farther back and zoomed in.`,
        needsManualConfirmation: false,
        manuallyConfirmed,
        measurements,
        thresholdsUsed: thresholds,
      };
    }

    return {
      cueId: 'MOVE_CLOSER',
      severity: 'adjust',
      headline: 'Take one small step closer.',
      followUp:
        Math.abs(meanScaleLog) >= thresholds.recheckZoomLogThreshold
          ? 'Recheck framing or zoom after stepping closer.'
          : undefined,
      why: `Near "${nearM.label}" scaled ${pctChange(sNear)} versus far "${farM.label}" at ${pctChange(sFar)} (S_near/S_far = ${parallaxRatio.toFixed(2)}), indicating the camera is farther from the scene than the reference.`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  if (parallaxLog >= thresholds.parallaxLogThreshold) {
    // S_near > S_far => trial camera moved TOWARD scene (d > 0) => cue STEP BACK.
    // Because d > 0 always grows Z_far / (Z_far - d) > 1, S_far <= exp(-recheckZoomLogThreshold)
    // mathematically guarantees q < S_far < 1 (zoomed out), even if S_near grew slightly.
    const alsoZoomedOut = Math.log(sFar) <= -thresholds.recheckZoomLogThreshold;

    if (alsoZoomedOut) {
      return {
        cueId: 'MOVE_BACK_AND_ZOOM_IN',
        severity: 'adjust',
        headline: 'Step back, then recheck zoom.',
        followUp: 'Move away from the subject and zoom in slightly to restore the reference perspective.',
        why: `Near "${nearM.label}" scaled ${pctChange(sNear)} while far "${farM.label}" shrank ${pctChange(sFar)} (S_near/S_far = ${parallaxRatio.toFixed(2)}). The camera is closer and wider than the reference.`,
        needsManualConfirmation: false,
        manuallyConfirmed,
        measurements,
        thresholdsUsed: thresholds,
      };
    }

    return {
      cueId: 'MOVE_BACK',
      severity: 'adjust',
      headline: 'Take one small step back.',
      followUp:
        Math.abs(meanScaleLog) >= thresholds.recheckZoomLogThreshold
          ? 'Recheck framing or zoom after stepping back.'
          : undefined,
      why: `Near "${nearM.label}" scaled ${pctChange(sNear)} versus far "${farM.label}" at ${pctChange(sFar)} (S_near/S_far = ${parallaxRatio.toFixed(2)}), indicating the camera is closer to the scene than the reference.`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  // 2. Parallax is small (similar viewpoint distance) => check uniform zoom/crop change
  if (meanScaleLog >= thresholds.zoomLogThreshold) {
    return {
      cueId: 'ZOOM_OUT',
      severity: 'adjust',
      headline: 'Zoom out a little.',
      why: `Both "${nearM.label}" (${pctChange(sNear)}) and "${farM.label}" (${pctChange(sFar)}) grew by nearly the same factor, indicating tighter zoom from roughly the same spot.`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  if (meanScaleLog <= -thresholds.zoomLogThreshold) {
    return {
      cueId: 'ZOOM_IN',
      severity: 'adjust',
      headline: 'Zoom in a little.',
      why: `Both "${nearM.label}" (${pctChange(sNear)}) and "${farM.label}" (${pctChange(sFar)}) shrank by nearly the same factor, indicating wider framing from roughly the same spot.`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  // 3. Both scales are nearly unchanged => REQUIRE position/overlay agreement before HOLD_CLOSE
  const avgDx = (nearM.dx + farM.dx) / 2;
  const avgDy = (nearM.dy + farM.dy) / 2;
  const maxCenterDist = Math.max(nearM.centerDistance, farM.centerDistance);
  const meanIoU = (nearM.iou + farM.iou) / 2;

  if (
    maxCenterDist <= thresholds.maxCenterOffsetForClose &&
    meanIoU >= thresholds.minAnchorIoUForClose
  ) {
    return {
      cueId: 'HOLD_CLOSE',
      severity: 'ready',
      headline: 'Hold there — framing looks close.',
      why: `Both static anchors match closely in scale (${pctChange(sNear)} near, ${pctChange(sFar)} far) and align in position (mean overlap ${Math.round(meanIoU * 100)}%).`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  // If near and far anchors shifted in opposite directions so net aim shift is near zero
  // (e.g. lateral sidestep parallax or inconsistent boxes), avoid emitting a bogus 0% re-aim cue.
  if (Math.hypot(avgDx, avgDy) < 0.015) {
    return {
      cueId: 'UNCLEAR_LANDMARK_DISTORTION',
      severity: 'unclear',
      headline: 'Confirm the landmark boxes or take a steadier shot.',
      why: 'The near and far landmarks shifted in opposite directions between photos (possible sideways step or anchor mismatch). Re-confirm anchors or step back into line.',
      needsManualConfirmation: true,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  // Scales match, but camera aim/framing shifted noticeably.
  // Sign check: if scene shifted RIGHT in trial (avgDx > 0), camera was aimed too far left => aim RIGHT.
  // If scene shifted DOWN in trial (avgDy > 0), camera was aimed too high => aim DOWN.
  if (Math.abs(avgDx) >= Math.abs(avgDy)) {
    if (avgDx > 0) {
      return {
        cueId: 'REFRAME_RIGHT',
        severity: 'adjust',
        headline: 'Aim slightly right.',
        why: `Distance and zoom match (${pctChange(sNear)} near, ${pctChange(sFar)} far), but the static anchors sit right of the reference framing (mean shift +${Math.round(avgDx * 100)}%).`,
        needsManualConfirmation: false,
        manuallyConfirmed,
        measurements,
        thresholdsUsed: thresholds,
      };
    }
    return {
      cueId: 'REFRAME_LEFT',
      severity: 'adjust',
      headline: 'Aim slightly left.',
      why: `Distance and zoom match (${pctChange(sNear)} near, ${pctChange(sFar)} far), but the static anchors sit left of the reference framing (mean shift ${Math.round(avgDx * 100)}%).`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  if (avgDy > 0) {
    return {
      cueId: 'REFRAME_DOWN',
      severity: 'adjust',
      headline: 'Tilt or aim slightly down.',
      why: `Distance and zoom match (${pctChange(sNear)} near, ${pctChange(sFar)} far), but the static anchors sit lower in the frame than the reference (mean shift +${Math.round(avgDy * 100)}%).`,
      needsManualConfirmation: false,
      manuallyConfirmed,
      measurements,
      thresholdsUsed: thresholds,
    };
  }

  return {
    cueId: 'REFRAME_UP',
    severity: 'adjust',
    headline: 'Tilt or aim slightly up.',
    why: `Distance and zoom match (${pctChange(sNear)} near, ${pctChange(sFar)} far), but the static anchors sit higher in the frame than the reference (mean shift ${Math.round(avgDy * 100)}%).`,
    needsManualConfirmation: false,
    manuallyConfirmed,
    measurements,
    thresholdsUsed: thresholds,
  };
}
