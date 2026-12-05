import {
  evaluateQualitativeGeometry,
  type QualitativeGeometryResult,
} from './geometry.js';
import { verifyVisualCorrespondence } from './visualVerification.js';
import type {
  ImageDimensions,
  LandmarkCorrespondence,
  NormalizedBox,
} from './types.js';

export interface CornerFeature {
  x: number;
  y: number;
  score: number;
}

export interface DetectShiTomasiOptions {
  maxCorners?: number;
  minDistance?: number;
  minEigen?: number;
}

export interface TrackedPointResult {
  x: number;
  y: number;
  valid: boolean;
  ncc: number;
}

export interface TrackKltOptions {
  windowRadius?: number;
  iterations?: number;
  minNcc?: number;
}

export interface LocalParallaxTrackerSeed {
  seedGray: Float32Array;
  /** Optional grayscale reference photo at the same `width × height` for direct visual verification of HOLD_CLOSE. */
  referenceGray?: Float32Array | null;
  width: number;
  height: number;
  referenceImage: ImageDimensions;
  nearLandmark: LandmarkCorrespondence & { manuallyConfirmed?: boolean };
  farLandmark: LandmarkCorrespondence & { manuallyConfirmed?: boolean };
}

export type LocalTrackerStepResult =
  | {
      state: 'tracking';
      guidance: QualitativeGeometryResult;
      trackedNearBox: NormalizedBox;
      trackedFarBox: NormalizedBox;
      inliersNear: number;
      inliersFar: number;
      stepMs: number;
    }
  | {
      state: 'lost';
      reason: string;
      guidance: null;
      trackedNearBox: null;
      trackedFarBox: null;
      inliersNear: number;
      inliersFar: number;
      stepMs: number;
    };

export interface LocalParallaxTracker {
  readonly seedNearCount: number;
  readonly seedFarCount: number;
  stepFrame(currGray: Float32Array): LocalTrackerStepResult;
}

export type CreateLocalParallaxTrackerResult =
  | {
      ok: true;
      tracker: LocalParallaxTracker;
    }
  | {
      ok: false;
      reason: string;
    };

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

/**
 * Converts an RGBA pixel buffer (4 bytes per pixel) into a [0..255] Float32 grayscale buffer.
 */
export function rgbaToGrayscale(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const gray = new Float32Array(total);
  const maxIdx = Math.min(total, Math.floor(rgba.length / 4));
  for (let i = 0; i < maxIdx; i++) {
    const o = i * 4;
    gray[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }
  return gray;
}

function sampleBilinear(
  gray: Float32Array,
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

function downsampleHalf(
  gray: Float32Array,
  width: number,
  height: number
): { gray: Float32Array; width: number; height: number } {
  const halfW = Math.max(1, Math.floor(width / 2));
  const halfH = Math.max(1, Math.floor(height / 2));
  const out = new Float32Array(halfW * halfH);
  for (let y = 0; y < halfH; y++) {
    const sy0 = y * 2;
    const sy1 = Math.min(height - 1, sy0 + 1);
    const r0 = sy0 * width;
    const r1 = sy1 * width;
    const outRow = y * halfW;
    for (let x = 0; x < halfW; x++) {
      const sx0 = x * 2;
      const sx1 = Math.min(width - 1, sx0 + 1);
      out[outRow + x] =
        0.25 * (gray[r0 + sx0] + gray[r0 + sx1] + gray[r1 + sx0] + gray[r1 + sx1]);
    }
  }
  return { gray: out, width: halfW, height: halfH };
}

/**
 * Computes Normalized Cross-Correlation [-1..1] between two patches centered at (xA, yA) and (xB, yB).
 * Returns -1 if either patch is out of bounds or has near-zero variance (flat/occluded region).
 */
function computePatchNcc(
  grayA: Float32Array,
  widthA: number,
  heightA: number,
  xA: number,
  yA: number,
  grayB: Float32Array,
  widthB: number,
  heightB: number,
  xB: number,
  yB: number,
  radius: number
): number {
  if (
    xA < radius + 0.5 ||
    xA >= widthA - radius - 0.5 ||
    yA < radius + 0.5 ||
    yA >= heightA - radius - 0.5 ||
    xB < radius + 0.5 ||
    xB >= widthB - radius - 0.5 ||
    yB < radius + 0.5 ||
    yB >= heightB - radius - 0.5
  ) {
    return -1;
  }

  const side = 2 * radius + 1;
  const n = side * side;
  let sumA = 0;
  let sumB = 0;
  const valsA = new Float32Array(n);
  const valsB = new Float32Array(n);

  let k = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const va = sampleBilinear(grayA, widthA, heightA, xA + dx, yA + dy);
      const vb = sampleBilinear(grayB, widthB, heightB, xB + dx, yB + dy);
      valsA[k] = va;
      valsB[k] = vb;
      sumA += va;
      sumB += vb;
      k++;
    }
  }

  const meanA = sumA / n;
  const meanB = sumB / n;
  let varA = 0;
  let varB = 0;
  let cov = 0;

  for (let i = 0; i < n; i++) {
    const da = valsA[i] - meanA;
    const db = valsB[i] - meanB;
    varA += da * da;
    varB += db * db;
    cov += da * db;
  }

  // Reject uniform/wiped regions immediately (variance < ~2.0 gray levels squared per pixel)
  if (varA < n * 2.0 || varB < n * 2.0) {
    return -1;
  }

  return cov / Math.sqrt(varA * varB);
}

