import type { NormalizedBox } from './types.js';

export interface AnchorPatchSimilarity {
  comparable: boolean;
  /** Best zero-mean intensity NCC in [-1, 1] over a small ±1 grid-cell shift tolerance. */
  ncc: number;
  refVariance: number;
  trialVariance: number;
}

export interface GlobalAlignmentResult {
  comparable: boolean;
  /** Robust upper-quantile (70th percentile) block NCC across textured blocks, invariant to a subject entering the frame. */
  robustBlockNcc: number;
  /** Fraction of textured blocks with NCC >= 0.45. */
  alignedBlockFraction: number;
  texturedBlockCount: number;
}

export interface VisualMatchVerificationResult {
  anchorsMatch: boolean;
  nearSimilarity: AnchorPatchSimilarity;
  farSimilarity: AnchorPatchSimilarity;
  globalAlignment: GlobalAlignmentResult;
  /** True only if global static-scene alignment is strong enough to allow HOLD_CLOSE. */
  holdCloseAllowed: boolean;
  reason?: string;
}

export const DEFAULT_VISUAL_VERIFICATION_THRESHOLDS = {
  /** Minimum per-anchor patch NCC to accept a Gemini landmark correspondence. */
  minAnchorNcc: 0.25,
  /** Minimum mean NCC across near + far anchors. */
  minMeanAnchorNcc: 0.32,
  /** Minimum robust (70th percentile) block NCC to allow claiming HOLD_CLOSE. */
  minHoldCloseGlobalNcc: 0.42,
  /** Minimum fraction of textured background blocks aligned to allow HOLD_CLOSE. */
  minHoldCloseBlockFraction: 0.35,
} as const;

const LOW_VARIANCE_EPS = 3.0;
const TEXTURED_VARIANCE_MIN = 12.0;

