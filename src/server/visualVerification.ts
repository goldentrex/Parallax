import sharp from 'sharp';
import type { NormalizedImage } from './imageNormalize.js';
import type { LandmarkCorrespondence } from '../shared/types.js';
import {
  verifyVisualCorrespondence,
  type VisualMatchVerificationResult,
} from '../shared/visualVerification.js';

const VERIFY_MAX_DIM = 256;

async function decodeToGrayscale(
  img: NormalizedImage
): Promise<{ gray: Uint8Array; width: number; height: number }> {
  const { data, info } = await sharp(img.buffer)
    .resize({
      width: VERIFY_MAX_DIM,
      height: VERIFY_MAX_DIM,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    gray: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    width: info.width,
    height: info.height,
  };
}

/**
 * Verifies that Gemini's returned landmark boxes visually correspond between the
 * reference and trial photos, and checks whether global background alignment supports HOLD_CLOSE.
 */
export async function verifyCompareVisualMatch(
  reference: NormalizedImage,
  trial: NormalizedImage,
  nearLandmark: LandmarkCorrespondence,
  farLandmark: LandmarkCorrespondence
): Promise<VisualMatchVerificationResult> {
  const [refG, trialG] = await Promise.all([
    decodeToGrayscale(reference),
    decodeToGrayscale(trial),
  ]);

  return verifyVisualCorrespondence({
    refGray: refG.gray,
    refWidth: refG.width,
    refHeight: refG.height,
    trialGray: trialG.gray,
    trialWidth: trialG.width,
    trialHeight: trialG.height,
    nearRefBox: nearLandmark.referenceBox,
    nearTrialBox: nearLandmark.trialBox,
    farRefBox: farLandmark.referenceBox,
    farTrialBox: farLandmark.trialBox,
  });
}
