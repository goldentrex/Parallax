import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  normalizeUploadedImage,
  UnsupportedImageError,
} from '../src/server/imageNormalize.js';

describe('normalizeUploadedImage', () => {
  it('applies EXIF Orientation=6 once and stays idempotent on a second pass (never double-rotates)', async () => {
    // Raw pixel buffer is 200w x 300h, tagged with EXIF Orientation=6 (90 deg CW -> upright 300w x 200h)
    const rawExifRotated = await sharp({
      create: {
        width: 200,
        height: 300,
        channels: 3,
        background: { r: 30, g: 120, b: 200 },
      },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const firstPass = await normalizeUploadedImage(rawExifRotated, 1600);
    expect(firstPass.width).toBe(300);
    expect(firstPass.height).toBe(200);

    const outMeta = await sharp(firstPass.buffer).metadata();
    expect(outMeta.orientation).toBeUndefined();

    // Passing the already-normalized buffer again must NOT rotate 300x200 back to 200x300
    const secondPass = await normalizeUploadedImage(firstPass.buffer, 1600);
    expect(secondPass.width).toBe(300);
    expect(secondPass.height).toBe(200);
  });

  it('rejects non-image payloads cleanly', async () => {
    await expect(
      normalizeUploadedImage(Buffer.from('not-an-image-payload'))
    ).rejects.toBeInstanceOf(UnsupportedImageError);
  });
});
