import type { ImageDimensions } from './types.js';

/**
 * Standard MediaPipe Pose Landmarker 33-point body topology indices
 * for the small set of visible torso and arm landmarks used in Prompt 5B.
 *
 * Note: MediaPipe indices 11/13/15 and 12/14/16 represent the subject's
 * anatomical left and right sides respectively.
 */
export const POSE_LANDMARK_INDEX = {
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
} as const;

export type PoseLandmarkIndex =
  (typeof POSE_LANDMARK_INDEX)[keyof typeof POSE_LANDMARK_INDEX];

export interface PoseLandmark {
  /** Normalized horizontal coordinate in [0, 1] (left to right in image space). */
  x: number;
  /** Normalized vertical coordinate in [0, 1] (top to bottom in image space). */
  y: number;
  /** Optional relative depth coordinate from MediaPipe. */
  z?: number;
  /** Optional visibility confidence in [0, 1] from MediaPipe. */
  visibility?: number;
}

export type PoseComparisonStatus =
  | 'framing-not-ready'
  | 'inactive'
  | 'unclear'
  | 'matched'
  | 'adjust';

export type PoseAdjustmentId =
  | 'RAISE_RIGHT_ELBOW'
  | 'LOWER_RIGHT_ELBOW'
  | 'RAISE_LEFT_ELBOW'
  | 'LOWER_LEFT_ELBOW'
  | 'RAISE_RIGHT_HAND'
  | 'LOWER_RIGHT_HAND'
  | 'RAISE_LEFT_HAND'
  | 'LOWER_LEFT_HAND'
  | 'LEVEL_SHOULDERS';

export interface PoseComparisonThresholds {
  /** Minimum visibility confidence required for core torso landmarks (shoulders & hips). */
  minTorsoVisibility: number;
  /** Minimum visibility confidence required for arm joints (shoulder, elbow, wrist). */
  minArmVisibility: number;
  /** Maximum elbow elevation difference (degrees) considered matched. */
  maxElbowElevationDiffDeg: number;
  /** Maximum torso-normalized wrist vertical height difference considered matched. */
  maxWristHeightDiffNorm: number;
  /** Maximum shoulder tilt difference (degrees) considered matched. */
  maxShoulderTiltDiffDeg: number;
  /** Minimum pixel torso length to consider torso geometry non-degenerate. */
  minTorsoLengthPx: number;
  /** Minimum normalized horizontal shoulder span (relative to torso length) to verify facing orientation. */
  minShoulderSpanNormForFacing: number;
}

export const DEFAULT_POSE_THRESHOLDS: Readonly<PoseComparisonThresholds> = {
  minTorsoVisibility: 0.55,
  minArmVisibility: 0.6,
  maxElbowElevationDiffDeg: 14,
  maxWristHeightDiffNorm: 0.22,
  maxShoulderTiltDiffDeg: 9,
  minTorsoLengthPx: 1e-3,
  minShoulderSpanNormForFacing: 0.12,
};

export interface ArmPoseMeasurement {
  side: 'left' | 'right';
  elbowComparable: boolean;
  wristComparable: boolean;
  /** Angle in degrees from downward torso axis (0° = straight down, 90° = horizontal, 180° = straight up). */
  refElbowElevationDeg: number | null;
  trialElbowElevationDeg: number | null;
  /** ref - trial in degrees (> 0 means reference elbow is higher than trial => raise elbow). */
  elbowElevationDiffDeg: number | null;
  /** Elbow interior flexion angle in degrees (180° = straight arm). */
  refElbowFlexionDeg: number | null;
  trialElbowFlexionDeg: number | null;
  /** Wrist height relative to shoulder in torso-scale units ((shoulder.y - wrist.y) / torsoScale; > 0 means hand above shoulder). */
  refWristHeightNorm: number | null;
  trialWristHeightNorm: number | null;
  /** ref - trial in torso-scale units (> 0 means reference hand is higher than trial => raise hand). */
  wristHeightDiffNorm: number | null;
}

export interface PoseComparisonMeasurements {
  referenceTorsoScalePx: number | null;
  trialTorsoScalePx: number | null;
  refShoulderTiltDeg: number | null;
  trialShoulderTiltDeg: number | null;
  shoulderTiltDiffDeg: number | null;
  leftArm: ArmPoseMeasurement;
  rightArm: ArmPoseMeasurement;
  skippedArms: Array<'left' | 'right'>;
}

