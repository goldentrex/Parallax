import type { GuidanceCueId } from '../shared/geometry.js';
import {
  getPhraseForCueId,
  isApprovedGuidanceCueId,
} from '../shared/voiceCues.js';

export interface SynthesizePhraseResult {
  wavBuffer: Buffer;
  modelUsed: string;
}

export type PhraseSynthesizer = (phrase: string) => Promise<SynthesizePhraseResult>;

export interface CachedVoiceCueResult {
  cueId: GuidanceCueId;
  phrase: string;
  wavBuffer: Buffer;
  modelUsed: string;
  cache: 'HIT' | 'MISS';
  latencyMs: number;
}

const MAX_AUDIO_BYTES = 512 * 1024; // 512 KB cap for a short single-speaker cue

function isValidRiffWave(buf: Buffer): boolean {
  return (
    buf.byteLength > 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

export class InvalidCueIdError extends Error {
  constructor(cueId: unknown) {
    super(`Unsupported guidance cue ID: ${String(cueId)}`);
    this.name = 'InvalidCueIdError';
  }
}

export class VoiceCueService {
  private readonly cache = new Map<GuidanceCueId, { wavBuffer: Buffer; modelUsed: string }>();
  private readonly inflight = new Map<GuidanceCueId, Promise<{ wavBuffer: Buffer; modelUsed: string }>>();

  constructor(private readonly synthesizePhrase: PhraseSynthesizer) {}

  async getCueAudio(rawCueId: unknown): Promise<CachedVoiceCueResult> {
    if (!isApprovedGuidanceCueId(rawCueId)) {
      throw new InvalidCueIdError(rawCueId);
    }

    const cueId: GuidanceCueId = rawCueId;
    const phrase = getPhraseForCueId(cueId);
    const start = performance.now();

    const cached = this.cache.get(cueId);
    if (cached) {
      return {
        cueId,
        phrase,
        wavBuffer: cached.wavBuffer,
        modelUsed: cached.modelUsed,
        cache: 'HIT',
        latencyMs: Math.round(performance.now() - start),
      };
    }

    let pending = this.inflight.get(cueId);
    if (!pending) {
      pending = (async () => {
        try {
          const synthesized = await this.synthesizePhrase(phrase);
          if (!isValidRiffWave(synthesized.wavBuffer)) {
            throw new Error('Synthesized TTS output was not a valid RIFF/WAVE buffer.');
          }
          if (synthesized.wavBuffer.byteLength > MAX_AUDIO_BYTES) {
            throw new Error(
              `Synthesized TTS audio exceeded max bound (${synthesized.wavBuffer.byteLength} bytes).`
            );
          }
          this.cache.set(cueId, synthesized);
          return synthesized;
        } finally {
          this.inflight.delete(cueId);
        }
      })();

      this.inflight.set(cueId, pending);
    }

    const resolved = await pending;
    return {
      cueId,
      phrase,
      wavBuffer: resolved.wavBuffer,
      modelUsed: resolved.modelUsed,
      cache: 'MISS',
      latencyMs: Math.round(performance.now() - start),
    };
  }

  getCacheSize(): number {
    return this.cache.size;
  }

  clearCache(): void {
    this.cache.clear();
  }
}