function sampleBilinearGray(
  gray: Float32Array | Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
): number {
  const cx = Math.min(width - 1.0001, Math.max(0, x));
  const cy = Math.min(height - 1.0001, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const row0 = y0 * width;
  const row1 = y1 * width;
  const v00 = gray[row0 + x0];
  const v10 = gray[row0 + x1];
  const v01 = gray[row1 + x0];
  const v11 = gray[row1 + x1];

  const top = v00 + fx * (v10 - v00);
  const bot = v01 + fx * (v11 - v01);
  return top + fy * (bot - top);
}

function sampleBoxPatch(
  gray: Float32Array | Uint8Array,
  width: number,
  height: number,
  box: NormalizedBox,
  patchSize: number
): Float32Array {
  const out = new Float32Array(patchSize * patchSize);
  const x0 = (box.xmin / 1000) * (width - 1);
  const x1 = (box.xmax / 1000) * (width - 1);
  const y0 = (box.ymin / 1000) * (height - 1);
  const y1 = (box.ymax / 1000) * (height - 1);
  const spanX = Math.max(1e-3, x1 - x0);
  const spanY = Math.max(1e-3, y1 - y0);

  for (let py = 0; py < patchSize; py++) {
    const sy = y0 + ((py + 0.5) / patchSize) * spanY;
    const row = py * patchSize;
    for (let px = 0; px < patchSize; px++) {
      const sx = x0 + ((px + 0.5) / patchSize) * spanX;
      out[row + px] = sampleBilinearGray(gray, width, height, sx, sy);
    }
  }
  return out;
}

function computePatchStats(
  patchA: Float32Array,
  patchB: Float32Array,
  size: number,
  shiftX: number,
  shiftY: number,
  margin: number
): { ncc: number; varA: number; varB: number } {
  const start = margin;
  const end = size - margin;
  const n = (end - start) * (end - start);
  if (n <= 0) return { ncc: -1, varA: 0, varB: 0 };

  let sumA = 0;
  let sumB = 0;
  for (let y = start; y < end; y++) {
    const rowA = y * size;
    const rowB = (y + shiftY) * size;
    for (let x = start; x < end; x++) {
      sumA += patchA[rowA + x];
      sumB += patchB[rowB + x + shiftX];
    }
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let varA = 0;
  let varB = 0;
  let cov = 0;
  for (let y = start; y < end; y++) {
    const rowA = y * size;
    const rowB = (y + shiftY) * size;
    for (let x = start; x < end; x++) {
      const da = patchA[rowA + x] - meanA;
      const db = patchB[rowB + x + shiftX] - meanB;
      varA += da * da;
      varB += db * db;
      cov += da * db;
    }
  }

  const varAPerPx = varA / n;
  const varBPerPx = varB / n;
  if (varAPerPx < LOW_VARIANCE_EPS || varBPerPx < LOW_VARIANCE_EPS) {
    return { ncc: -1, varA: varAPerPx, varB: varBPerPx };
  }
  return {
    ncc: cov / Math.sqrt(varA * varB),
    varA: varAPerPx,
    varB: varBPerPx,
  };
}

/**
 * Compares the normalized appearance inside `refBox` (in `refGray`) vs `trialBox` (in `trialGray`).
 * Uses a ±1-cell shift search (~±4% of box width/height) to tolerate small bounding-box jitter
 * while decisively rejecting hallucinated or coordinate-copied boxes on unrelated scene regions.
 */
export function computeAnchorPatchSimilarity(
  refGray: Float32Array | Uint8Array,
  refW: number,
  refH: number,
  refBox: NormalizedBox,
  trialGray: Float32Array | Uint8Array,
  trialW: number,
  trialH: number,
  trialBox: NormalizedBox,
  patchSize = 24
): AnchorPatchSimilarity {
  if (refW < 8 || refH < 8 || trialW < 8 || trialH < 8) {
    return { comparable: false, ncc: 1, refVariance: 0, trialVariance: 0 };
  }

  const patchRef = sampleBoxPatch(refGray, refW, refH, refBox, patchSize);
  const patchTrial = sampleBoxPatch(trialGray, trialW, trialH, trialBox, patchSize);

  const centerStats = computePatchStats(patchRef, patchTrial, patchSize, 0, 0, 1);

  // If BOTH crops are completely flat (e.g., synthetic solid-color test images), we cannot prove mismatch.
  if (
    centerStats.varA < LOW_VARIANCE_EPS &&
    centerStats.varB < LOW_VARIANCE_EPS
  ) {
    return {
      comparable: false,
      ncc: 1,
      refVariance: centerStats.varA,
      trialVariance: centerStats.varB,
    };
  }

  // If one crop is textured and the other is flat (e.g., real landmark vs blank wall), it's a clear mismatch.
  if (
    (centerStats.varA >= TEXTURED_VARIANCE_MIN && centerStats.varB < LOW_VARIANCE_EPS) ||
    (centerStats.varB >= TEXTURED_VARIANCE_MIN && centerStats.varA < LOW_VARIANCE_EPS)
  ) {
    return {
      comparable: true,
      ncc: -1,
      refVariance: centerStats.varA,
      trialVariance: centerStats.varB,
    };
  }

  let bestNcc = centerStats.ncc;
  for (let sy = -1; sy <= 1; sy++) {
    for (let sx = -1; sx <= 1; sx++) {
      if (sx === 0 && sy === 0) continue;
      const stats = computePatchStats(patchRef, patchTrial, patchSize, sx, sy, 1);
      if (stats.ncc > bestNcc) {
        bestNcc = stats.ncc;
      }
    }
  }

  return {
    comparable: true,
    ncc: bestNcc,
    refVariance: centerStats.varA,
    trialVariance: centerStats.varB,
  };
}

function resampleGrayGrid(
  gray: Float32Array | Uint8Array,
  width: number,
  height: number,
  outW: number,
  outH: number
): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const sy = ((y + 0.5) / outH) * (height - 1);
    const row = y * outW;
    for (let x = 0; x < outW; x++) {
      const sx = ((x + 0.5) / outW) * (width - 1);
      out[row + x] = sampleBilinearGray(gray, width, height, sx, sy);
    }
  }
  return out;
}

/**
 * Computes block-wise visual alignment between the full reference and trial frames.
 * Uses the 70th-percentile block NCC across textured blocks so a person stepping into
 * up to ~40-50% of the frame does NOT cause false negatives, while a genuinely misaligned
 * camera (far away, rotated, or pointing elsewhere) fails cleanly.
 */
