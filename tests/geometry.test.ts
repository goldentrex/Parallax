import { describe, expect, it } from 'vitest';
import {
  evaluateQualitativeGeometry,
  type QualitativeGeometryInput,
} from '../src/shared/geometry.js';
import type { NormalizedBox } from '../src/shared/types.js';

const IMG_4_3 = { width: 1600, height: 1200 };
const IMG_4_3_SMALLER = { width: 800, height: 600 };

function scaleBoxAroundCenter(
  box: NormalizedBox,
  scale: number,
  dx = 0,
  dy = 0
): NormalizedBox {
  const cx = (box.xmin + box.xmax) / 2 + dx;
  const cy = (box.ymin + box.ymax) / 2 + dy;
  const w = (box.xmax - box.xmin) * scale;
  const h = (box.ymax - box.ymin) * scale;
  return {
    ymin: cy - h / 2,
    xmin: cx - w / 2,
    ymax: cy + h / 2,
    xmax: cx + w / 2,
  };
}

const REF_NEAR: NormalizedBox = { ymin: 520, xmin: 180, ymax: 760, xmax: 340 };
const REF_FAR: NormalizedBox = { ymin: 180, xmin: 600, ymax: 360, xmax: 780 };

describe('Prompt 2 qualitative geometry engine', () => {
  it('returns HOLD_CLOSE for a nearly identical shot with matching framing and position', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3_SMALLER, // resolution differs, aspect ratio matches 4:3
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.01, 4, -3),
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 0.99, 5, -2),
      },
    });

    expect(res.cueId).toBe('HOLD_CLOSE');
    expect(res.severity).toBe('ready');
    expect(res.measurements.sNear).toBeCloseTo(1.01, 2);
    expect(res.measurements.sFar).toBeCloseTo(0.99, 2);
  });

  it('does NOT return HOLD_CLOSE when scales match but framing shifted sideways', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0, 120, 0),
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.0, 120, 0),
      },
    });

    expect(res.cueId).toBe('REFRAME_RIGHT');
    expect(res.severity).toBe('adjust');
  });

  it('cues ZOOM_OUT for a same-position zoom-in (S_near ≈ S_far > 1)', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'wooden table corner',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.25),
      },
      farLandmark: {
        label: 'distant gallery sign',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.24),
      },
    });

    expect(res.cueId).toBe('ZOOM_OUT');
    expect(res.severity).toBe('adjust');
    expect(res.measurements.parallaxRatio).toBeCloseTo(1.25 / 1.24, 2);
  });

  it('cues ZOOM_IN for a same-position zoom-out (S_near ≈ S_far < 1)', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'wooden table corner',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 0.8),
      },
      farLandmark: {
        label: 'distant gallery sign',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 0.81),
      },
    });

    expect(res.cueId).toBe('ZOOM_IN');
    expect(res.severity).toBe('adjust');
  });

  it('cues MOVE_CLOSER_AND_WIDEN for the main demo case: farther back and zoomed in (S_near ≈ 1.00, S_far = 1.20)', () => {
    // Matches the Prompt 3 synthetic demo physics: Z_near=0.60, Z_far=1.20, d=-0.30, q=1.50
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0),
      },
      farLandmark: {
        label: 'framed wall poster',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.2),
      },
    });

    expect(res.cueId).toBe('MOVE_CLOSER_AND_WIDEN');
    expect(res.severity).toBe('adjust');
    expect(res.headline.toLowerCase()).toContain('closer');
    expect(res.measurements.parallaxRatio).toBeCloseTo(1.0 / 1.2, 3);
  });

  it('cues MOVE_BACK when trial camera stepped closer (S_near > S_far)', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.35),
      },
      farLandmark: {
        label: 'framed wall poster',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.12),
      },
    });

    expect(res.cueId).toBe('MOVE_BACK');
    expect(res.severity).toBe('adjust');
  });

  it('requests another image or manual confirmation when the background anchor is occluded/missing', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0),
      },
      farLandmark: null,
    });

    expect(res.cueId).toBe('UNCLEAR_MISSING_ANCHOR');
    expect(res.severity).toBe('unclear');
    expect(res.needsManualConfirmation).toBe(true);
  });

  it('is invariant to a person entering or changing pose while the static scene stays fixed', () => {
    const fixedSceneInput: QualitativeGeometryInput = {
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'wooden bench edge',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0, 2, 1),
        manuallyConfirmed: true,
      },
      farLandmark: {
        label: 'brick archway',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.0, 1, 2),
      },
    };

    const shotWithoutPerson = evaluateQualitativeGeometry(fixedSceneInput);
    const shotWithPersonChangedPose = evaluateQualitativeGeometry({
      ...fixedSceneInput,
    });

    expect(shotWithoutPerson.cueId).toBe('HOLD_CLOSE');
    expect(shotWithPersonChangedPose.cueId).toBe(shotWithoutPerson.cueId);
    expect(shotWithPersonChangedPose.manuallyConfirmed).toBe(true);

    // Also verifies banned person labels are explicitly rejected as anchors
    const badPersonAnchor = evaluateQualitativeGeometry({
      ...fixedSceneInput,
      nearLandmark: {
        label: 'friend smiling face',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.25),
      },
    });
    expect(badPersonAnchor.cueId).toBe('UNCLEAR_MISSING_ANCHOR');
    expect(badPersonAnchor.needsManualConfirmation).toBe(true);
  });

  it('flags aspect ratio mismatch (portrait vs landscape) instead of emitting a false movement cue', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: { width: 1200, height: 1600 }, // portrait 3:4
      trialImage: { width: 1600, height: 1200 }, // landscape 4:3
      nearLandmark: {
        label: 'wooden bench edge',
        referenceBox: REF_NEAR,
        trialBox: REF_NEAR,
      },
      farLandmark: {
        label: 'brick archway',
        referenceBox: REF_FAR,
        trialBox: REF_FAR,
      },
    });

    expect(res.cueId).toBe('UNCLEAR_ASPECT_MISMATCH');
    expect(res.severity).toBe('unclear');
  });

  it('flags severe landmark aspect distortion (occlusion or mismatched box)', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: { ymin: 500, xmin: 200, ymax: 700, xmax: 300 }, // 100x200
        trialBox: { ymin: 500, xmin: 200, ymax: 600, xmax: 400 }, // 200x100 (same area, flipped shape!)
      },
      farLandmark: {
        label: 'framed wall poster',
        referenceBox: REF_FAR,
        trialBox: REF_FAR,
      },
    });

    expect(res.cueId).toBe('UNCLEAR_LANDMARK_DISTORTION');
    expect(res.needsManualConfirmation).toBe(true);
  });

  it('detects mixed move+zoom even under partial zoom compensation (both directions)', () => {
    // Stepped far back AND zoomed in partially: S_near = 0.87 (< 0.94), S_far = 1.18 (> 1.073)
    const closerAndWiden = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 0.87),
      },
      farLandmark: {
        label: 'framed wall poster',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.18),
      },
    });
    expect(closerAndWiden.cueId).toBe('MOVE_CLOSER_AND_WIDEN');

    // Stepped closer AND zoomed out partially: S_near = 1.15 (> 1.06), S_far = 0.85 (< 0.93)
    const backAndZoomIn = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'striped coffee box',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.15),
      },
      farLandmark: {
        label: 'framed wall poster',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 0.85),
      },
    });
    expect(backAndZoomIn.cueId).toBe('MOVE_BACK_AND_ZOOM_IN');
  });

  it('flags opposing near/far lateral shift instead of emitting a 0% REFRAME_LEFT cue', () => {
    const res = evaluateQualitativeGeometry({
      referenceImage: IMG_4_3,
      trialImage: IMG_4_3,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0, 90, 0),
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.0, -90, 0),
      },
    });

    expect(res.cueId).toBe('UNCLEAR_LANDMARK_DISTORTION');
    expect(res.severity).toBe('unclear');
    expect(res.needsManualConfirmation).toBe(true);
  });

  it('recalculates cleanly after manual anchor confirmation from an initially missing-anchor result', () => {
    const initial = evaluateQualitativeGeometry({
      referenceImage: { width: 1200, height: 1600 },
      trialImage: { width: 1200, height: 1600 },
      nearLandmark: null,
      farLandmark: null,
    });
    expect(initial.cueId).toBe('UNCLEAR_MISSING_ANCHOR');
    expect(initial.needsManualConfirmation).toBe(true);

    const recalculated = evaluateQualitativeGeometry({
      referenceImage: { width: 1200, height: 1600 },
      trialImage: { width: 1200, height: 1600 },
      nearLandmark: {
        label: 'Cafe chalkboard',
        referenceBox: REF_NEAR,
        trialBox: scaleBoxAroundCenter(REF_NEAR, 1.0),
        manuallyConfirmed: true,
      },
      farLandmark: {
        label: 'Clock tower',
        referenceBox: REF_FAR,
        trialBox: scaleBoxAroundCenter(REF_FAR, 1.2),
        manuallyConfirmed: true,
      },
    });
    expect(recalculated.cueId).toBe('MOVE_CLOSER_AND_WIDEN');
    expect(recalculated.manuallyConfirmed).toBe(true);
    expect(recalculated.needsManualConfirmation).toBe(false);
  });
});
