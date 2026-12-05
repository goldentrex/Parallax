import { describe, expect, it } from 'vitest';
import {
  evaluatePoseComparison,
  POSE_LANDMARK_INDEX,
  type PoseLandmark,
} from '../src/shared/poseComparison.js';
import type { ImageDimensions } from '../src/shared/types.js';

const IMG_4_3: ImageDimensions = { width: 1600, height: 1200 };

interface SyntheticPoseOptions {
  /** Pixel torso midpoint in `image` space (default center of image). */
  centerPx?: { x: number; y: number };
  /** Pixel distance between shoulder midpoint and hip midpoint (default 300px). */
  torsoScalePx?: number;
  /** Right elbow elevation in degrees from downward torso axis (0° = straight down, 90° = horizontal). */
  rightElbowElevationDeg?: number;
  /** Left elbow elevation in degrees from downward torso axis (0° = straight down, 90° = horizontal). */
  leftElbowElevationDeg?: number;
  /** Right wrist offset relative to right elbow in torso-scale units (x outward, y downward). */
  rightForearmVecNorm?: { x: number; y: number };
  /** Left wrist offset relative to left elbow in torso-scale units (x outward, y downward). */
  leftForearmVecNorm?: { x: number; y: number };
  /** Shoulder tilt in degrees (positive = left shoulder lower in image). */
  shoulderTiltDeg?: number;
  /** Flip horizontal shoulder ordering (simulates mirrored selfie vs rear camera). */
  mirrorHorizontally?: boolean;
  /** Per-landmark visibility overrides. */
  visibilityOverrides?: Partial<Record<number, number>>;
}

/**
 * Builds a deterministic 33-landmark MediaPipe pose array in normalized [0, 1] image coordinates
 * for an unmirrored front-facing subject (anatomical right side on viewer's left: x < center,
 * anatomical left side on viewer's right: x > center).
 */
function buildSyntheticPose(
  image: ImageDimensions,
  opts: SyntheticPoseOptions = {}
): PoseLandmark[] {
  const pose: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.98,
  }));

  const cx = opts.centerPx?.x ?? image.width * 0.5;
  const cy = opts.centerPx?.y ?? image.height * 0.52;
  const torso = opts.torsoScalePx ?? 300;
  const mirrorSign = opts.mirrorHorizontally ? -1 : 1;

  const shoulderMid = { x: cx, y: cy - torso * 0.5 };
  const hipMid = { x: cx, y: cy + torso * 0.5 };

  const halfShoulderSpan = torso * 0.34;
  const halfHipSpan = torso * 0.24;
  const tiltRad = ((opts.shoulderTiltDeg ?? 0) * Math.PI) / 180;
  const shoulderDy = Math.tan(tiltRad) * halfShoulderSpan;

  // Front-facing unmirrored subject: anatomical right is viewer-left (-x), anatomical left is viewer-right (+x)
  const rightShoulderPx = {
    x: shoulderMid.x - mirrorSign * halfShoulderSpan,
    y: shoulderMid.y - shoulderDy,
  };
  const leftShoulderPx = {
    x: shoulderMid.x + mirrorSign * halfShoulderSpan,
    y: shoulderMid.y + shoulderDy,
  };
  const rightHipPx = {
    x: hipMid.x - mirrorSign * halfHipSpan,
    y: hipMid.y,
  };
  const leftHipPx = {
    x: hipMid.x + mirrorSign * halfHipSpan,
    y: hipMid.y,
  };

  const upperArmLen = torso * 0.52;
  const rightElevRad = ((opts.rightElbowElevationDeg ?? 70) * Math.PI) / 180;
  const leftElevRad = ((opts.leftElbowElevationDeg ?? 22) * Math.PI) / 180;

  // Elevation angle theta from downward (+y) axis: dy = cos(theta), dx outward = sin(theta)
  const rightElbowPx = {
    x: rightShoulderPx.x - mirrorSign * Math.sin(rightElevRad) * upperArmLen,
    y: rightShoulderPx.y + Math.cos(rightElevRad) * upperArmLen,
  };
  const leftElbowPx = {
    x: leftShoulderPx.x + mirrorSign * Math.sin(leftElevRad) * upperArmLen,
    y: leftShoulderPx.y + Math.cos(leftElevRad) * upperArmLen,
  };

  const rightForearm = opts.rightForearmVecNorm ?? { x: -0.35, y: -0.25 };
  const leftForearm = opts.leftForearmVecNorm ?? { x: 0.15, y: 0.45 };

  const rightWristPx = {
    x: rightElbowPx.x + mirrorSign * rightForearm.x * torso,
    y: rightElbowPx.y + rightForearm.y * torso,
  };
  const leftWristPx = {
    x: leftElbowPx.x + mirrorSign * leftForearm.x * torso,
    y: leftElbowPx.y + leftForearm.y * torso,
  };

  const setPoint = (idx: number, pt: { x: number; y: number }) => {
    pose[idx] = {
      x: pt.x / image.width,
      y: pt.y / image.height,
      z: 0,
      visibility: opts.visibilityOverrides?.[idx] ?? 0.96,
    };
  };

  setPoint(POSE_LANDMARK_INDEX.RIGHT_SHOULDER, rightShoulderPx);
  setPoint(POSE_LANDMARK_INDEX.LEFT_SHOULDER, leftShoulderPx);
  setPoint(POSE_LANDMARK_INDEX.RIGHT_HIP, rightHipPx);
  setPoint(POSE_LANDMARK_INDEX.LEFT_HIP, leftHipPx);
  setPoint(POSE_LANDMARK_INDEX.RIGHT_ELBOW, rightElbowPx);
  setPoint(POSE_LANDMARK_INDEX.LEFT_ELBOW, leftElbowPx);
  setPoint(POSE_LANDMARK_INDEX.RIGHT_WRIST, rightWristPx);
  setPoint(POSE_LANDMARK_INDEX.LEFT_WRIST, leftWristPx);

  return pose;
}

