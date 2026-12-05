import type { LandmarkCorrespondence, NormalizedBox } from './types.js';

/**
 * Gemini object detection returns 2D boxes as [ymin, xmin, ymax, xmax] scaled to [0, 1000].
 */
export type RawBox2d = [number, number, number, number] | number[];

export interface BoxValidationResult {
  valid: boolean;
  box?: NormalizedBox;
  reason?: string;
}

const MIN_BOX_SPAN = 12; // >= 1.2% of image width/height
const MAX_BOX_AREA_RATIO = 0.85; // Reject full-frame degenerate boxes
const FLOAT_OVERSHOOT_TOLERANCE = 8; // Allow tiny float rounding like -1 or 1002 and clamp
const EDGE_CLIP_MARGIN = 3; // Flag boxes flush against image border [0..3] or [997..1000]

const BANNED_ANCHOR_PATTERNS = [
  /\b(person|people|human|man|woman|boy|girl|child|pedestrian|tourist|friend|subject|face|head|hand|arm|leg|body|shirt|jacket|dress|hair|selfie)\b/i,
  /\b(reflection|mirror\s+image|glare|shadow|silhouette|cloud|wave|water\s+ripple|car\s+moving|passing\s+vehicle|bird|dog|cat)\b/i,
];

function clamp0to1000(value: number): number {
  return Math.max(0, Math.min(1000, Math.round(value * 10) / 10));
}

/**
 * Checks box array length, numeric finiteness, [0, 1000] scale (catching [0, 1] unit-float errors),
 * strict coordinate ordering (ymin < ymax, xmin < xmax), non-degenerate span, max area, and edge clipping.
 */
export function validateAndNormalizeBox2d(
  raw: unknown,
  contextLabel: string,
  options: { rejectClippedEdges?: boolean } = { rejectClippedEdges: true }
): BoxValidationResult {
  if (!Array.isArray(raw) || raw.length !== 4) {
    return {
      valid: false,
      reason: `${contextLabel}: expected [ymin, xmin, ymax, xmax] array of 4 numbers.`,
    };
  }

  const nums = raw.map((v) => (typeof v === 'number' ? v : Number.NaN));
  if (nums.some((n) => !Number.isFinite(n))) {
    return {
      valid: false,
      reason: `${contextLabel}: box contains non-finite coordinates.`,
    };
  }

  const [rawYmin, rawXmin, rawYmax, rawXmax] = nums;

  // Catch accidental [0..1] unit-normalized coordinates instead of [0..1000]
  const maxAbs = Math.max(
    Math.abs(rawYmin),
    Math.abs(rawXmin),
    Math.abs(rawYmax),
    Math.abs(rawXmax)
  );
  if (maxAbs > 0 && maxAbs <= 1.5) {
    return {
      valid: false,
      reason: `${contextLabel}: coordinates appear to be in [0, 1] scale instead of [0, 1000].`,
    };
  }

  if (
    rawYmin < -FLOAT_OVERSHOOT_TOLERANCE ||
    rawXmin < -FLOAT_OVERSHOOT_TOLERANCE ||
    rawYmax > 1000 + FLOAT_OVERSHOOT_TOLERANCE ||
    rawXmax > 1000 + FLOAT_OVERSHOOT_TOLERANCE
  ) {
    return {
      valid: false,
      reason: `${contextLabel}: coordinates [${nums.join(', ')}] out of [0, 1000] bounds.`,
    };
  }

  const ymin = clamp0to1000(rawYmin);
  const xmin = clamp0to1000(rawXmin);
  const ymax = clamp0to1000(rawYmax);
  const xmax = clamp0to1000(rawXmax);

  if (ymin >= ymax || xmin >= xmax) {
    return {
      valid: false,
      reason: `${contextLabel}: invalid box order (ymin=${ymin}, xmin=${xmin}, ymax=${ymax}, xmax=${xmax}; expected ymin < ymax and xmin < xmax).`,
    };
  }

  const height = ymax - ymin;
  const width = xmax - xmin;
  if (width < MIN_BOX_SPAN || height < MIN_BOX_SPAN) {
    return {
      valid: false,
      reason: `${contextLabel}: box is too small (${width.toFixed(1)}x${height.toFixed(1)} in 0..1000 space).`,
    };
  }

  const areaRatio = (width * height) / (1000 * 1000);
  if (areaRatio > MAX_BOX_AREA_RATIO) {
    return {
      valid: false,
      reason: `${contextLabel}: box covers ${(areaRatio * 100).toFixed(0)}% of the frame and is not a localized landmark.`,
    };
  }

  if (options.rejectClippedEdges) {
    const touchesTop = ymin <= EDGE_CLIP_MARGIN;
    const touchesLeft = xmin <= EDGE_CLIP_MARGIN;
    const touchesBottom = ymax >= 1000 - EDGE_CLIP_MARGIN;
    const touchesRight = xmax >= 1000 - EDGE_CLIP_MARGIN;
    if (touchesTop || touchesLeft || touchesBottom || touchesRight) {
      return {
        valid: false,
        reason: `${contextLabel}: landmark touches or is clipped by the frame edge ([${ymin}, ${xmin}, ${ymax}, ${xmax}]).`,
      };
    }
  }

  return {
    valid: true,
    box: { ymin, xmin, ymax, xmax },
  };
}

export function isAllowedStaticAnchorLabel(label: string): {
  allowed: boolean;
  reason?: string;
} {
  const trimmed = label.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return { allowed: false, reason: 'Landmark label is empty or invalid.' };
  }
  for (const pattern of BANNED_ANCHOR_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: `Landmark "${trimmed}" appears to reference a person, reflection, or non-rigid object.`,
      };
    }
  }
  return { allowed: true };
}

export interface RawLandmarkInput {
  label?: unknown;
  referenceBox2d?: unknown;
  trialBox2d?: unknown;
}

export function validateLandmarkPair(
  raw: RawLandmarkInput | null | undefined,
  roleName: 'Near landmark' | 'Far landmark'
): { valid: boolean; landmark?: LandmarkCorrespondence; reason?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: `${roleName} is missing.` };
  }
  if (typeof raw.label !== 'string') {
    return { valid: false, reason: `${roleName} label must be a string.` };
  }

  const labelCheck = isAllowedStaticAnchorLabel(raw.label);
  if (!labelCheck.allowed) {
    return { valid: false, reason: `${roleName}: ${labelCheck.reason}` };
  }

  const refCheck = validateAndNormalizeBox2d(
    raw.referenceBox2d,
    `${roleName} (Reference)`
  );
  if (!refCheck.valid || !refCheck.box) {
    return { valid: false, reason: refCheck.reason };
  }

  const trialCheck = validateAndNormalizeBox2d(
    raw.trialBox2d,
    `${roleName} (Trial)`
  );
  if (!trialCheck.valid || !trialCheck.box) {
    return { valid: false, reason: trialCheck.reason };
  }

  return {
    valid: true,
    landmark: {
      label: raw.label.trim(),
      referenceBox: refCheck.box,
      trialBox: trialCheck.box,
    },
  };
}