/**
 * Detects up to `maxCorners` (default 16) well-distributed Shi-Tomasi gradient corners
 * strictly inside `box` (normalized [0..1000] mapped to [0..width, 0..height]).
 */
export function detectShiTomasiFeatures(
  gray: Float32Array,
  width: number,
  height: number,
  box: NormalizedBox,
  options?: DetectShiTomasiOptions
): CornerFeature[] {
  const maxCorners = options?.maxCorners ?? 16;
  const minDistance = options?.minDistance ?? 5;
  const minEigen = options?.minEigen ?? 25;

  if (width < 12 || height < 12 || gray.length < width * height) {
    return [];
  }

  const margin = 6;
  const xStart = Math.max(margin, Math.ceil((box.xmin / 1000) * width) + 2);
  const xEnd = Math.min(width - 1 - margin, Math.floor((box.xmax / 1000) * width) - 2);
  const yStart = Math.max(margin, Math.ceil((box.ymin / 1000) * height) + 2);
  const yEnd = Math.min(height - 1 - margin, Math.floor((box.ymax / 1000) * height) - 2);

  if (xEnd <= xStart || yEnd <= yStart) {
    return [];
  }

  const roiW = xEnd - xStart + 1;
  const roiH = yEnd - yStart + 1;
  const scores = new Float32Array(roiW * roiH);

  // Precompute central gradients around ROI (+1px window border)
  const gxW = roiW + 2;
  const gxH = roiH + 2;
  const ixBuf = new Float32Array(gxW * gxH);
  const iyBuf = new Float32Array(gxW * gxH);

  for (let ly = 0; ly < gxH; ly++) {
    const py = yStart - 1 + ly;
    const row = py * width;
    const rowUp = (py - 1) * width;
    const rowDn = (py + 1) * width;
    const gRow = ly * gxW;
    for (let lx = 0; lx < gxW; lx++) {
      const px = xStart - 1 + lx;
      ixBuf[gRow + lx] = 0.5 * (gray[row + px + 1] - gray[row + px - 1]);
      iyBuf[gRow + lx] = 0.5 * (gray[rowDn + px] - gray[rowUp + px]);
    }
  }

  // 3x3 structure tensor minimum eigenvalue per pixel in ROI
  for (let ry = 0; ry < roiH; ry++) {
    for (let rx = 0; rx < roiW; rx++) {
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      for (let wy = 0; wy <= 2; wy++) {
        const gRow = (ry + wy) * gxW + rx;
        for (let wx = 0; wx <= 2; wx++) {
          const ix = ixBuf[gRow + wx];
          const iy = iyBuf[gRow + wx];
          sxx += ix * ix;
          sxy += ix * iy;
          syy += iy * iy;
        }
      }
      const trace = sxx + syy;
      const diff = sxx - syy;
      const disc = Math.sqrt(diff * diff + 4 * sxy * sxy);
      const lambdaMin = 0.5 * (trace - disc);
      scores[ry * roiW + rx] = lambdaMin;
    }
  }

  // Collect 3x3 local maxima above minEigen
  const candidates: CornerFeature[] = [];
  for (let ry = 0; ry < roiH; ry++) {
    for (let rx = 0; rx < roiW; rx++) {
      const val = scores[ry * roiW + rx];
      if (val < minEigen) continue;
      let isLocalMax = true;
      for (let ny = Math.max(0, ry - 1); ny <= Math.min(roiH - 1, ry + 1) && isLocalMax; ny++) {
        for (let nx = Math.max(0, rx - 1); nx <= Math.min(roiW - 1, rx + 1); nx++) {
          if (nx === rx && ny === ry) continue;
          if (scores[ny * roiW + nx] > val) {
            isLocalMax = false;
            break;
          }
        }
      }
      if (isLocalMax) {
        candidates.push({
          x: xStart + rx,
          y: yStart + ry,
          score: val,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Spatial bucketing + minDistance enforcement for well-distributed coverage across the box
  const selected: CornerFeature[] = [];
  const minDistSq = minDistance * minDistance;

  const gridCols = 3;
  const gridRows = 3;
  const buckets: CornerFeature[][] = Array.from(
    { length: gridCols * gridRows },
    () => []
  );

  for (const c of candidates) {
    const gx = Math.min(
      gridCols - 1,
      Math.max(0, Math.floor(((c.x - xStart) / Math.max(1, roiW)) * gridCols))
    );
    const gy = Math.min(
      gridRows - 1,
      Math.max(0, Math.floor(((c.y - yStart) / Math.max(1, roiH)) * gridRows))
    );
    buckets[gy * gridCols + gx].push(c);
  }

  const canSelect = (pt: CornerFeature): boolean => {
    for (const s of selected) {
      const dx = pt.x - s.x;
      const dy = pt.y - s.y;
      if (dx * dx + dy * dy < minDistSq) return false;
    }
    return true;
  };

  // Round-robin across spatial cells first so corners span the whole landmark box
  let addedInRound = true;
  const bucketOffsets = new Int32Array(buckets.length);
  while (selected.length < maxCorners && addedInRound) {
    addedInRound = false;
    for (let b = 0; b < buckets.length && selected.length < maxCorners; b++) {
      const bucket = buckets[b];
      while (bucketOffsets[b] < bucket.length) {
        const cand = bucket[bucketOffsets[b]++];
        if (canSelect(cand)) {
          selected.push(cand);
          addedInRound = true;
          break;
        }
      }
    }
  }

  return selected;
}

function trackSingleLevelLk(
  prevGray: Float32Array,
  currGray: Float32Array,
  width: number,
  height: number,
  px: number,
  py: number,
  initQx: number,
  initQy: number,
  radius: number,
  iterations: number
): { qx: number; qy: number; ok: boolean } {
  const border = radius + 1.5;
  if (
    px < border ||
    px >= width - border ||
    py < border ||
    py >= height - border
  ) {
    return { qx: initQx, qy: initQy, ok: false };
  }

  const side = 2 * radius + 1;
  const n = side * side;
  const patchI = new Float32Array(n);
  const patchIx = new Float32Array(n);
  const patchIy = new Float32Array(n);

  let gxx = 0;
  let gxy = 0;
  let gyy = 0;

  let k = 0;
  for (let wy = -radius; wy <= radius; wy++) {
    const sy = py + wy;
    for (let wx = -radius; wx <= radius; wx++) {
      const sx = px + wx;
      const valI = sampleBilinear(prevGray, width, height, sx, sy);
      const ix =
        0.5 *
        (sampleBilinear(prevGray, width, height, sx + 1, sy) -
          sampleBilinear(prevGray, width, height, sx - 1, sy));
      const iy =
        0.5 *
        (sampleBilinear(prevGray, width, height, sx, sy + 1) -
          sampleBilinear(prevGray, width, height, sx, sy - 1));
      patchI[k] = valI;
      patchIx[k] = ix;
      patchIy[k] = iy;
      gxx += ix * ix;
      gxy += ix * iy;
      gyy += iy * iy;
      k++;
    }
  }

  const det = gxx * gyy - gxy * gxy;
  if (det < 1e-2) {
    return { qx: initQx, qy: initQy, ok: false };
  }
  const invDet = 1 / det;

  let qx = initQx;
  let qy = initQy;

  for (let iter = 0; iter < iterations; iter++) {
    if (
      qx < border ||
      qx >= width - border ||
      qy < border ||
      qy >= height - border
    ) {
      return { qx, qy, ok: false };
    }

    let bx = 0;
    let by = 0;
    let idx = 0;
    for (let wy = -radius; wy <= radius; wy++) {
      const ty = qy + wy;
      for (let wx = -radius; wx <= radius; wx++) {
        const tx = qx + wx;
        const valJ = sampleBilinear(currGray, width, height, tx, ty);
        const diff = patchI[idx] - valJ;
        bx += diff * patchIx[idx];
        by += diff * patchIy[idx];
        idx++;
      }
    }

    const vx = invDet * (gyy * bx - gxy * by);
    const vy = invDet * (-gxy * bx + gxx * by);

    qx += vx;
    qy += vy;

    if (!Number.isFinite(qx) || !Number.isFinite(qy)) {
      return { qx: initQx, qy: initQy, ok: false };
    }

    if (vx * vx + vy * vy < 1e-4) {
      break;
    }
  }

  if (
    qx < border ||
    qx >= width - border ||
    qy < border ||
    qy >= height - border
  ) {
    return { qx, qy, ok: false };
  }

  return { qx, qy, ok: true };
}

/**
 * Coarse-to-fine (3-level pyramid: quarter-res + half-res + full-res) iterative Lucas-Kanade optical flow
 * with Normalized Cross-Correlation (`minNcc = 0.58`) patch check so occluded or mismatched
 * regions immediately drop `valid: false`.
 */
export function trackPointsKltWithNcc(
  prevGray: Float32Array,
  currGray: Float32Array,
  width: number,
  height: number,
  points: Array<{ x: number; y: number }>,
  options?: TrackKltOptions
): TrackedPointResult[] {
  const windowRadius = options?.windowRadius ?? 4;
  const iterations = options?.iterations ?? 15;
  const minNcc = options?.minNcc ?? 0.58;

  if (points.length === 0) return [];
  if (
    width < 12 ||
    height < 12 ||
    prevGray.length < width * height ||
    currGray.length < width * height
  ) {
    return points.map((p) => ({ x: p.x, y: p.y, valid: false, ncc: -1 }));
  }

  const prevHalf = downsampleHalf(prevGray, width, height);
  const currHalf = downsampleHalf(currGray, width, height);
  const useQuarter = prevHalf.width >= 32 && prevHalf.height >= 32;
  const prevQuarter = useQuarter
    ? downsampleHalf(prevHalf.gray, prevHalf.width, prevHalf.height)
    : null;
  const currQuarter = useQuarter
    ? downsampleHalf(currHalf.gray, currHalf.width, currHalf.height)
    : null;
  const coarseRadius = Math.max(2, windowRadius - 1);
  const quarterRadius = Math.max(2, windowRadius - 2);

  return points.map((pt) => {
    const pxHalf = pt.x * 0.5;
    const pyHalf = pt.y * 0.5;

    let halfInitX = pxHalf;
    let halfInitY = pyHalf;

    // Level 2: quarter-resolution coarse estimate for larger handheld motion
    if (prevQuarter && currQuarter) {
      const pxQ = pt.x * 0.25;
      const pyQ = pt.y * 0.25;
      const quarter = trackSingleLevelLk(
        prevQuarter.gray,
        currQuarter.gray,
        prevQuarter.width,
        prevQuarter.height,
        pxQ,
        pyQ,
        pxQ,
        pyQ,
        quarterRadius,
        iterations
      );
      if (quarter.ok) {
        halfInitX = quarter.qx * 2;
        halfInitY = quarter.qy * 2;
      }
    }

    // Level 1: half-resolution refinement
    const coarse = trackSingleLevelLk(
      prevHalf.gray,
      currHalf.gray,
      prevHalf.width,
      prevHalf.height,
      pxHalf,
      pyHalf,
      halfInitX,
      halfInitY,
      coarseRadius,
      iterations
    );

    const guessX = coarse.ok ? coarse.qx * 2 : pt.x;
    const guessY = coarse.ok ? coarse.qy * 2 : pt.y;

    // Level 0: full-resolution refinement
    const fine = trackSingleLevelLk(
      prevGray,
      currGray,
      width,
      height,
      pt.x,
      pt.y,
      guessX,
      guessY,
      windowRadius,
      iterations
    );

    if (!fine.ok) {
      return { x: pt.x, y: pt.y, valid: false, ncc: -1 };
    }

    const ncc = computePatchNcc(
      prevGray,
      width,
      height,
      pt.x,
      pt.y,
      currGray,
      width,
      height,
      fine.qx,
      fine.qy,
      windowRadius
    );

    if (ncc < minNcc) {
      return { x: fine.qx, y: fine.qy, valid: false, ncc };
    }

    return { x: fine.qx, y: fine.qy, valid: true, ncc };
  });
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

interface RegionTrackEstimate {
  ok: boolean;
  reason?: string;
  inliers: number;
  box: NormalizedBox;
  scaleFromSeed: number;
  centerXNorm: number;
  centerYNorm: number;
}

interface SeededPoint {
  seedX: number;
  seedY: number;
  currX: number;
  currY: number;
  alive: boolean;
}

function estimateRegionTransform(
  label: string,
  seedGray: Float32Array,
  currGray: Float32Array,
  width: number,
  height: number,
  seedBox: NormalizedBox,
  points: SeededPoint[],
  stepTracks: TrackedPointResult[],
  prevScale: number,
  prevCenterXNorm: number,
  prevCenterYNorm: number
): RegionTrackEstimate {
  const survivingIndices: number[] = [];

  for (let i = 0; i < points.length; i++) {
    const sp = points[i];
    if (!sp.alive) continue;
    const tr = stepTracks[i];
    if (!tr || !tr.valid) {
      sp.alive = false;
      continue;
    }

    // Verify patch correlation against original confirmed seed frame to prevent drift or gradual occlusion
    const seedNcc = computePatchNcc(
      seedGray,
      width,
      height,
      sp.seedX,
      sp.seedY,
      currGray,
      width,
      height,
      tr.x,
      tr.y,
      4
    );
    if (seedNcc < 0.45) {
      sp.alive = false;
      continue;
    }

    sp.currX = tr.x;
    sp.currY = tr.y;
    survivingIndices.push(i);
  }

  if (survivingIndices.length < 4) {
    return {
      ok: false,
      reason: `Tracking lost on "${label}" (fewer than 4 matched features remain; region may be occluded or out of view).`,
      inliers: survivingIndices.length,
      box: seedBox,
      scaleFromSeed: prevScale,
      centerXNorm: prevCenterXNorm,
      centerYNorm: prevCenterYNorm,
    };
  }

  // Pairwise distance ratios ||curr_i - curr_j|| / ||seed_i - seed_j|| with MAD outlier rejection
  const pairRatios: number[] = [];
  const pointRatioAccum: number[][] = survivingIndices.map(() => []);

  for (let a = 0; a < survivingIndices.length; a++) {
    const pa = points[survivingIndices[a]];
    for (let b = a + 1; b < survivingIndices.length; b++) {
      const pb = points[survivingIndices[b]];
      const seedDist = Math.hypot(pa.seedX - pb.seedX, pa.seedY - pb.seedY);
      if (seedDist < 4) continue;
      const currDist = Math.hypot(pa.currX - pb.currX, pa.currY - pb.currY);
      const ratio = currDist / seedDist;
      if (Number.isFinite(ratio) && ratio > 0.2 && ratio < 5.0) {
        pairRatios.push(ratio);
        pointRatioAccum[a].push(ratio);
        pointRatioAccum[b].push(ratio);
      }
    }
  }

  if (pairRatios.length < 3) {
    return {
      ok: false,
      reason: `Tracking lost on "${label}" (insufficient point-pair spread for scale estimation).`,
      inliers: 0,
      box: seedBox,
      scaleFromSeed: prevScale,
      centerXNorm: prevCenterXNorm,
      centerYNorm: prevCenterYNorm,
    };
  }

  const medianScale = computeMedian(pairRatios);
  const absDevs = pairRatios.map((r) => Math.abs(r - medianScale));
  const mad = computeMedian(absDevs);
  const scaleTol = Math.max(0.08, 3.0 * 1.4826 * mad);

  const inlierPairRatios = pairRatios.filter(
    (r) => Math.abs(r - medianScale) <= scaleTol
  );
  const robustScale =
    inlierPairRatios.length >= 3 ? computeMedian(inlierPairRatios) : medianScale;

  // Reject individual points whose median pairwise scale or translation residual is an outlier
  const seedCxPx = ((seedBox.xmin + seedBox.xmax) / 2000) * width;
  const seedCyPx = ((seedBox.ymin + seedBox.ymax) / 2000) * height;

  const predCentersX: number[] = [];
  const predCentersY: number[] = [];
  const candidateIdx: number[] = [];

  for (let idx = 0; idx < survivingIndices.length; idx++) {
    const pIdx = survivingIndices[idx];
    const pRatios = pointRatioAccum[idx];
    if (pRatios.length > 0) {
      const ptMedRatio = computeMedian(pRatios);
      if (Math.abs(ptMedRatio - robustScale) > Math.max(0.12, scaleTol * 1.35)) {
        points[pIdx].alive = false;
        continue;
      }
    }
    const sp = points[pIdx];
    // Given scale around seed box center: curr = centerCurr + robustScale * (seed - seedCenter)
    predCentersX.push(sp.currX - robustScale * (sp.seedX - seedCxPx));
    predCentersY.push(sp.currY - robustScale * (sp.seedY - seedCyPx));
    candidateIdx.push(pIdx);
  }

  if (candidateIdx.length < 4) {
    return {
      ok: false,
      reason: `Tracking lost on "${label}" (too many geometric outliers).`,
      inliers: candidateIdx.length,
      box: seedBox,
      scaleFromSeed: prevScale,
      centerXNorm: prevCenterXNorm,
      centerYNorm: prevCenterYNorm,
    };
  }

  const medCxPx = computeMedian(predCentersX);
  const medCyPx = computeMedian(predCentersY);
  const centerRes = predCentersX.map((cx, i) =>
    Math.hypot(cx - medCxPx, predCentersY[i] - medCyPx)
  );
  const centerMad = computeMedian(centerRes);
  const posTolPx = Math.max(4.5, 3.0 * 1.4826 * centerMad);

  const finalCentersX: number[] = [];
  const finalCentersY: number[] = [];
  let inlierCount = 0;

  for (let i = 0; i < candidateIdx.length; i++) {
    if (centerRes[i] <= posTolPx) {
      finalCentersX.push(predCentersX[i]);
      finalCentersY.push(predCentersY[i]);
      inlierCount++;
    } else {
      points[candidateIdx[i]].alive = false;
    }
  }

  if (inlierCount < 4) {
    return {
      ok: false,
      reason: `Tracking lost on "${label}" (fewer than 4 consistent inliers after outlier rejection).`,
      inliers: inlierCount,
      box: seedBox,
      scaleFromSeed: prevScale,
      centerXNorm: prevCenterXNorm,
      centerYNorm: prevCenterYNorm,
    };
  }

  const finalCxNorm = (computeMedian(finalCentersX) / width) * 1000;
  const finalCyNorm = (computeMedian(finalCentersY) / height) * 1000;

  // Gate frame-to-frame scale and center jumps
  const relScaleJump = Math.abs(robustScale - prevScale) / Math.max(0.1, prevScale);
  if (relScaleJump > 0.25) {
    return {
      ok: false,
      reason: `Abrupt scale jump on "${label}" (${Math.round(relScaleJump * 100)}% in one step). Hold steadier or re-analyze.`,
      inliers: inlierCount,
      box: seedBox,
      scaleFromSeed: robustScale,
      centerXNorm: finalCxNorm,
      centerYNorm: finalCyNorm,
    };
  }

  const centerJumpNorm = Math.hypot(
    finalCxNorm - prevCenterXNorm,
    finalCyNorm - prevCenterYNorm
  );
  if (centerJumpNorm > 160) {
    return {
      ok: false,
      reason: `Camera moved too abruptly (${Math.round(centerJumpNorm)} units). Hold steadier or re-analyze.`,
      inliers: inlierCount,
      box: seedBox,
      scaleFromSeed: robustScale,
      centerXNorm: finalCxNorm,
      centerYNorm: finalCyNorm,
    };
  }

  const seedW = seedBox.xmax - seedBox.xmin;
  const seedH = seedBox.ymax - seedBox.ymin;
  const halfW = 0.5 * seedW * robustScale;
  const halfH = 0.5 * seedH * robustScale;

  if (
    finalCxNorm < 20 ||
    finalCyNorm < 20 ||
    finalCxNorm > 980 ||
    finalCyNorm > 980
  ) {
    return {
      ok: false,
      reason: `"${label}" moved out of the camera frame.`,
      inliers: inlierCount,
      box: seedBox,
      scaleFromSeed: robustScale,
      centerXNorm: finalCxNorm,
      centerYNorm: finalCyNorm,
    };
  }

  const updatedBox: NormalizedBox = {
    ymin: Math.max(4, Math.min(990, finalCyNorm - halfH)),
    xmin: Math.max(4, Math.min(990, finalCxNorm - halfW)),
    ymax: Math.min(996, Math.max(10, finalCyNorm + halfH)),
    xmax: Math.min(996, Math.max(10, finalCxNorm + halfW)),
  };

  if (
    updatedBox.xmax - updatedBox.xmin < 16 ||
    updatedBox.ymax - updatedBox.ymin < 16
  ) {
    return {
      ok: false,
      reason: `"${label}" moved out of the camera frame.`,
      inliers: inlierCount,
      box: updatedBox,
      scaleFromSeed: robustScale,
      centerXNorm: finalCxNorm,
      centerYNorm: finalCyNorm,
    };
  }

  return {
    ok: true,
    inliers: inlierCount,
    box: updatedBox,
    scaleFromSeed: robustScale,
    centerXNorm: finalCxNorm,
    centerYNorm: finalCyNorm,
  };
}

function smoothBoxEma(
  prev: NormalizedBox,
  next: NormalizedBox,
  alpha: number
): NormalizedBox {
  return {
    ymin: prev.ymin + alpha * (next.ymin - prev.ymin),
    xmin: prev.xmin + alpha * (next.xmin - prev.xmin),
    ymax: prev.ymax + alpha * (next.ymax - prev.ymax),
    xmax: prev.xmax + alpha * (next.xmax - prev.xmax),
  };
}

/**
 * Seeds a stateful local region tracker from a confirmed reference + trial basis.
 * Tracks Near and Far regions independently via pyramidal KLT + NCC + MAD outlier gating,
 * retaining the exact confirmed reference boxes and running `evaluateQualitativeGeometry`.
 */
export function createLocalParallaxTracker(
  seed: LocalParallaxTrackerSeed
): CreateLocalParallaxTrackerResult {
  const {
    seedGray,
    referenceGray,
    width,
    height,
    referenceImage,
    nearLandmark,
    farLandmark,
  } = seed;

  if (width < 32 || height < 32 || seedGray.length < width * height) {
    return {
      ok: false,
      reason: 'Seed camera frame dimensions are invalid for local tracking.',
    };
  }

  const nearCorners = detectShiTomasiFeatures(
    seedGray,
    width,
    height,
    nearLandmark.trialBox,
    { maxCorners: 24, minDistance: 4, minEigen: 15 }
  );
  const farCorners = detectShiTomasiFeatures(
    seedGray,
    width,
    height,
    farLandmark.trialBox,
    { maxCorners: 24, minDistance: 4, minEigen: 15 }
  );

  if (nearCorners.length < 5 || farCorners.length < 5) {
    return {
      ok: false,
      reason:
        'Not enough textured corner features inside the confirmed anchors to track locally.',
    };
  }

  const seedFrameCopy = new Float32Array(seedGray);
  const refFrameCopy =
    referenceGray && referenceGray.length >= width * height
      ? new Float32Array(referenceGray)
      : null;
  let prevGray = new Float32Array(seedGray);

  const nearPoints: SeededPoint[] = nearCorners.map((c) => ({
    seedX: c.x,
    seedY: c.y,
    currX: c.x,
    currY: c.y,
    alive: true,
  }));
  const farPoints: SeededPoint[] = farCorners.map((c) => ({
    seedX: c.x,
    seedY: c.y,
    currX: c.x,
    currY: c.y,
    alive: true,
  }));

  const seedNearBox: NormalizedBox = { ...nearLandmark.trialBox };
  const seedFarBox: NormalizedBox = { ...farLandmark.trialBox };
  const exactNearRefBox: NormalizedBox = { ...nearLandmark.referenceBox };
  const exactFarRefBox: NormalizedBox = { ...farLandmark.referenceBox };
  const exactRefImage: ImageDimensions = {
    width: referenceImage.width,
    height: referenceImage.height,
  };
  const trialImageDims: ImageDimensions = { width, height };
  const manuallyConfirmed = Boolean(
    nearLandmark.manuallyConfirmed || farLandmark.manuallyConfirmed
  );

  let prevScaleNear = 1.0;
  let prevScaleFar = 1.0;
  let prevNearCxNorm = 0.5 * (seedNearBox.xmin + seedNearBox.xmax);
  let prevNearCyNorm = 0.5 * (seedNearBox.ymin + seedNearBox.ymax);
  let prevFarCxNorm = 0.5 * (seedFarBox.xmin + seedFarBox.xmax);
  let prevFarCyNorm = 0.5 * (seedFarBox.ymin + seedFarBox.ymax);

  let smoothedNearBox: NormalizedBox = { ...seedNearBox };
  let smoothedFarBox: NormalizedBox = { ...seedFarBox };
  let isFirstStep = true;
  let isLost = false;
  let lostReason = '';
  let stepCount = 0;

  // 2-tick cue hysteresis state
  let stableGuidance: QualitativeGeometryResult | null = null;
  let pendingCueId: string | null = null;
  let pendingCueCount = 0;

  const EMA_ALPHA = 0.45;

  const tracker: LocalParallaxTracker = {
    seedNearCount: nearPoints.length,
    seedFarCount: farPoints.length,

    stepFrame(currGray: Float32Array): LocalTrackerStepResult {
      const t0 = nowMs();

      if (isLost) {
        return {
          state: 'lost',
          reason: lostReason,
          guidance: null,
          trackedNearBox: null,
          trackedFarBox: null,
          inliersNear: 0,
          inliersFar: 0,
          stepMs: nowMs() - t0,
        };
      }

      if (currGray.length < width * height) {
        isLost = true;
        lostReason = 'Camera frame size changed unexpectedly. Re-analyze to resume.';
        return {
          state: 'lost',
          reason: lostReason,
          guidance: null,
          trackedNearBox: null,
          trackedFarBox: null,
          inliersNear: 0,
          inliersFar: 0,
          stepMs: nowMs() - t0,
        };
      }

      const nearStepTracks = trackPointsKltWithNcc(
        prevGray,
        currGray,
        width,
        height,
        nearPoints.map((p) => ({ x: p.currX, y: p.currY })),
        { windowRadius: 4, iterations: 15, minNcc: 0.58 }
      );

      const farStepTracks = trackPointsKltWithNcc(
        prevGray,
        currGray,
        width,
        height,
        farPoints.map((p) => ({ x: p.currX, y: p.currY })),
        { windowRadius: 4, iterations: 15, minNcc: 0.58 }
      );

      const nearEst = estimateRegionTransform(
        nearLandmark.label,
        seedFrameCopy,
        currGray,
        width,
        height,
        seedNearBox,
        nearPoints,
        nearStepTracks,
        prevScaleNear,
        prevNearCxNorm,
        prevNearCyNorm
      );

      const farEst = estimateRegionTransform(
        farLandmark.label,
        seedFrameCopy,
        currGray,
        width,
        height,
        seedFarBox,
        farPoints,
        farStepTracks,
        prevScaleFar,
        prevFarCxNorm,
        prevFarCyNorm
      );

      if (!nearEst.ok || !farEst.ok) {
        isLost = true;
        lostReason =
          (!nearEst.ok ? nearEst.reason : farEst.reason) ??
          'Tracking lost. Hold steadier or tap Re-analyze.';
        return {
          state: 'lost',
          reason: lostReason,
          guidance: null,
          trackedNearBox: null,
          trackedFarBox: null,
          inliersNear: nearEst.inliers,
          inliersFar: farEst.inliers,
          stepMs: nowMs() - t0,
        };
      }

      prevGray = new Float32Array(currGray);
      prevScaleNear = nearEst.scaleFromSeed;
      prevScaleFar = farEst.scaleFromSeed;
      prevNearCxNorm = nearEst.centerXNorm;
      prevNearCyNorm = nearEst.centerYNorm;
      prevFarCxNorm = farEst.centerXNorm;
      prevFarCyNorm = farEst.centerYNorm;

      if (isFirstStep) {
        smoothedNearBox = { ...nearEst.box };
        smoothedFarBox = { ...farEst.box };
        isFirstStep = false;
      } else {
        smoothedNearBox = smoothBoxEma(smoothedNearBox, nearEst.box, EMA_ALPHA);
        smoothedFarBox = smoothBoxEma(smoothedFarBox, farEst.box, EMA_ALPHA);
      }

      const rawGuidance = evaluateQualitativeGeometry({
        referenceImage: exactRefImage,
        trialImage: trialImageDims,
        nearLandmark: {
          label: nearLandmark.label,
          referenceBox: exactNearRefBox,
          trialBox: smoothedNearBox,
          manuallyConfirmed,
        },
        farLandmark: {
          label: farLandmark.label,
          referenceBox: exactFarRefBox,
          trialBox: smoothedFarBox,
          manuallyConfirmed,
        },
      });

      if (rawGuidance.severity === 'unclear') {
        isLost = true;
        lostReason = rawGuidance.why || 'Tracked anchor geometry became unclear. Re-analyze to continue.';
        return {
          state: 'lost',
          reason: lostReason,
          guidance: null,
          trackedNearBox: null,
          trackedFarBox: null,
          inliersNear: nearEst.inliers,
          inliersFar: farEst.inliers,
          stepMs: nowMs() - t0,
        };
      }

      stepCount += 1;
      // Direct visual verification against the reference photo:
      // Always verify before claiming HOLD_CLOSE, and periodically check anchor appearance
      // to catch KLT drift onto unrelated textures.
      if (refFrameCopy && (rawGuidance.cueId === 'HOLD_CLOSE' || stepCount % 4 === 0)) {
        const visual = verifyVisualCorrespondence({
          refGray: refFrameCopy,
          refWidth: width,
          refHeight: height,
          trialGray: currGray,
          trialWidth: width,
          trialHeight: height,
          nearRefBox: exactNearRefBox,
          nearTrialBox: smoothedNearBox,
          farRefBox: exactFarRefBox,
          farTrialBox: smoothedFarBox,
        });

        if (
          !visual.anchorsMatch ||
          (rawGuidance.cueId === 'HOLD_CLOSE' && !visual.holdCloseAllowed)
        ) {
          isLost = true;
          lostReason =
            visual.reason ||
            'Live view does not visually match the reference photo yet. Re-locking…';
          return {
            state: 'lost',
            reason: lostReason,
            guidance: null,
            trackedNearBox: null,
            trackedFarBox: null,
            inliersNear: nearEst.inliers,
            inliersFar: farEst.inliers,
            stepMs: nowMs() - t0,
          };
        }
      }

      // 2-tick cue hysteresis for stable discrete cue transitions while keeping measurements live
      if (!stableGuidance) {
        stableGuidance = rawGuidance;
        pendingCueId = null;
        pendingCueCount = 0;
      } else if (rawGuidance.cueId === stableGuidance.cueId) {
        stableGuidance = rawGuidance;
        pendingCueId = null;
        pendingCueCount = 0;
      } else if (pendingCueId === rawGuidance.cueId) {
        pendingCueCount += 1;
        if (pendingCueCount >= 2) {
          stableGuidance = rawGuidance;
          pendingCueId = null;
          pendingCueCount = 0;
        } else {
          stableGuidance = {
            ...stableGuidance,
            measurements: rawGuidance.measurements,
          };
        }
      } else {
        pendingCueId = rawGuidance.cueId;
        pendingCueCount = 1;
        stableGuidance = {
          ...stableGuidance,
          measurements: rawGuidance.measurements,
        };
      }

      return {
        state: 'tracking',
        guidance: stableGuidance,
        trackedNearBox: { ...smoothedNearBox },
        trackedFarBox: { ...smoothedFarBox },
        inliersNear: nearEst.inliers,
        inliersFar: farEst.inliers,
        stepMs: nowMs() - t0,
      };
    },
  };

  return { ok: true, tracker };
}
