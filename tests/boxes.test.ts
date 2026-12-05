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

  it('defaults rejectClippedEdges to true even when an empty options object is passed', () => {
    const clipped = validateAndNormalizeBox2d([2, 150, 320, 420], 'EmptyOpts', {});
    expect(clipped.valid).toBe(false);
    expect(clipped.reason).toContain('clipped');
  });

  it('rejects out-of-bounds coordinates on all four box edges and full-frame degenerate boxes', () => {
    const outHighMin = validateAndNormalizeBox2d([1200, 100, 500, 400], 'HighMin');
    expect(outHighMin.valid).toBe(false);
    expect(outHighMin.reason).toContain('out of [0, 1000] bounds');

    const outLowMax = validateAndNormalizeBox2d([50, 100, -25, 400], 'LowMax');
    expect(outLowMax.valid).toBe(false);
    expect(outLowMax.reason).toContain('out of [0, 1000] bounds');

    const fullFrame = validateAndNormalizeBox2d([10, 10, 980, 980], 'FullFrame');
    expect(fullFrame.valid).toBe(false);
    expect(fullFrame.reason).toContain('not a localized landmark');

    // Tiny overshoot clamps cleanly when rejectClippedEdges is false
    const clamped = validateAndNormalizeBox2d([-2, 100, 500, 1003], 'Clamped', {
      rejectClippedEdges: false,
    });
    expect(clamped.valid).toBe(true);
    expect(clamped.box).toEqual({ ymin: 0, xmin: 100, ymax: 500, xmax: 1000 });
  });

  it('parses markdown-fenced JSON from Gemini and captures both validation notes when both landmarks fail', () => {
    const fenced = '```json\n' + JSON.stringify({
      matched: true,
      explanation: 'Matched both anchors.',
      nearLandmark: {
        label: 'Stone bollard',
        referenceBox2d: [500, 150, 800, 350],
        trialBox2d: [510, 160, 810, 360],
      },
      farLandmark: {
        label: 'Clock tower',
        referenceBox2d: [120, 620, 420, 840],
        trialBox2d: [110, 610, 430, 850],
      },
    }) + '\n```';

    const okParsed = parseAndValidateLandmarkJson(fenced, {
      model: 'gemini-4-hydrogen',
      backend: 'enterprise',
      referenceImage: { width: 1200, height: 900 },
      trialImage: { width: 1200, height: 900 },
    });
    expect(okParsed.matched).toBe(true);
    expect(okParsed.nearLandmark?.label).toBe('Stone bollard');

    const bothBad = JSON.stringify({
      matched: true,
      explanation: 'Bad boxes.',
      nearLandmark: {
        label: 'Smiling person',
        referenceBox2d: [200, 200, 500, 500],
        trialBox2d: [200, 200, 500, 500],
      },
      farLandmark: {
        label: 'Clock tower',
        referenceBox2d: [0, 600, 400, 800], // clipped
        trialBox2d: [100, 600, 400, 800],
      },
    });
    const badParsed = parseAndValidateLandmarkJson(bothBad, {
      model: 'gemini-4-hydrogen',
      backend: 'enterprise',
      referenceImage: { width: 1200, height: 900 },
      trialImage: { width: 1200, height: 900 },
    });
    expect(badParsed.matched).toBe(false);
    expect(badParsed.validationNotes).toHaveLength(2);
  });
});