export function computeGlobalFrameAlignment(
  refGray: Float32Array | Uint8Array,
  refW: number,
  refH: number,
  trialGray: Float32Array | Uint8Array,
  trialW: number,
  trialH: number
): GlobalAlignmentResult {
  if (refW < 16 || refH < 16 || trialW < 16 || trialH < 16) {
    return {
      comparable: false,
      robustBlockNcc: 1,
      alignedBlockFraction: 1,
      texturedBlockCount: 0,
    };
  }

  const gridW = 48;
  const gridH = 36;
  const gRef = resampleGrayGrid(refGray, refW, refH, gridW, gridH);
  const gTrial = resampleGrayGrid(trialGray, trialW, trialH, gridW, gridH);

  const cols = 4;
  const rows = 4;
  const blockW = gridW / cols; // 12
  const blockH = gridH / rows; // 9

  const blockScores: number[] = [];
  let alignedCount = 0;

  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const xStart = bx * blockW;
      const yStart = by * blockH;

      // Measure block variance first
      const n = blockW * blockH;
      let sumA = 0;
      let sumB = 0;
      for (let dy = 0; dy < blockH; dy++) {
        const r = (yStart + dy) * gridW + xStart;
        for (let dx = 0; dx < blockW; dx++) {
          sumA += gRef[r + dx];
          sumB += gTrial[r + dx];
        }
      }
      const meanA = sumA / n;
      const meanB = sumB / n;
      let varA = 0;
      let varB = 0;
      for (let dy = 0; dy < blockH; dy++) {
        const r = (yStart + dy) * gridW + xStart;
        for (let dx = 0; dx < blockW; dx++) {
          const da = gRef[r + dx] - meanA;
          const db = gTrial[r + dx] - meanB;
          varA += da * da;
          varB += db * db;
        }
      }
      const vA = varA / n;
      const vB = varB / n;

      // Skip mutually flat sky/wall blocks
      if (vA < LOW_VARIANCE_EPS && vB < LOW_VARIANCE_EPS) {
        continue;
      }
      if (
        (vA >= TEXTURED_VARIANCE_MIN && vB < LOW_VARIANCE_EPS) ||
        (vB >= TEXTURED_VARIANCE_MIN && vA < LOW_VARIANCE_EPS)
      ) {
        blockScores.push(-1);
        continue;
      }

      // Evaluate best NCC over a small ±1 cell shift (~±2% of frame)
      let bestBlockNcc = -1;
      for (let sy = -1; sy <= 1; sy++) {
        for (let sx = -1; sx <= 1; sx++) {
          let sA = 0;
          let sB = 0;
          let count = 0;
          for (let dy = 0; dy < blockH; dy++) {
            const ty = yStart + dy + sy;
            if (ty < 0 || ty >= gridH) continue;
            const rA = (yStart + dy) * gridW;
            const rB = ty * gridW;
            for (let dx = 0; dx < blockW; dx++) {
              const tx = xStart + dx + sx;
              if (tx < 0 || tx >= gridW) continue;
              sA += gRef[rA + xStart + dx];
              sB += gTrial[rB + tx];
              count++;
            }
          }
          if (count < 24) continue;
          const mA = sA / count;
          const mB = sB / count;
          let va = 0;
          let vb = 0;
          let cv = 0;
          for (let dy = 0; dy < blockH; dy++) {
            const ty = yStart + dy + sy;
            if (ty < 0 || ty >= gridH) continue;
            const rA = (yStart + dy) * gridW;
            const rB = ty * gridW;
            for (let dx = 0; dx < blockW; dx++) {
              const tx = xStart + dx + sx;
              if (tx < 0 || tx >= gridW) continue;
              const da = gRef[rA + xStart + dx] - mA;
              const db = gTrial[rB + tx] - mB;
              va += da * da;
              vb += db * db;
              cv += da * db;
            }
          }
          if (va < count * LOW_VARIANCE_EPS || vb < count * LOW_VARIANCE_EPS) {
            continue;
          }
          const ncc = cv / Math.sqrt(va * vb);
          if (ncc > bestBlockNcc) {
            bestBlockNcc = ncc;
          }
        }
      }

      blockScores.push(bestBlockNcc);
      if (bestBlockNcc >= 0.45) {
        alignedCount++;
      }
    }
  }

  if (blockScores.length === 0) {
    return {
      comparable: false,
      robustBlockNcc: 1,
      alignedBlockFraction: 1,
      texturedBlockCount: 0,
    };
  }

  blockScores.sort((a, b) => a - b);
  const p70Idx = Math.min(
    blockScores.length - 1,
    Math.floor(blockScores.length * 0.7)
  );

  return {
    comparable: true,
    robustBlockNcc: blockScores[p70Idx],
    alignedBlockFraction: alignedCount / blockScores.length,
    texturedBlockCount: blockScores.length,
  };
}