export interface PoseComparisonInput {
  referencePoses: PoseLandmark[][];
  trialPoses: PoseLandmark[][];
  referenceImage: ImageDimensions;
  trialImage: ImageDimensions;
  framingComparable: boolean;
  thresholds?: Partial<PoseComparisonThresholds>;
}

export interface PoseComparisonResult {
  status: PoseComparisonStatus;
  adjustmentId?: PoseAdjustmentId;
  /** Short, direct cue grounded strictly in the reference pose (no body/attractiveness scores). */
  headline: string;
  /** Brief, neutral supporting detail explaining why the cue was shown or skipped. */
  detail: string;
  /** Indices of landmarks with reliable visibility in the reference pose (for optional skeleton overlay). */
  visibleReferenceIndices: number[];
  /** Indices of landmarks with reliable visibility in the trial pose (for optional skeleton overlay). */
  visibleTrialIndices: number[];
  measurements: PoseComparisonMeasurements;
}

interface Point2D {
  x: number;
  y: number;
}

const CORE_TORSO_INDICES: readonly number[] = [
  POSE_LANDMARK_INDEX.LEFT_SHOULDER,
  POSE_LANDMARK_INDEX.RIGHT_SHOULDER,
  POSE_LANDMARK_INDEX.LEFT_HIP,
  POSE_LANDMARK_INDEX.RIGHT_HIP,
];

const ALL_TRACKED_INDICES: readonly number[] = [
  POSE_LANDMARK_INDEX.LEFT_SHOULDER,
  POSE_LANDMARK_INDEX.RIGHT_SHOULDER,
  POSE_LANDMARK_INDEX.LEFT_ELBOW,
  POSE_LANDMARK_INDEX.RIGHT_ELBOW,
  POSE_LANDMARK_INDEX.LEFT_WRIST,
  POSE_LANDMARK_INDEX.RIGHT_WRIST,
  POSE_LANDMARK_INDEX.LEFT_HIP,
  POSE_LANDMARK_INDEX.RIGHT_HIP,
];

function emptyArmMeasurement(side: 'left' | 'right'): ArmPoseMeasurement {
  return {
    side,
    elbowComparable: false,
    wristComparable: false,
    refElbowElevationDeg: null,
    trialElbowElevationDeg: null,
    elbowElevationDiffDeg: null,
    refElbowFlexionDeg: null,
    trialElbowFlexionDeg: null,
    refWristHeightNorm: null,
    trialWristHeightNorm: null,
    wristHeightDiffNorm: null,
  };
}

function emptyMeasurements(): PoseComparisonMeasurements {
  return {
    referenceTorsoScalePx: null,
    trialTorsoScalePx: null,
    refShoulderTiltDeg: null,
    trialShoulderTiltDeg: null,
    shoulderTiltDiffDeg: null,
    leftArm: emptyArmMeasurement('left'),
    rightArm: emptyArmMeasurement('right'),
    skippedArms: [],
  };
}

function isValidImageDimensions(img: ImageDimensions | null | undefined): boolean {
  return (
    !!img &&
    Number.isFinite(img.width) &&
    Number.isFinite(img.height) &&
    img.width > 0 &&
    img.height > 0
  );
}

function getLandmark(
  pose: PoseLandmark[] | undefined,
  index: number
): PoseLandmark | null {
  if (!pose || index < 0 || index >= pose.length) return null;
  const lm = pose[index];
  if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return null;
  return lm;
}

function isLandmarkVisible(
  pose: PoseLandmark[] | undefined,
  index: number,
  minVisibility: number
): boolean {
  const lm = getLandmark(pose, index);
  if (!lm) return false;
  const vis = lm.visibility ?? 1;
  return Number.isFinite(vis) && vis >= minVisibility;
}

function collectVisibleIndices(
  pose: PoseLandmark[] | undefined,
  thresholds: PoseComparisonThresholds
): number[] {
  if (!pose) return [];
  const visible: number[] = [];
  for (const idx of ALL_TRACKED_INDICES) {
    const minVis = CORE_TORSO_INDICES.includes(idx)
      ? thresholds.minTorsoVisibility
      : thresholds.minArmVisibility;
    if (isLandmarkVisible(pose, idx, minVis)) {
      visible.push(idx);
    }
  }
  return visible;
}

