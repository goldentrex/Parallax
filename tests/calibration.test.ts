import { describe, expect, it } from 'vitest';
import {
  predictPinholeScale,
  solveCalibratedAxialMotion,
} from '../src/shared/calibration.js';
import type { NormalizedBox } from '../src/shared/types.js';

const IMG_4_3 = { width: 1600, height: 1200 };

function scaleBox(box: NormalizedBox, scale: number): NormalizedBox {
  const cx = (box.xmin + box.xmax) / 2;
  const cy = (box.ymin + box.ymax) / 2;
  const w = (box.xmax - box.xmin) * scale;
  const h = (box.ymax - box.ymin) * scale;
  return {
    ymin: cy - h / 2,
    xmin: cx - w / 2,
    ymax: cy + h / 2,
    xmax: cx + w / 2,
  };
}

describe('Prompt 3 calibrated axial pinhole solver', () => {
  it('matches the required synthetic fixture (Z_near=0.60, Z_far=1.20, d=-0.30, q=1.50)', () => {
    const sNear = predictPinholeScale(0.6, -0.3, 1.5);
    const sFar = predictPinholeScale(1.2, -0.3, 1.5);

    expect(sNear).toBeCloseTo(1.0, 6);
    expect(sFar).toBeCloseTo(1.2, 6);

    const res = solveCalibratedAxialMotion([
      { label: 'near rigid prop', referenceDepthMeters: 0.6, scale: sNear },
      { label: 'far wall sign', referenceDepthMeters: 1.2, scale: sFar },
    ]);

    expect(res.ok).toBe(true);
    expect(res.stable).toBe(true);
    expect(res.fallbackToQualitative).toBe(false);
    expect(res.displacementMeters).toBeCloseTo(-0.3, 4);
    expect(res.forwardCorrectionMeters).toBeCloseTo(0.3, 4);
    expect(res.roundedMoveMeters).toBeCloseTo(0.3, 2);
    expect(res.moveDirection).toBe('forward');
    expect(res.effectiveZoomRatioQ).toBeCloseTo(1.5, 4);
    expect(res.restoreEffectiveZoomFactor).toBeCloseTo(2 / 3, 4);
    expect(res.headline).toContain('0.30 m');
    expect(res.headline).toContain('0.67×');
  });

  it('handles zoom-only (d = 0, q = 1.35) cleanly without demanding axial movement', () => {
    const sNear = predictPinholeScale(0.8, 0, 1.35);
    const sFar = predictPinholeScale(2.4, 0, 1.35);

    const res = solveCalibratedAxialMotion([
      { label: 'tabletop mug', referenceDepthMeters: 0.8, scale: sNear },
      { label: 'back poster', referenceDepthMeters: 2.4, scale: sFar },
    ]);

    expect(res.ok).toBe(true);
    expect(res.stable).toBe(true);
    expect(res.moveDirection).toBe('hold');
    expect(res.roundedMoveMeters).toBe(0);
    expect(res.effectiveZoomRatioQ).toBeCloseTo(1.35, 4);
    expect(res.restoreEffectiveZoomFactor).toBeCloseTo(1 / 1.35, 4);
  });

  it('handles forward motion toward scene (d = +0.25 m, q = 1.0) and cues moving BACK', () => {
    const sNear = predictPinholeScale(1.0, 0.25, 1.0);
    const sFar = predictPinholeScale(2.5, 0.25, 1.0);

    const res = solveCalibratedAxialMotion([
      { label: 'near bollard', referenceDepthMeters: 1.0, scale: sNear },
      { label: 'far doorway', referenceDepthMeters: 2.5, scale: sFar },
    ]);

    expect(res.ok).toBe(true);
    expect(res.stable).toBe(true);
    expect(res.moveDirection).toBe('backward');
    expect(res.displacementMeters).toBeCloseTo(0.25, 4);
    expect(res.forwardCorrectionMeters).toBeCloseTo(-0.25, 4);
    expect(res.roundedMoveMeters).toBeCloseTo(0.25, 2);
  });

  it('rejects near-equal depths and falls back to qualitative guidance', () => {
    const res = solveCalibratedAxialMotion([
      { label: 'anchor A', referenceDepthMeters: 1.0, scale: 1.05 },
      { label: 'anchor B', referenceDepthMeters: 1.08, scale: 1.09 },
    ]);

    expect(res.ok).toBe(false);
    expect(res.stable).toBe(false);
    expect(res.fallbackToQualitative).toBe(true);
    expect(res.reason?.toLowerCase()).toContain('too close');
  });

  it('rejects noisy / tiny boxes whose edge error destabilizes the axial sign or magnitude', () => {
    const tinyNear: NormalizedBox = { ymin: 500, xmin: 200, ymax: 520, xmax: 220 }; // 20x20 box -> huge relative edge noise
    const tinyFar: NormalizedBox = { ymin: 200, xmin: 600, ymax: 220, xmax: 620 };

    const res = solveCalibratedAxialMotion(
      [
        {
          label: 'tiny near pin',
          referenceDepthMeters: 0.8,
          referenceBox: tinyNear,
          trialBox: scaleBox(tinyNear, predictPinholeScale(0.8, -0.15, 1.15)),
        },
        {
          label: 'tiny far sticker',
          referenceDepthMeters: 1.4,
          referenceBox: tinyFar,
          trialBox: scaleBox(tinyFar, predictPinholeScale(1.4, -0.15, 1.15)),
        },
      ],
      {
        referenceImage: IMG_4_3,
        trialImage: IMG_4_3,
      }
    );

    expect(res.ok).toBe(false);
    expect(res.stable).toBe(false);
    expect(res.fallbackToQualitative).toBe(true);
    expect(res.qualitativeFallback).toBeDefined();
  });

  it('accepts a consistent 3-landmark scene via least squares + held-out checks', () => {
    const dTrue = -0.35;
    const qTrue = 1.4;
    const res = solveCalibratedAxialMotion([
      { label: 'near prop', referenceDepthMeters: 0.7, scale: predictPinholeScale(0.7, dTrue, qTrue) },
      { label: 'mid table', referenceDepthMeters: 1.4, scale: predictPinholeScale(1.4, dTrue, qTrue) },
      { label: 'far pillar', referenceDepthMeters: 2.8, scale: predictPinholeScale(2.8, dTrue, qTrue) },
    ]);

    expect(res.ok).toBe(true);
    expect(res.stable).toBe(true);
    expect(res.heldOutChecks).toHaveLength(3);
    expect(res.heldOutChecks.every((c) => c.consistent)).toBe(true);
    expect(res.displacementMeters).toBeCloseTo(dTrue, 4);
    expect(res.effectiveZoomRatioQ).toBeCloseTo(qTrue, 4);
  });

  it('detects and rejects an inconsistent third landmark via held-out check', () => {
    const dTrue = -0.3;
    const qTrue = 1.5;
    const res = solveCalibratedAxialMotion([
      { label: 'near prop', referenceDepthMeters: 0.6, scale: predictPinholeScale(0.6, dTrue, qTrue) },
      { label: 'far wall', referenceDepthMeters: 1.2, scale: predictPinholeScale(1.2, dTrue, qTrue) },
      // Corrupted 3rd landmark (e.g., wrong depth or occluded box): true scale would be 1.333, pass 1.75
      { label: 'bad mid object', referenceDepthMeters: 2.4, scale: 1.75 },
    ]);

    expect(res.ok).toBe(false);
    expect(res.stable).toBe(false);
    expect(res.fallbackToQualitative).toBe(true);
    expect(res.heldOutChecks.some((c) => !c.consistent)).toBe(true);
    expect(res.reason?.toLowerCase()).toContain('consistency');
  });

  it('rejects a near-singular denominator (S_near/Z_near ≈ S_far/Z_far)', () => {
    const res = solveCalibratedAxialMotion([
      { label: 'near', referenceDepthMeters: 0.6, scale: 0.6 },
      { label: 'far', referenceDepthMeters: 1.2, scale: 1.2 },
    ]);

    expect(res.ok).toBe(false);
    expect(res.stable).toBe(false);
    expect(res.fallbackToQualitative).toBe(true);
    expect(res.reason?.toLowerCase()).toContain('singular');
  });

  it('rejects invalid image dimensions and invalid scaleUncertaintyRatio cleanly', () => {
    const badDims = solveCalibratedAxialMotion(
      [
        { label: 'near', referenceDepthMeters: 0.6, scale: 1.0 },
        { label: 'far', referenceDepthMeters: 1.2, scale: 1.2 },
      ],
      { referenceImage: { width: 0, height: 900 }, trialImage: IMG_4_3 }
    );
    expect(badDims.ok).toBe(false);
    expect(badDims.fallbackToQualitative).toBe(true);
    expect(badDims.reason?.toLowerCase()).toContain('dimensions');

    const badNoise = solveCalibratedAxialMotion([
      { label: 'near', referenceDepthMeters: 0.6, scale: 1.0, scaleUncertaintyRatio: 0.9 },
      { label: 'far', referenceDepthMeters: 1.2, scale: 1.2 },
    ]);
    expect(badNoise.ok).toBe(false);
    expect(badNoise.reason?.toLowerCase()).toContain('uncertainty');
  });

  it('never prints Infinity% when a held-out subfit is unsolvable', () => {
    // 2 landmarks have S_i/Z_i = 1.0 (near-singular when 3rd is held out!)
    const res = solveCalibratedAxialMotion([
      { label: 'near prop', referenceDepthMeters: 0.6, scale: 0.6 },
      { label: 'mid prop', referenceDepthMeters: 1.2, scale: 1.2 },
      { label: 'far wall', referenceDepthMeters: 2.4, scale: 1.3 },
    ]);
    expect(res.ok).toBe(false);
    expect(res.fallbackToQualitative).toBe(true);
    expect(res.reason).not.toContain('Infinity%');
  });
});
