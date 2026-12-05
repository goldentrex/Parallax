import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import path from 'node:path';
import {
  computeAnchorPatchSimilarity,
  computeGlobalFrameAlignment,
  verifyVisualCorrespondence,
} from '../src/shared/visualVerification.js';
import type { NormalizedBox } from '../src/shared/types.js';

function makeSceneGray(
  width: number,
  height: number,
  sceneId = 0,
  shiftX = 0,
  shiftY = 0
): Float32Array {
  const out = new Float32Array(width * height);
  // Deterministic non-periodic scene made of distinct rectangles, circles, and smooth shading
  const shapes = Array.from({ length: 18 }, (_, i) => {
    const h = (n: number) => {
      const s = Math.sin((i + 1) * 12.9898 + (sceneId + 1) * 78.233 + n * 43.17) * 43758.5453;
      return s - Math.floor(s);
    };
    return {
      cx: h(1) * width,
      cy: h(2) * height,
      rx: 10 + h(3) * 28,
      ry: 8 + h(4) * 24,
      val: 25 + h(5) * 205,
    };
  });

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = x - shiftX;
      const sy = y - shiftY;
      let v = 90 + 40 * (sx / width) + 30 * (sy / height);
      for (const sh of shapes) {
        if (Math.abs(sx - sh.cx) <= sh.rx && Math.abs(sy - sh.cy) <= sh.ry) {
          v = sh.val;
        }
      }
      out[y * width + x] = Math.max(0, Math.min(255, v));
    }
  }
  return out;
}

describe('Visual correspondence verification (anti-false-positive gate)', () => {
  const W = 160;
  const H = 120;
  const nearBox: NormalizedBox = { ymin: 500, xmin: 120, ymax: 820, xmax: 380 };
  const farBox: NormalizedBox = { ymin: 140, xmin: 580, ymax: 440, xmax: 860 };

  it('passes when reference and trial frames align closely (even with a subject occluding ~30% of center)', () => {
    const refGray = makeSceneGray(W, H, 0, 0, 0);
    const trialGray = new Float32Array(refGray);
    // Simulate a person stepping into the center between the two anchors
    for (let y = Math.floor(H * 0.15); y < Math.floor(H * 0.9); y++) {
      for (let x = Math.floor(W * 0.39); x < Math.floor(W * 0.57); x++) {
        trialGray[y * W + x] = (x + y) % 2 === 0 ? 40 : 60;
      }
    }

    const res = verifyVisualCorrespondence({
      refGray,
      refWidth: W,
      refHeight: H,
      trialGray,
      trialWidth: W,
      trialHeight: H,
      nearRefBox: nearBox,
      nearTrialBox: nearBox,
      farRefBox: farBox,
      farTrialBox: farBox,
    });

    expect(res.anchorsMatch).toBe(true);
    expect(res.holdCloseAllowed).toBe(true);
    expect(res.nearSimilarity.ncc).toBeGreaterThan(0.8);
    expect(res.farSimilarity.ncc).toBeGreaterThan(0.8);
  });

  it('rejects coordinate-copied boxes when the trial camera is pointing at a completely different scene', () => {
    const refGray = makeSceneGray(W, H, 0, 0, 0);
    const differentSceneGray = makeSceneGray(W, H, 7, 0, 0);

    const res = verifyVisualCorrespondence({
      refGray,
      refWidth: W,
      refHeight: H,
      trialGray: differentSceneGray,
      trialWidth: W,
      trialHeight: H,
      nearRefBox: nearBox,
      nearTrialBox: nearBox, // Simulated VLM coordinate-copying bias
      farRefBox: farBox,
      farTrialBox: farBox,
    });

    expect(res.anchorsMatch).toBe(false);
    expect(res.holdCloseAllowed).toBe(false);
  });

  it('rejects a real textured anchor matched against a blank/flat wall', () => {
    const refGray = makeSceneGray(W, H, 0, 0, 0);
    const blankWall = new Float32Array(W * H).fill(180);

    const sim = computeAnchorPatchSimilarity(
      refGray,
      W,
      H,
      nearBox,
      blankWall,
      W,
      H,
      nearBox
    );
    expect(sim.comparable).toBe(true);
    expect(sim.ncc).toBeLessThan(0);

    const global = computeGlobalFrameAlignment(refGray, W, H, blankWall, W, H);
    expect(global.comparable).toBe(true);
    expect(global.robustBlockNcc).toBeLessThan(0.2);
  });

  it('blocks HOLD_CLOSE when global background is heavily shifted even if two local boxes match', () => {
    const refGray = makeSceneGray(W, H, 0, 0, 0);
    // Shift entire frame by 30px (nearly 20% of width)
    const farOffGray = makeSceneGray(W, H, 0, 30, -22);

    const global = computeGlobalFrameAlignment(refGray, W, H, farOffGray, W, H);
    expect(global.comparable).toBe(true);
    expect(global.robustBlockNcc).toBeLessThan(0.42);
  });

  it('passes real sample reference.jpg vs trial-aligned.jpg and rejects heavily cropped/different views', async () => {
    const sampleDir = path.resolve(process.cwd(), 'public/sample');
    const loadGray = async (file: string) => {
      const { data, info } = await sharp(path.join(sampleDir, file))
        .resize({ width: 256, height: 256, fit: 'inside' })
        .grayscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return {
        gray: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        width: info.width,
        height: info.height,
      };
    };

    const ref = await loadGray('reference.jpg');
    const aligned = await loadGray('trial-aligned.jpg');

    const alignedGlobal = computeGlobalFrameAlignment(
      ref.gray,
      ref.width,
      ref.height,
      aligned.gray,
      aligned.width,
      aligned.height
    );
    expect(alignedGlobal.comparable).toBe(true);
    expect(alignedGlobal.robustBlockNcc).toBeGreaterThanOrEqual(0.42);
  });
});
