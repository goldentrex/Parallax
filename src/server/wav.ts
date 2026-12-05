/**
 * Checks whether a buffer begins with a valid RIFF....WAVE header.
 */
export function isRiffWave(buf: Buffer): boolean {
  if (buf.byteLength < 44) {
    return false;
  }
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

/**
 * Wraps raw 16-bit signed little-endian mono PCM (e.g. audio/L16;rate=24000) in a 44-byte RIFF/WAVE container.
 * If the buffer is already a RIFF WAVE container, returns it unchanged.
 */
export function ensureWavBuffer(
  audioBytes: Buffer,
  mimeType?: string | null,
  defaultSampleRate = 24000
): Buffer {
  if (isRiffWave(audioBytes)) {
    return audioBytes;
  }

  let sampleRate = defaultSampleRate;
  if (mimeType) {
    const rateMatch = /rate=(\d+)/i.exec(mimeType);
    if (rateMatch) {
      const parsed = Number(rateMatch[1]);
      if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
        sampleRate = parsed;
      }
    }
  }

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = audioBytes.byteLength;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, audioBytes]);
}