describe('Prompt 5B optional reference pose comparison', () => {
  it('1. matches the same pose despite a 20% crop/scale difference and frame shift', () => {
    const refPose = buildSyntheticPose(IMG_4_3, {
      centerPx: { x: 800, y: 620 },
      torsoScalePx: 300,
      rightElbowElevationDeg: 75,
      leftElbowElevationDeg: 25,
    });

    // Trial has 20% larger apparent subject scale (torso 360px vs 300px) and shifted crop center
    const croppedTrialImg: ImageDimensions = { width: 1280, height: 960 };
    const trialPose = buildSyntheticPose(croppedTrialImg, {
      centerPx: { x: 690, y: 490 },
      torsoScalePx: 360, // +20% torso scale in pixels (and 50% larger relative to 960px frame!)
      rightElbowElevationDeg: 75,
      leftElbowElevationDeg: 25,
    });

    const result = evaluatePoseComparison({
      referencePoses: [refPose],
      trialPoses: [trialPose],
      referenceImage: IMG_4_3,
      trialImage: croppedTrialImg,
      framingComparable: true,
    });

    expect(result.status).toBe('matched');
    expect(result.headline).toBe('Pose matches the reference closely.');
    expect(result.measurements.rightArm.elbowElevationDiffDeg).toBeCloseTo(0, 3);
    expect(result.measurements.leftArm.elbowElevationDiffDeg).toBeCloseTo(0, 3);
  });

  it('2. cues "Raise your right elbow a little." when trial right elbow is 35° lower than reference', () => {
    const refPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 85, // raised near horizontal in reference
      leftElbowElevationDeg: 22,
    });

    const trialPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 50, // 35° lower in trial
      leftElbowElevationDeg: 22,
    });

    const result = evaluatePoseComparison({
      referencePoses: [refPose],
      trialPoses: [trialPose],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: true,
    });

    expect(result.status).toBe('adjust');
    expect(result.adjustmentId).toBe('RAISE_RIGHT_ELBOW');
    expect(result.headline).toBe('Raise your right elbow a little.');
    expect(result.measurements.rightArm.elbowElevationDiffDeg).toBeCloseTo(35, 1);
  });

  it('3. skips an occluded arm (visibility 0.2) without emitting false cues', () => {
    const refPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 80,
      leftElbowElevationDeg: 25,
    });

    // Right elbow is heavily displaced in raw coordinates, but occluded (visibility 0.2 < 0.60)
    // while visible left arm matches the reference closely.
    const trialPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 15,
      leftElbowElevationDeg: 26,
      visibilityOverrides: {
        [POSE_LANDMARK_INDEX.RIGHT_ELBOW]: 0.2,
        [POSE_LANDMARK_INDEX.RIGHT_WRIST]: 0.15,
      },
    });

    const result = evaluatePoseComparison({
      referencePoses: [refPose],
      trialPoses: [trialPose],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: true,
    });

    expect(result.status).toBe('matched');
    expect(result.measurements.skippedArms).toEqual(['right']);
    expect(result.measurements.rightArm.elbowComparable).toBe(false);
    expect(result.visibleTrialIndices).not.toContain(POSE_LANDMARK_INDEX.RIGHT_ELBOW);
  });

  it('4. marks the feature inactive when two people are in frame (reference or trial)', () => {
    const personA = buildSyntheticPose(IMG_4_3, { centerPx: { x: 520, y: 620 } });
    const personB = buildSyntheticPose(IMG_4_3, { centerPx: { x: 1080, y: 620 } });

    const twoInRef = evaluatePoseComparison({
      referencePoses: [personA, personB],
      trialPoses: [personA],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: true,
    });

    expect(twoInRef.status).toBe('inactive');
    expect(twoInRef.headline).toContain('Multiple people in frame');

    const twoInTrial = evaluatePoseComparison({
      referencePoses: [personA],
      trialPoses: [personA, personB],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: true,
    });

    expect(twoInTrial.status).toBe('inactive');
    expect(twoInTrial.headline).toContain('Multiple people in frame');
  });

  it('5. gates pose cues when camera framing still needs correction (framingComparable: false)', () => {
    const refPose = buildSyntheticPose(IMG_4_3, { rightElbowElevationDeg: 85 });
    const trialPose = buildSyntheticPose(IMG_4_3, { rightElbowElevationDeg: 30 });

    const result = evaluatePoseComparison({
      referencePoses: [refPose],
      trialPoses: [trialPose],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: false,
    });

    expect(result.status).toBe('framing-not-ready');
    expect(result.headline).toBe('Match camera framing first');
  });

  it('detects flipped left/right facing orientation (e.g. mirrored selfie vs rear camera) and skips cleanly', () => {
    const refPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 75,
      mirrorHorizontally: false,
    });
    const mirroredTrialPose = buildSyntheticPose(IMG_4_3, {
      rightElbowElevationDeg: 75,
      mirrorHorizontally: true,
    });

    const result = evaluatePoseComparison({
      referencePoses: [refPose],
      trialPoses: [mirroredTrialPose],
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      framingComparable: true,
    });

    expect(result.status).toBe('unclear');
    expect(result.headline).toContain('facing direction differs');
  });
});
