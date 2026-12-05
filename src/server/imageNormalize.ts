import sharp from 'sharp';

export interface NormalizedImage {
  buffer: Buffer;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
}

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

export class UnsupportedImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedImageError';
  }
}

/**
 * Normalizes uploaded still images in-memory:
 * 1. Verifies real image format (JPEG, PNG, WebP) and pixel count bounds.
 * 2. Applies EXIF orientation once (.rotate()) and omits EXIF metadata from output
 *    so the image can never be double-rotated downstream and strips GPS/device EXIF.
 * 3. Caps long edge to maxDimension while preserving exact aspect ratio.
 */
export async function normalizeUploadedImage(
  rawBuffer: Buffer,
  maxDimension = 1600
): Promise<NormalizedImage> {
  if (!rawBuffer || rawBuffer.byteLength === 0) {
    throw new UnsupportedImageError('Uploaded image file is empty.');
  }

  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: 64_000_000,
    }).metadata();
  } catch {
    throw new UnsupportedImageError(
      'Unable to decode image. Please upload a valid JPEG, PNG, or WebP photo.'
    );
  }

  if (!metadata.format || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
    throw new UnsupportedImageError(
      `Unsupported image format "${metadata.format ?? 'unknown'}". Please use JPEG, PNG, or WebP.`
    );
  }

  let data: Buffer;
  let info: sharp.OutputInfo;
  try {
    const output = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: 64_000_000,
    })
      .rotate() // Auto-orients according to EXIF tag and resets orientation to 1
      .resize({
        width: maxDimension,
        height: maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    data = output.data;
    info = output.info;
  } catch {
    throw new UnsupportedImageError(
      'Unable to decode image. The file may be truncated or corrupted.'
    );
  }

  return {
    buffer: data,
    mimeType: 'image/jpeg',
    width: info.width,
    height: info.height,
  };
}
