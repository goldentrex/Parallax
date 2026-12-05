import { describe, expect, it } from 'vitest';
import {
  createLocalParallaxTracker,
  detectShiTomasiFeatures,
  rgbaToGrayscale,
} from '../src/shared/localOpticalFlow.js';
import type { NormalizedBox } from '../src/shared/types.js';

const WIDTH = 240;
const HEIGHT = 180;
const REF_DIMS = { width: 1600, height: 1200 }; // 4:3 matching 240x180

const NEAR_BOX: NormalizedBox = {
  ymin: 450,
  xmin: 120,
  ymax: 850,
  xmax: 450,
};

const FAR_BOX: NormalizedBox = {
  ymin: 140,
  xmin: 550,
  ymax: 520,
  xmax: 900,
};

interface PatchSpec {
  box: NormalizedBox;
  scale: number;
  dxPx: number;
  dyPx: number;
  freqX: number;
  freqY: number;
  phase: number;
}

/**
 * Renders a deterministic, smooth anti-aliased multi-frequency grid/checkerboard texture
 * inside each landmark region so pyramidal KLT + NCC have rich, unique 2D corners.
 */
function renderSyntheticScene(
  nearSpec: PatchSpec,
  farSpec: PatchSpec,
  occludeFar = false
): Float32Array {
  const gray = new Float32Array(WIDTH * HEIGHT);

  // Subtle low-contrast ambient background
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      gray[y * WIDTH + x] = 96 + 4 * Math.sin(x * 0.04) * Math.cos(y * 0.04);
    }
  }

  const drawPatch = (spec: PatchSpec) => {
    const seedCx = ((spec.box.xmin + spec.box.xmax) / 2000) * WIDTH;
    const seedCy = ((spec.box.ymin + spec.box.ymax) / 2000) * HEIGHT;
    const seedHalfW = ((spec.box.xmax - spec.box.xmin) / 2000) * WIDTH;
    const seedHalfH = ((spec.box.ymax - spec.box.ymin) / 2000) * HEIGHT;

    const currCx = seedCx + spec.dxPx;
    const currCy = seedCy + spec.dyPx;
    const currHalfW = seedHalfW * spec.scale + 4;
    const currHalfH = seedHalfH * spec.scale + 4;

    const x0 = Math.max(0, Math.floor(currCx - currHalfW));
    const x1 = Math.min(WIDTH - 1, Math.ceil(currCx + currHalfW));
    const y0 = Math.max(0, Math.floor(currCy - currHalfH));
    const y1 = Math.min(HEIGHT - 1, Math.ceil(currCy + currHalfH));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        // Map back into canonical landmark object coordinates
        const u = (x - currCx) / spec.scale;
        const v = (y - currCy) / spec.scale;

        // Multi-frequency non-periodic corner pattern (unique local patches for NCC)
        const checkA = Math.sin(u * spec.freqX + spec.phase) * Math.sin(v * spec.freqY + spec.phase);
        const checkB = Math.cos((u + v * 0.35) * (spec.freqX * 0.47) - spec.phase) *
          Math.cos((v - u * 0.25) * (spec.freqY * 0.53) + spec.phase * 0.5);
        const radial = Math.cos(0.09 * Math.hypot(u + 7, v - 5));

        const val = 128 + 72 * checkA + 34 * checkB + 16 * radial;
        gray[y * WIDTH + x] = Math.max(0, Math.min(255, val));
      }
    }
  };

  drawPatch(nearSpec);

  if (occludeFar) {
    const x0 = Math.max(0, Math.floor((FAR_BOX.xmin / 1000) * WIDTH) - 6);
    const x1 = Math.min(WIDTH - 1, Math.ceil((FAR_BOX.xmax / 1000) * WIDTH) + 6);
    const y0 = Math.max(0, Math.floor((FAR_BOX.ymin / 1000) * HEIGHT) - 6);
    const y1 = Math.min(HEIGHT - 1, Math.ceil((FAR_BOX.ymax / 1000) * HEIGHT) + 6);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        gray[y * WIDTH + x] = 122; // Flat gray occlusion
      }
    }
  } else {
    drawPatch(farSpec);
  }

  return gray;
}