/**
 * Full visual verification combining anchor-patch correspondence checks and global frame alignment.
 */
export function verifyVisualCorrespondence(input: {
  refGray: Float32Array | Uint8Array;
  refWidth: number;
  refHeight: number;
  trialGray: Float32Array | Uint8Array;
  trialWidth: number;
  trialHeight: number;
  nearRefBox: NormalizedBox;
  nearTrialBox: NormalizedBox;
  farRefBox: NormalizedBox;
  farTrialBox: NormalizedBox;
}): VisualMatchVerificationResult {
  const nearSimilarity = computeAnchorPatchSimilarity(
    input.refGray,
    input.refWidth,
    input.refHeight,
    input.nearRefBox,
    input.trialGray,
    input.trialWidth,
    input.trialHeight,
    input.nearTrialBox
  );

  const farSimilarity = computeAnchorPatchSimilarity(
    input.refGray,
    input.refWidth,
    input.refHeight,
    input.farRefBox,
    input.trialGray,
    input.trialWidth,
    input.trialHeight,
    input.farTrialBox
  );

  const globalAlignment = computeGlobalFrameAlignment(
    input.refGray,
    input.refWidth,
    input.refHeight,
    input.trialGray,
    input.trialWidth,
    input.trialHeight
  );

  let anchorsMatch = true;
  let reason: string | undefined;

  if (nearSimilarity.comparable && nearSimilarity.ncc < DEFAULT_VISUAL_VERIFICATION_THRESHOLDS.minAnchorNcc) {
    anchorsMatch = false;
    reason = `Foreground anchor appearance did not visually match the reference (similarity ${(nearSimilarity.ncc * 100).toFixed(0)}%).`;
  } else if (farSimilarity.comparable && farSimilarity.ncc < DEFAULT_VISUAL_VERIFICATION_THRESHOLDS.minAnchorNcc) {
    anchorsMatch = false;
    reason = `Background anchor appearance did not visually match the reference (similarity ${(farSimilarity.ncc * 100).toFixed(0)}%).`;
  } else if (
    nearSimilarity.comparable &&
    farSimilarity.comparable &&
    (nearSimilarity.ncc + farSimilarity.ncc) / 2 < DEFAULT_VISUAL_VERIFICATION_THRESHOLDS.minMeanAnchorNcc
  ) {
    anchorsMatch = false;
    reason = `Matched landmark appearances were too dissimilar from the reference photo (mean similarity ${(((nearSimilarity.ncc + farSimilarity.ncc) / 2) * 100).toFixed(0)}%).`;
  }

  const holdCloseAllowed =
    anchorsMatch &&
    (!globalAlignment.comparable ||
      (globalAlignment.robustBlockNcc >=
        DEFAULT_VISUAL_VERIFICATION_THRESHOLDS.minHoldCloseGlobalNcc &&
        globalAlignment.alignedBlockFraction >=
          DEFAULT_VISUAL_VERIFICATION_THRESHOLDS.minHoldCloseBlockFraction));

  if (anchorsMatch && !holdCloseAllowed) {
    reason = `Live framing does not visually align with the reference background yet (${Math.round(globalAlignment.alignedBlockFraction * 100)}% scene agreement).`;
  }

  return {
    anchorsMatch,
    nearSimilarity,
    farSimilarity,
    globalAlignment,
    holdCloseAllowed,
    reason,
  };
}