function toPixelPoint(lm: PoseLandmark, image: ImageDimensions): Point2D {
  return {
    x: lm.x * image.width,
    y: lm.y * image.height,
  };
}

function midpoint(a: Point2D, b: Point2D): Point2D {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

interface NormalizedTorsoFrame {
  torsoCenterPx: Point2D;
  torsoScalePx: number;
  /** Unit vector pointing down the torso from shoulder midpoint toward hip midpoint. */
  downAxis: Point2D;
  /** Shoulder span signed in X normalized by torsoScalePx: (leftShoulder.x - rightShoulder.x) / torsoScalePx. */
  signedShoulderDxNorm: number;
  /** Unsigned angle of shoulder line from horizontal in degrees (0° = level shoulders). */
  shoulderTiltMagnitudeDeg: number;
  /** Signed shoulder tilt in degrees: positive when anatomical left shoulder sits lower in image than right shoulder. */
  signedShoulderTiltDeg: number;
  /** Converts a landmark to torso-centered, torso-scale-normalized coordinates. */
  normalizePoint: (lm: PoseLandmark) => Point2D;
}

function computeTorsoFrame(
  pose: PoseLandmark[],
  image: ImageDimensions,
  minTorsoLengthPx: number
): NormalizedTorsoFrame | null {
  const lsLm = getLandmark(pose, POSE_LANDMARK_INDEX.LEFT_SHOULDER);
  const rsLm = getLandmark(pose, POSE_LANDMARK_INDEX.RIGHT_SHOULDER);
  const lhLm = getLandmark(pose, POSE_LANDMARK_INDEX.LEFT_HIP);
  const rhLm = getLandmark(pose, POSE_LANDMARK_INDEX.RIGHT_HIP);
  if (!lsLm || !rsLm || !lhLm || !rhLm) return null;

  const ls = toPixelPoint(lsLm, image);
  const rs = toPixelPoint(rsLm, image);
  const lh = toPixelPoint(lhLm, image);
  const rh = toPixelPoint(rhLm, image);

  const shoulderMid = midpoint(ls, rs);
  const hipMid = midpoint(lh, rh);
  const torsoCenterPx = midpoint(shoulderMid, hipMid);
  const torsoScalePx = distance(shoulderMid, hipMid);

  if (!Number.isFinite(torsoScalePx) || torsoScalePx <= minTorsoLengthPx) {
    return null;
  }

  const downAxis = {
    x: (hipMid.x - shoulderMid.x) / torsoScalePx,
    y: (hipMid.y - shoulderMid.y) / torsoScalePx,
  };

  const shoulderSpanX = ls.x - rs.x;
  const shoulderSpanY = ls.y - rs.y;
  const horizSpan = Math.abs(shoulderSpanX);
  const signedShoulderTiltDeg =
    horizSpan > 1e-6
      ? (Math.atan2(shoulderSpanY, horizSpan) * 180) / Math.PI
      : 0;

  return {
    torsoCenterPx,
    torsoScalePx,
    downAxis,
    signedShoulderDxNorm: shoulderSpanX / torsoScalePx,
    shoulderTiltMagnitudeDeg: Math.abs(signedShoulderTiltDeg),
    signedShoulderTiltDeg,
    normalizePoint: (lm: PoseLandmark): Point2D => {
      const px = toPixelPoint(lm, image);
      return {
        x: (px.x - torsoCenterPx.x) / torsoScalePx,
        y: (px.y - torsoCenterPx.y) / torsoScalePx,
      };
    },
  };
}

/**
 * Computes shoulder-to-elbow elevation angle in degrees relative to the torso downward axis:
 * -   0° => upper arm hangs straight down alongside torso
 * -  90° => upper arm raised horizontally outward/forward to shoulder height
 * - 180° => upper arm raised straight overhead
 *
 * Uses dot product against the torso downward axis so the angle is invariant to
 * crop, uniform zoom, and modest torso lean.
 */
function computeUpperArmElevationDeg(
  shoulderNorm: Point2D,
  elbowNorm: Point2D,
  downAxis: Point2D
): number | null {
  const vx = elbowNorm.x - shoulderNorm.x;
  const vy = elbowNorm.y - shoulderNorm.y;
  const len = Math.hypot(vx, vy);
  if (len <= 1e-4) return null;

  const cosTheta = Math.max(
    -1,
    Math.min(1, (vx * downAxis.x + vy * downAxis.y) / len)
  );
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/**
 * Computes interior elbow flexion angle in degrees (180° = fully extended straight arm).
 */
function computeElbowFlexionDeg(
  shoulderNorm: Point2D,
  elbowNorm: Point2D,
  wristNorm: Point2D
): number | null {
  const ux = shoulderNorm.x - elbowNorm.x;
  const uy = shoulderNorm.y - elbowNorm.y;
  const fx = wristNorm.x - elbowNorm.x;
  const fy = wristNorm.y - elbowNorm.y;
  const uLen = Math.hypot(ux, uy);
  const fLen = Math.hypot(fx, fy);
  if (uLen <= 1e-4 || fLen <= 1e-4) return null;

  const cosAngle = Math.max(-1, Math.min(1, (ux * fx + uy * fy) / (uLen * fLen)));
  return (Math.acos(cosAngle) * 180) / Math.PI;
}

/**
 * Computes wrist height relative to the ipsilateral shoulder along the upward torso axis,
 * measured in torso-scale units:
 * - Positive => wrist/hand is higher than shoulder
 * - Zero     => wrist/hand is at shoulder level
 * - Negative => wrist/hand is below shoulder
 */
function computeWristHeightFromShoulderNorm(
  shoulderNorm: Point2D,
  wristNorm: Point2D,
  downAxis: Point2D
): number {
  const upAxisX = -downAxis.x;
  const upAxisY = -downAxis.y;
  return (
    (wristNorm.x - shoulderNorm.x) * upAxisX +
    (wristNorm.y - shoulderNorm.y) * upAxisY
  );
}

function evaluateArm(
  side: 'left' | 'right',
  refPose: PoseLandmark[],
  trialPose: PoseLandmark[],
  refFrame: NormalizedTorsoFrame,
  trialFrame: NormalizedTorsoFrame,
  thresholds: PoseComparisonThresholds
): { measurement: ArmPoseMeasurement; skipped: boolean } {
  const shoulderIdx =
    side === 'left'
      ? POSE_LANDMARK_INDEX.LEFT_SHOULDER
      : POSE_LANDMARK_INDEX.RIGHT_SHOULDER;
  const elbowIdx =
    side === 'left'
      ? POSE_LANDMARK_INDEX.LEFT_ELBOW
      : POSE_LANDMARK_INDEX.RIGHT_ELBOW;
  const wristIdx =
    side === 'left'
      ? POSE_LANDMARK_INDEX.LEFT_WRIST
      : POSE_LANDMARK_INDEX.RIGHT_WRIST;

  const shoulderAndElbowVisible =
    isLandmarkVisible(refPose, shoulderIdx, thresholds.minArmVisibility) &&
    isLandmarkVisible(refPose, elbowIdx, thresholds.minArmVisibility) &&
    isLandmarkVisible(trialPose, shoulderIdx, thresholds.minArmVisibility) &&
    isLandmarkVisible(trialPose, elbowIdx, thresholds.minArmVisibility);

  if (!shoulderAndElbowVisible) {
    return { measurement: emptyArmMeasurement(side), skipped: true };
  }

  const refShoulder = refFrame.normalizePoint(getLandmark(refPose, shoulderIdx)!);
  const refElbow = refFrame.normalizePoint(getLandmark(refPose, elbowIdx)!);
  const trialShoulder = trialFrame.normalizePoint(
    getLandmark(trialPose, shoulderIdx)!
  );
  const trialElbow = trialFrame.normalizePoint(getLandmark(trialPose, elbowIdx)!);

  const refElbowElevationDeg = computeUpperArmElevationDeg(
    refShoulder,
    refElbow,
    refFrame.downAxis
  );
  const trialElbowElevationDeg = computeUpperArmElevationDeg(
    trialShoulder,
    trialElbow,
    trialFrame.downAxis
  );

  if (refElbowElevationDeg === null || trialElbowElevationDeg === null) {
    return { measurement: emptyArmMeasurement(side), skipped: true };
  }

  const elbowElevationDiffDeg = refElbowElevationDeg - trialElbowElevationDeg;

  const wristVisible =
    isLandmarkVisible(refPose, wristIdx, thresholds.minArmVisibility) &&
    isLandmarkVisible(trialPose, wristIdx, thresholds.minArmVisibility);

  let refElbowFlexionDeg: number | null = null;
  let trialElbowFlexionDeg: number | null = null;
  let refWristHeightNorm: number | null = null;
  let trialWristHeightNorm: number | null = null;
  let wristHeightDiffNorm: number | null = null;

  if (wristVisible) {
    const refWrist = refFrame.normalizePoint(getLandmark(refPose, wristIdx)!);
    const trialWrist = trialFrame.normalizePoint(getLandmark(trialPose, wristIdx)!);

    refElbowFlexionDeg = computeElbowFlexionDeg(refShoulder, refElbow, refWrist);
    trialElbowFlexionDeg = computeElbowFlexionDeg(
      trialShoulder,
      trialElbow,
      trialWrist
    );
    refWristHeightNorm = computeWristHeightFromShoulderNorm(
      refShoulder,
      refWrist,
      refFrame.downAxis
    );
    trialWristHeightNorm = computeWristHeightFromShoulderNorm(
      trialShoulder,
      trialWrist,
      trialFrame.downAxis
    );
    wristHeightDiffNorm = refWristHeightNorm - trialWristHeightNorm;
  }

  return {
    skipped: false,
    measurement: {
      side,
      elbowComparable: true,
      wristComparable: wristVisible && wristHeightDiffNorm !== null,
      refElbowElevationDeg,
      trialElbowElevationDeg,
      elbowElevationDiffDeg,
      refElbowFlexionDeg,
      trialElbowFlexionDeg,
      refWristHeightNorm,
      trialWristHeightNorm,
      wristHeightDiffNorm,
    },
  };
}

/**
 * Pure, deterministic Prompt 5B pose comparator.
 *
 * Strictly separated from `src/shared/geometry.ts`: never reads or alters
 * static scene anchors or camera position/zoom cues, and refuses to emit
 * pose adjustments until `framingComparable === true`.
 */
export function evaluatePoseComparison(
  input: PoseComparisonInput
): PoseComparisonResult {
  const thresholds: PoseComparisonThresholds = {
    ...DEFAULT_POSE_THRESHOLDS,
    ...(input.thresholds ?? {}),
  };

  // 1. Camera framing workflow stays primary: gate until framing is comparable.
  if (!input.framingComparable) {
    return {
      status: 'framing-not-ready',
      headline: 'Match camera framing first',
      detail:
        'Pose cues unlock once camera position and framing are close to the reference.',
      visibleReferenceIndices: [],
      visibleTrialIndices: [],
      measurements: emptyMeasurements(),
    };
  }

  // 2. Single-person consent & clarity gating.
  if (input.referencePoses.length === 0) {
    return {
      status: 'inactive',
      headline: 'No clear single subject in reference',
      detail:
        'Pose matching requires one clearly visible person in the reference photo.',
      visibleReferenceIndices: [],
      visibleTrialIndices: [],
      measurements: emptyMeasurements(),
    };
  }

  if (input.referencePoses.length > 1 || input.trialPoses.length > 1) {
    return {
      status: 'inactive',
      headline: 'Multiple people in frame — pose cue skipped',
      detail: 'Match this pose is only active for a single consenting subject.',
      visibleReferenceIndices: [],
      visibleTrialIndices: [],
      measurements: emptyMeasurements(),
    };
  }

  if (input.trialPoses.length === 0) {
    return {
      status: 'unclear',
      headline: 'Subject not clearly visible in trial shot',
      detail: 'Step into the frame or skip pose matching and take the photo.',
      visibleReferenceIndices: collectVisibleIndices(
        input.referencePoses[0],
        thresholds
      ),
      visibleTrialIndices: [],
      measurements: emptyMeasurements(),
    };
  }

  if (
    !isValidImageDimensions(input.referenceImage) ||
    !isValidImageDimensions(input.trialImage)
  ) {
    return {
      status: 'unclear',
      headline: 'Could not read image dimensions for pose check',
      detail: 'Skip pose matching and save the photo whenever ready.',
      visibleReferenceIndices: [],
      visibleTrialIndices: [],
      measurements: emptyMeasurements(),
    };
  }

  const refPose = input.referencePoses[0];
  const trialPose = input.trialPoses[0];
  const visibleReferenceIndices = collectVisibleIndices(refPose, thresholds);
  const visibleTrialIndices = collectVisibleIndices(trialPose, thresholds);

  // 3. Require core torso visibility (both shoulders + both hips) in both stills.
  const refTorsoVisible = CORE_TORSO_INDICES.every((idx) =>
    isLandmarkVisible(refPose, idx, thresholds.minTorsoVisibility)
  );
  const trialTorsoVisible = CORE_TORSO_INDICES.every((idx) =>
    isLandmarkVisible(trialPose, idx, thresholds.minTorsoVisibility)
  );

  if (!refTorsoVisible || !trialTorsoVisible) {
    return {
      status: 'unclear',
      headline: 'Torso landmarks occluded — pose cue skipped',
      detail:
        'Shoulders and hips must be clearly visible in both photos for scale-corrected pose comparison.',
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements: emptyMeasurements(),
    };
  }

  // 4. Aspect-correct pixel projection & torso scale normalization.
  const refFrame = computeTorsoFrame(
    refPose,
    input.referenceImage,
    thresholds.minTorsoLengthPx
  );
  const trialFrame = computeTorsoFrame(
    trialPose,
    input.trialImage,
    thresholds.minTorsoLengthPx
  );

  if (!refFrame || !trialFrame) {
    return {
      status: 'unclear',
      headline: 'Torso scale unclear — pose cue skipped',
      detail:
        'Subject posture is foreshortened or too small to normalize joint geometry reliably.',
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements: emptyMeasurements(),
    };
  }

  // 5. Camera-facing & selfie-mirroring consistency check.
  // In an unmirrored front-facing portrait, anatomical left_shoulder sits to the viewer's right (x_left > x_right).
  // If left_shoulder.x - right_shoulder.x flips sign across photos (or torso is nearly side-on), skip!
  if (
    Math.abs(refFrame.signedShoulderDxNorm) <
      thresholds.minShoulderSpanNormForFacing ||
    Math.abs(trialFrame.signedShoulderDxNorm) <
      thresholds.minShoulderSpanNormForFacing
  ) {
    return {
      status: 'unclear',
      headline: 'Side-profile posture — pose cue skipped',
      detail:
        'Turn slightly or skip pose matching; shoulder span is too narrow to confirm left/right orientation.',
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements: emptyMeasurements(),
    };
  }

  if (
    Math.sign(refFrame.signedShoulderDxNorm) !==
    Math.sign(trialFrame.signedShoulderDxNorm)
  ) {
    return {
      status: 'unclear',
      headline: 'Subject facing direction differs (check selfie mirroring)',
      detail:
        'Left/right shoulder orientation is flipped between reference and trial (e.g. mirrored front camera vs. rear camera, or facing away).',
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements: emptyMeasurements(),
    };
  }

  // 6. Compare visible left and right arms independently; skip occluded arms cleanly.
  const leftEval = evaluateArm(
    'left',
    refPose,
    trialPose,
    refFrame,
    trialFrame,
    thresholds
  );
  const rightEval = evaluateArm(
    'right',
    refPose,
    trialPose,
    refFrame,
    trialFrame,
    thresholds
  );

  const skippedArms: Array<'left' | 'right'> = [];
  if (leftEval.skipped) skippedArms.push('left');
  if (rightEval.skipped) skippedArms.push('right');

  const shoulderTiltDiffDeg =
    refFrame.signedShoulderTiltDeg - trialFrame.signedShoulderTiltDeg;

  const measurements: PoseComparisonMeasurements = {
    referenceTorsoScalePx: refFrame.torsoScalePx,
    trialTorsoScalePx: trialFrame.torsoScalePx,
    refShoulderTiltDeg: refFrame.signedShoulderTiltDeg,
    trialShoulderTiltDeg: trialFrame.signedShoulderTiltDeg,
    shoulderTiltDiffDeg,
    leftArm: leftEval.measurement,
    rightArm: rightEval.measurement,
    skippedArms,
  };

  if (leftEval.skipped && rightEval.skipped) {
    return {
      status: 'unclear',
      headline: 'Arms occluded — pose cue skipped',
      detail:
        'Neither elbow is clearly visible in both photos. You can take the photo as-is whenever ready.',
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements,
    };
  }

  // 7. Score candidate adjustments in dimensionless threshold multiples so the single clearest
  //    reference-grounded cue wins if outside tolerance.
  interface CandidateCue {
    severityRatio: number;
    adjustmentId: PoseAdjustmentId;
    headline: string;
    detail: string;
  }

  const candidates: CandidateCue[] = [];

  for (const arm of [rightEval.measurement, leftEval.measurement]) {
    if (arm.elbowComparable && arm.elbowElevationDiffDeg !== null) {
      const absElbowDiff = Math.abs(arm.elbowElevationDiffDeg);
      if (absElbowDiff > thresholds.maxElbowElevationDiffDeg) {
        const isRaise = arm.elbowElevationDiffDeg > 0;
        const sideLabel = arm.side;
        const adjustmentId: PoseAdjustmentId =
          sideLabel === 'right'
            ? isRaise
              ? 'RAISE_RIGHT_ELBOW'
              : 'LOWER_RIGHT_ELBOW'
            : isRaise
              ? 'RAISE_LEFT_ELBOW'
              : 'LOWER_LEFT_ELBOW';

        candidates.push({
          severityRatio: absElbowDiff / thresholds.maxElbowElevationDiffDeg,
          adjustmentId,
          headline: `${isRaise ? 'Raise' : 'Lower'} your ${sideLabel} elbow a little.`,
          detail: `Your ${sideLabel} elbow is about ${Math.round(absElbowDiff)}° ${
            isRaise ? 'lower' : 'higher'
          } than in the reference photo.`,
        });
      }
    }

    if (arm.wristComparable && arm.wristHeightDiffNorm !== null) {
      // Only suggest a separate hand cue if the elbow itself wasn't already flagged more strongly,
      // or let severityRatio rank them cleanly.
      const absWristDiff = Math.abs(arm.wristHeightDiffNorm);
      if (absWristDiff > thresholds.maxWristHeightDiffNorm) {
        const isRaise = arm.wristHeightDiffNorm > 0;
        const sideLabel = arm.side;
        const adjustmentId: PoseAdjustmentId =
          sideLabel === 'right'
            ? isRaise
              ? 'RAISE_RIGHT_HAND'
              : 'LOWER_RIGHT_HAND'
            : isRaise
              ? 'RAISE_LEFT_HAND'
              : 'LOWER_LEFT_HAND';

        candidates.push({
          // Slightly prioritize upper-arm elbow placement when both elbow and wrist move together
          severityRatio:
            (absWristDiff / thresholds.maxWristHeightDiffNorm) * 0.92,
          adjustmentId,
          headline: `${isRaise ? 'Raise' : 'Lower'} your ${sideLabel} hand slightly.`,
          detail: `Your ${sideLabel} hand sits ${
            isRaise ? 'lower' : 'higher'
          } relative to your shoulder than in the reference.`,
        });
      }
    }
  }

  const absShoulderTiltDiff = Math.abs(shoulderTiltDiffDeg);
  if (absShoulderTiltDiff > thresholds.maxShoulderTiltDiffDeg) {
    const refNearlyLevel = refFrame.shoulderTiltMagnitudeDeg <= 5;
    candidates.push({
      severityRatio: absShoulderTiltDiff / thresholds.maxShoulderTiltDiffDeg,
      adjustmentId: 'LEVEL_SHOULDERS',
      headline: refNearlyLevel
        ? 'Level your shoulders slightly to match the reference.'
        : 'Match the slight shoulder tilt in the reference.',
      detail: `Shoulder line differs by about ${Math.round(absShoulderTiltDiff)}° from the reference pose.`,
    });
  }

  if (candidates.length === 0) {
    const skippedNote =
      skippedArms.length === 1
        ? ` (${skippedArms[0]} arm occluded and skipped)`
        : '';
    return {
      status: 'matched',
      headline: 'Pose matches the reference closely.',
      detail: `Visible shoulder and arm angles align with the reference after torso scale normalization${skippedNote}.`,
      visibleReferenceIndices,
      visibleTrialIndices,
      measurements,
    };
  }

  candidates.sort((a, b) => b.severityRatio - a.severityRatio);
  const top = candidates[0];

  return {
    status: 'adjust',
    adjustmentId: top.adjustmentId,
    headline: top.headline,
    detail: top.detail,
    visibleReferenceIndices,
    visibleTrialIndices,
    measurements,
  };
}
