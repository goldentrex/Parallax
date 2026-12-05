import type { GuidanceCueId } from '../shared/geometry.js';
import {
  DEFAULT_GUIDANCE_LANGUAGE,
  getPhraseForCueId,
  isApprovedGuidanceCueId,
  isSupportedGuidanceLanguage,
  type GuidanceLanguage,
} from '../shared/voiceCues.js';

export interface SynthesizePhraseResult {
  wavBuffer: Buffer;
  modelUsed: string;
}

export type PhraseSynthesizer = (
  phrase: string,
  language?: GuidanceLanguage
) => Promise<SynthesizePhraseResult>;

export interface CachedVoiceCueResult {
  cueId: GuidanceCueId;
  language: GuidanceLanguage;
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

export class InvalidLanguageError extends Error {
  constructor(language: unknown) {
    super(`Unsupported guidance language: ${String(language)}`);
    this.name = 'InvalidLanguageError';
  }
}

export class VoiceCueService {
  private readonly cache = new Map<string, { wavBuffer: Buffer; modelUsed: string }>();
  private readonly inflight = new Map<string, Promise<{ wavBuffer: Buffer; modelUsed: string }>>();

  constructor(private readonly synthesizePhrase: PhraseSynthesizer) {}

  async getCueAudio(
    rawCueId: unknown,
    rawLanguage?: unknown
  ): Promise<CachedVoiceCueResult> {
    if (!isApprovedGuidanceCueId(rawCueId)) {
      throw new InvalidCueIdError(rawCueId);
    }

    let language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE;
    if (rawLanguage !== undefined && rawLanguage !== null && rawLanguage !== '') {
      if (!isSupportedGuidanceLanguage(rawLanguage)) {
        throw new InvalidLanguageError(rawLanguage);
      }
      language = rawLanguage;
    }

    const cueId: GuidanceCueId = rawCueId;
    const cacheKey = `${language}:${cueId}`;
    const phrase = getPhraseForCueId(cueId, language);
    const start = performance.now();

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return {
        cueId,
        language,
        phrase,
        wavBuffer: cached.wavBuffer,
        modelUsed: cached.modelUsed,
        cache: 'HIT',
        latencyMs: Math.round(performance.now() - start),
      };
    }

    let pending = this.inflight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const synthesized = await this.synthesizePhrase(phrase, language);
          if (!isValidRiffWave(synthesized.wavBuffer)) {
            throw new Error('Synthesized TTS output was not a valid RIFF/WAVE buffer.');
          }
          if (synthesized.wavBuffer.byteLength > MAX_AUDIO_BYTES) {
            throw new Error(
              `Synthesized TTS audio exceeded max bound (${synthesized.wavBuffer.byteLength} bytes).`
            );
          }
          this.cache.set(cacheKey, synthesized);
          return synthesized;
        } finally {
          this.inflight.delete(cacheKey);
        }
      })();

      this.inflight.set(cacheKey, pending);
    }

    const resolved = await pending;
    return {
      cueId,
      language,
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
