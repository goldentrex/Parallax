import { describe, expect, it } from 'vitest';
import {
  validateAndNormalizeBox2d,
  validateLandmarkPair,
} from '../src/shared/boxes.js';
import { parseAndValidateLandmarkJson } from '../src/server/gemini.js';

describe('validateAndNormalizeBox2d', () => {
  it('accepts valid [ymin, xmin, ymax, xmax] coordinates in 0..1000', () => {
    const res = validateAndNormalizeBox2d([150, 220, 480, 510], 'Test');
    expect(res.valid).toBe(true);
    expect(res.box).toEqual({
      ymin: 150,
      xmin: 220,
      ymax: 480,
      xmax: 510,
    });
  });

  it('rejects reversed box order (ymin >= ymax or xmin >= xmax)', () => {
    const reversedY = validateAndNormalizeBox2d([500, 100, 200, 400], 'YOrder');
    expect(reversedY.valid).toBe(false);
    expect(reversedY.reason).toContain('invalid box order');

    const reversedX = validateAndNormalizeBox2d([100, 700, 400, 200], 'XOrder');
    expect(reversedX.valid).toBe(false);
    expect(reversedX.reason).toContain('invalid box order');
  });

  it('rejects accidental [0..1] unit-normalized coordinates', () => {
    const unitBox = validateAndNormalizeBox2d([0.12, 0.25, 0.55, 0.75], 'Unit');
    expect(unitBox.valid).toBe(false);
    expect(unitBox.reason).toContain('[0, 1] scale');
  });

  it('rejects boxes clipped at the frame border when rejectClippedEdges is true', () => {
    const clipped = validateAndNormalizeBox2d([0, 150, 320, 420], 'Clipped');
    expect(clipped.valid).toBe(false);
    expect(clipped.reason).toContain('clipped');
  });

  it('rejects people and reflections as static geometry anchors', () => {
    const personAnchor = validateLandmarkPair(
      {
        label: 'Smiling person in blue jacket',
        referenceBox2d: [200, 300, 800, 600],
        trialBox2d: [210, 310, 810, 610],
      },
      'Near landmark'
    );
    expect(personAnchor.valid).toBe(false);
    expect(personAnchor.reason).toContain('person');
  });

  it('downgrades matched=true to matched=false with explanation when Gemini outputs invalid boxes', () => {
    const raw = JSON.stringify({
      matched: true,
      explanation: 'Matched anchors.',
      nearLandmark: {
        label: 'Stone bollard',
        referenceBox2d: [800, 200, 400, 350], // reversed ymin/ymax
        trialBox2d: [400, 200, 800, 350],
      },
      farLandmark: {
        label: 'Clock tower',
        referenceBox2d: [120, 650, 420, 850],
        trialBox2d: [100, 630, 450, 870],
      },
    });

    const parsed = parseAndValidateLandmarkJson(raw, {
      model: 'gemini-4-hydrogen',
      backend: 'enterprise',
      referenceImage: { width: 1200, height: 900 },
      trialImage: { width: 1200, height: 900 },
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.matched).toBe(false);
    expect(parsed.nearLandmark).toBeNull();
    expect(parsed.farLandmark).toBeNull();
  });
});