describe('Prompt 5A local optical flow & continuous parallax tracker', () => {
  const baseNear: PatchSpec = {
    box: NEAR_BOX,
    scale: 1.0,
    dxPx: 0,
    dyPx: 0,
    freqX: 0.42,
    freqY: 0.44,
    phase: 0.3,
  };

  const baseFar: PatchSpec = {
    box: FAR_BOX,
    scale: 1.0,
    dxPx: 0,
    dyPx: 0,
    freqX: 0.38,
    freqY: 0.41,
    phase: 1.4,
  };

  it('converts RGBA buffers to grayscale accurately and detects distributed Shi-Tomasi corners', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let i = 0; i < seedGray.length; i++) {
      const v = Math.round(seedGray[i]);
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }

    const converted = rgbaToGrayscale(rgba, WIDTH, HEIGHT);
    expect(converted.length).toBe(WIDTH * HEIGHT);
    expect(converted[1000]).toBeCloseTo(Math.round(seedGray[1000]), 1);

    const corners = detectShiTomasiFeatures(converted, WIDTH, HEIGHT, NEAR_BOX);
    expect(corners.length).toBeGreaterThanOrEqual(8);
    expect(corners.length).toBeLessThanOrEqual(16);
  });

  it('Test 1: keeps state === "tracking" with high inliers across identical and slightly jittered frames', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    const created = createLocalParallaxTracker({
      seedGray,
      width: WIDTH,
      height: HEIGHT,
      referenceImage: REF_DIMS,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: NEAR_BOX,
        trialBox: NEAR_BOX,
        manuallyConfirmed: true,
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: FAR_BOX,
        trialBox: FAR_BOX,
        manuallyConfirmed: true,
      },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Frame 1: identical
    const step1 = created.tracker.stepFrame(seedGray);
    expect(step1.state).toBe('tracking');
    if (step1.state !== 'tracking') return;
    expect(step1.inliersNear).toBeGreaterThanOrEqual(8);
    expect(step1.inliersFar).toBeGreaterThanOrEqual(8);
    expect(step1.guidance.cueId).toBe('HOLD_CLOSE');

    // Frame 2: slight handheld camera jitter (+1.2px x, -0.9px y)
    const jitterGray = renderSyntheticScene(
      { ...baseNear, dxPx: 1.2, dyPx: -0.9 },
      { ...baseFar, dxPx: 1.2, dyPx: -0.9 }
    );
    const step2 = created.tracker.stepFrame(jitterGray);
    expect(step2.state).toBe('tracking');
    if (step2.state !== 'tracking') return;
    expect(step2.inliersNear).toBeGreaterThanOrEqual(6);
    expect(step2.inliersFar).toBeGreaterThanOrEqual(6);
    expect(step2.guidance.cueId).toBe('HOLD_CLOSE');
  });

  it('Test 2: tracks simulated step-back + zoom-in (Far 1.20x, Near 0.94x) and emits MOVE_CLOSER / MOVE_CLOSER_AND_WIDEN', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    const created = createLocalParallaxTracker({
      seedGray,
      width: WIDTH,
      height: HEIGHT,
      referenceImage: REF_DIMS,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: NEAR_BOX,
        trialBox: NEAR_BOX,
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: FAR_BOX,
        trialBox: FAR_BOX,
      },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Smoothly ramp across realistic 6Hz frames to Far = 1.20x, Near = 0.94x
    // (avoids exceeding the 16% single-frame jump gate while testing cumulative scale tracking + EMA + hysteresis)
    const schedule = [
      { near: 0.98, far: 1.07 },
      { near: 0.96, far: 1.14 },
      { near: 0.94, far: 1.20 },
      { near: 0.94, far: 1.20 },
      { near: 0.94, far: 1.20 },
      { near: 0.94, far: 1.20 },
    ];

    let lastStep = created.tracker.stepFrame(seedGray);
    for (const s of schedule) {
      const frame = renderSyntheticScene(
        { ...baseNear, scale: s.near },
        { ...baseFar, scale: s.far }
      );
      lastStep = created.tracker.stepFrame(frame);
      expect(lastStep.state).toBe('tracking');
    }

    expect(lastStep.state).toBe('tracking');
    if (lastStep.state !== 'tracking') return;

    const nearTrackedWidth = lastStep.trackedNearBox.xmax - lastStep.trackedNearBox.xmin;
    const nearSeedWidth = NEAR_BOX.xmax - NEAR_BOX.xmin;
    const farTrackedWidth = lastStep.trackedFarBox.xmax - lastStep.trackedFarBox.xmin;
    const farSeedWidth = FAR_BOX.xmax - FAR_BOX.xmin;

    expect(nearTrackedWidth).toBeLessThan(nearSeedWidth);
    expect(farTrackedWidth).toBeGreaterThan(farSeedWidth * 1.12);
    expect(['MOVE_CLOSER', 'MOVE_CLOSER_AND_WIDEN']).toContain(
      lastStep.guidance.cueId
    );
    expect(lastStep.guidance.cueId).toBe('MOVE_CLOSER_AND_WIDEN');
  });

  it('Test 3: immediately transitions to state === "lost" and clears guidance to null when Far region is occluded', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    const created = createLocalParallaxTracker({
      seedGray,
      width: WIDTH,
      height: HEIGHT,
      referenceImage: REF_DIMS,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: NEAR_BOX,
        trialBox: NEAR_BOX,
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: FAR_BOX,
        trialBox: FAR_BOX,
      },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const initialStep = created.tracker.stepFrame(seedGray);
    expect(initialStep.state).toBe('tracking');

    // Wipe Far landmark region to flat gray (simulating a passerby or hand occluding background anchor)
    const occludedFrame = renderSyntheticScene(baseNear, baseFar, true);
    const occludedStep = created.tracker.stepFrame(occludedFrame);

    expect(occludedStep.state).toBe('lost');
    expect(occludedStep.guidance).toBeNull();
    expect(occludedStep.trackedNearBox).toBeNull();
    expect(occludedStep.trackedFarBox).toBeNull();
  });

  it('Test 4: tracks larger handheld pan (+12px x, -8px y) in a single step via 3-level pyramid', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    const created = createLocalParallaxTracker({
      seedGray,
      width: WIDTH,
      height: HEIGHT,
      referenceImage: REF_DIMS,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: NEAR_BOX,
        trialBox: NEAR_BOX,
        manuallyConfirmed: true,
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: FAR_BOX,
        trialBox: FAR_BOX,
        manuallyConfirmed: true,
      },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const pannedFrame = renderSyntheticScene(
      { ...baseNear, dxPx: 12, dyPx: -8 },
      { ...baseFar, dxPx: 12, dyPx: -8 }
    );
    const step = created.tracker.stepFrame(pannedFrame);

    expect(step.state).toBe('tracking');
    if (step.state !== 'tracking') return;
    expect(step.inliersNear).toBeGreaterThanOrEqual(6);
    expect(step.inliersFar).toBeGreaterThanOrEqual(6);
  });

  it('Test 5: blocks false HOLD_CLOSE when referenceGray does not visually match the live frame', () => {
    const seedGray = renderSyntheticScene(baseNear, baseFar);
    // Reference frame is completely different (shifted far away)
    const mismatchedRefGray = renderSyntheticScene(
      { ...baseNear, dxPx: 90, dyPx: -65 },
      { ...baseFar, dxPx: -85, dyPx: 55 }
    );

    const created = createLocalParallaxTracker({
      seedGray,
      referenceGray: mismatchedRefGray,
      width: WIDTH,
      height: HEIGHT,
      referenceImage: REF_DIMS,
      nearLandmark: {
        label: 'stone bollard',
        referenceBox: NEAR_BOX,
        trialBox: NEAR_BOX,
        manuallyConfirmed: true,
      },
      farLandmark: {
        label: 'clock tower arch',
        referenceBox: FAR_BOX,
        trialBox: FAR_BOX,
        manuallyConfirmed: true,
      },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Even though live frame matches seedGray (so KLT inliers are high and boxes == refBox),
    // visual verification against referenceGray must block HOLD_CLOSE and transition to lost.
    const step = created.tracker.stepFrame(seedGray);
    expect(step.state).toBe('lost');
  });
});
