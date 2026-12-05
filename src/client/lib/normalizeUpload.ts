export interface PreparedPhoto {
  originalFile: File;
  normalizedBlob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  name: string;
}

const MAX_CLIENT_DIMENSION = 1600;
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

/**
 * Decodes a user-selected image respecting EXIF orientation ('from-image'),
 * draws upright pixels onto an offscreen canvas (stripping EXIF orientation so
 * coordinates match 1:1 and can never be applied twice), and exports a bounded JPEG blob.
 */
export async function preparePhotoForComparison(
  file: File
): Promise<PreparedPhoto> {
  if (file.size === 0) {
    throw new Error('Selected file is empty.');
  }

  if (file.type && !ALLOWED_TYPES.has(file.type.toLowerCase())) {
    throw new Error(
      `Unsupported image type "${file.type}". Please choose a JPEG, PNG, or WebP photo.`
    );
  }

  let sourceWidth: number;
  let sourceHeight: number;
  let drawSource: CanvasImageSource;
  let cleanupBitmap: (() => void) | undefined;

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });
    sourceWidth = bitmap.width;
    sourceHeight = bitmap.height;
    drawSource = bitmap;
    cleanupBitmap = () => bitmap.close();
  } else {
    const tempUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode selected photo.'));
        el.src = tempUrl;
      });
      sourceWidth = img.naturalWidth;
      sourceHeight = img.naturalHeight;
      drawSource = img;
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  }

  try {
    const scale = Math.min(
      1,
      MAX_CLIENT_DIMENSION / Math.max(sourceWidth, sourceHeight)
    );
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image normalization.');
    }
    ctx.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

    const normalizedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to encode normalized photo.'));
        },
        'image/jpeg',
        0.9
      );
    });

    const previewUrl = URL.createObjectURL(normalizedBlob);

    return {
      originalFile: file,
      normalizedBlob,
      previewUrl,
      width: targetWidth,
      height: targetHeight,
      name: file.name || 'photo.jpg',
    };
  } finally {
    cleanupBitmap?.();
  }
}
