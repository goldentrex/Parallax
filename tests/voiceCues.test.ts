import { describe, expect, it, vi } from 'vitest';
import {
  VoiceCueService,
  InvalidCueIdError,
  InvalidLanguageError,
} from '../src/server/voiceCueService.js';
import {
  createVoiceCuePlayer,
  type AudioPlaybackAdapter,
  type FetchedCueAudio,
} from '../src/client/lib/voicePlayer.js';
import { computeCoverCropRect } from '../src/client/lib/liveCamera.js';
import {
  APPROVED_CUE_IDS,
  SUPPORTED_GUIDANCE_LANGUAGES,
  getLocalizedGuidanceCopy,
  getPhraseForCueId,
} from '../src/shared/voiceCues.js';

function makeFakeWav(payloadBytes = 64): Buffer {
  const buf = Buffer.alloc(44 + payloadBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + payloadBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.write('data', 36, 'ascii');
  return buf;
}

describe('Prompt 4A VoiceCueService (server-side allowlist + WAV cache)', () => {
  it('maps approved cue IDs to exact phrases and caches fixed-phrase WAV output', async () => {
    const synthesize = vi.fn(async (_phrase: string) => ({
      wavBuffer: makeFakeWav(128),
      modelUsed: 'gemini-3.8-flash-lite-tts',
    }));
    const svc = new VoiceCueService(synthesize);

    const first = await svc.getCueAudio('MOVE_CLOSER');
    expect(first.phrase).toBe('Take one small step closer.');
    expect(first.cache).toBe('MISS');
    expect(first.modelUsed).toBe('gemini-3.8-flash-lite-tts');
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(synthesize).toHaveBeenCalledWith('Take one small step closer.', 'en-US');

    // Second request hits cache without calling Gemini again
    const second = await svc.getCueAudio('MOVE_CLOSER');
    expect(second.cache).toBe('HIT');
    expect(second.wavBuffer.equals(first.wavBuffer)).toBe(true);
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it('rejects arbitrary freeform text or unknown cue IDs', async () => {
    const synthesize = vi.fn(async () => ({
      wavBuffer: makeFakeWav(),
      modelUsed: 'gemini-3.8-flash-lite-tts',
    }));
    const svc = new VoiceCueService(synthesize);

    await expect(svc.getCueAudio('Say something arbitrary')).rejects.toThrow(
      InvalidCueIdError
    );
    await expect(svc.getCueAudio('')).rejects.toThrow(InvalidCueIdError);
    await expect(svc.getCueAudio(null)).rejects.toThrow(InvalidCueIdError);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('covers every approved guidance cue ID in all 4 supported languages (en-US, zh-CN, fr-FR, en-SG)', () => {
    expect(APPROVED_CUE_IDS.length).toBeGreaterThanOrEqual(12);
    expect(SUPPORTED_GUIDANCE_LANGUAGES).toEqual(['en-US', 'zh-CN', 'fr-FR', 'en-SG']);
    for (const lang of SUPPORTED_GUIDANCE_LANGUAGES) {
      for (const id of APPROVED_CUE_IDS) {
        const phrase = getPhraseForCueId(id, lang);
        expect(phrase.length).toBeGreaterThan(3);
        expect(phrase.length).toBeLessThan(90);
        const uiCopy = getLocalizedGuidanceCopy(id, lang);
        expect(uiCopy.headline.length).toBeGreaterThan(3);
      }
    }
  });

  it('caches synthesized audio separately per (language, cueId) and rejects unsupported languages', async () => {
    const synthesize = vi.fn(async (_phrase: string) => ({
      wavBuffer: makeFakeWav(128),
      modelUsed: 'gemini-3.8-flash-lite-tts',
    }));
    const svc = new VoiceCueService(synthesize);

    const zh = await svc.getCueAudio('MOVE_CLOSER', 'zh-CN');
    expect(zh.language).toBe('zh-CN');
    expect(zh.phrase).toBe('往前走一小步。');
    expect(zh.cache).toBe('MISS');

    const fr = await svc.getCueAudio('MOVE_CLOSER', 'fr-FR');
    expect(fr.language).toBe('fr-FR');
    expect(fr.phrase).toBe('Faites un petit pas en avant.');
    expect(fr.cache).toBe('MISS');

    const sg = await svc.getCueAudio('HOLD_CLOSE', 'en-SG');
    expect(sg.language).toBe('en-SG');
    expect(sg.phrase).toBe('Steady lah, hold there!');
    expect(sg.cache).toBe('MISS');

    // Second zh-CN call hits cache
    const zhHit = await svc.getCueAudio('MOVE_CLOSER', 'zh-CN');
    expect(zhHit.cache).toBe('HIT');
    expect(synthesize).toHaveBeenCalledTimes(3);

    // Unsupported language rejected
    await expect(svc.getCueAudio('MOVE_CLOSER', 'es-ES')).rejects.toThrow(
      InvalidLanguageError
    );
  });

  it('rejects empty 44-byte WAV headers and recovers cleanly after a transient synthesis failure', async () => {
    let attempt = 0;
    const synthesize = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('Transient TTS outage');
      }
      if (attempt === 2) {
        return { wavBuffer: makeFakeWav(0), modelUsed: 'gemini-3.8-flash-lite-tts' };
      }
      return { wavBuffer: makeFakeWav(128), modelUsed: 'gemini-3.8-flash-lite-tts' };
    });

    const svc = new VoiceCueService(synthesize);

    // First call fails -> must not cache and must clear inflight
    await expect(svc.getCueAudio('ZOOM_IN')).rejects.toThrow('Transient TTS outage');
    expect(svc.getCacheSize()).toBe(0);

    // Second call returns empty 44-byte WAV -> rejected and not cached
    await expect(svc.getCueAudio('ZOOM_IN')).rejects.toThrow('valid RIFF/WAVE');
    expect(svc.getCacheSize()).toBe(0);

    // Third call succeeds and caches
    const ok = await svc.getCueAudio('ZOOM_IN');
    expect(ok.cache).toBe('MISS');
    expect(svc.getCacheSize()).toBe(1);
  });
});

describe('Prompt 4A browser VoiceCuePlayer (stale cancellation, mute, Safari fallback, Replay)', () => {
  function makeMockAdapter(opts?: { rejectAutoplay?: boolean }): AudioPlaybackAdapter & {
    playedBlobs: Blob[];
    stopCount: number;
    unlocked: boolean;
  } {
    const adapter = {
      playedBlobs: [] as Blob[],
      stopCount: 0,
      unlocked: false,
      unlockFromGesture() {
        adapter.unlocked = true;
      },
      async playBlob(blob: Blob) {
        if (opts?.rejectAutoplay) {
          const err = new Error('The request is not allowed by the user agent');
          err.name = 'NotAllowedError';
          throw err;
        }
        adapter.playedBlobs.push(blob);
      },
      stop() {
        adapter.stopCount += 1;
      },
      setVolume() {},
    };
    return adapter;
  }

  it('discards stale TTS response when a retake or mute happens while synthesis is pending', async () => {
    let resolveSlowFetch!: (val: FetchedCueAudio) => void;
    const slowFetcher = vi.fn(
      () =>
        new Promise<FetchedCueAudio>((resolve) => {
          resolveSlowFetch = resolve;
        })
    );
    const adapter = makeMockAdapter();
    const player = createVoiceCuePlayer({ fetcher: slowFetcher, adapter });

    player.setEnabled(true);
    expect(adapter.unlocked).toBe(true);

    const pendingSpeak = player.speakCue('MOVE_CLOSER');
    // Photographer starts a retake while TTS is still pending!
    player.cancelForNewShot();

    // Now the stale TTS response arrives
    resolveSlowFetch({
      blob: new Blob(['fake-wav'], { type: 'audio/wav' }),
      model: 'gemini-3.8-flash-lite-tts',
      latencyMs: 420,
      phrase: 'Take one small step closer.',
    });
    await pendingSpeak;

    // Must NOT play the stale audio!
    expect(adapter.playedBlobs).toHaveLength(0);
    expect(adapter.stopCount).toBeGreaterThanOrEqual(1);
  });

  it('supports instant Replay from client cache without a second server request', async () => {
    const fetcher = vi.fn(async () => ({
      blob: new Blob(['wav-bytes'], { type: 'audio/wav' }),
      model: 'gemini-3.8-flash-lite-tts',
      latencyMs: 310,
      phrase: 'Zoom out a little.',
    }));
    const adapter = makeMockAdapter();
    const player = createVoiceCuePlayer({ fetcher, adapter });

    player.setEnabled(true);
    await player.speakCue('ZOOM_OUT');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(adapter.playedBlobs).toHaveLength(1);

    await player.replayLastCue();
    expect(fetcher).toHaveBeenCalledTimes(1); // zero extra requests!
    expect(adapter.playedBlobs).toHaveLength(2);
  });

  it('surfaces tap-to-play fallback when Safari rejects autoplay', async () => {
    const fetcher = vi.fn(async () => ({
      blob: new Blob(['wav-bytes'], { type: 'audio/wav' }),
      model: 'gemini-3.8-flash-lite-tts',
      latencyMs: 280,
      phrase: 'Hold there.',
    }));
    const adapter = makeMockAdapter({ rejectAutoplay: true });
    const player = createVoiceCuePlayer({ fetcher, adapter });

    player.setEnabled(true);
    await player.speakCue('HOLD_CLOSE');

    expect(player.getState().status).toBe('tap-to-play');
    expect(player.getState().lastPhrase).toBe('Hold there.');
  });

  it('fetches and caches cues separately when switching guidance language', async () => {
    const fetcher = vi.fn(async (cueId, _signal, language) => ({
      blob: new Blob([`${language}:${cueId}`], { type: 'audio/wav' }),
      model: 'gemini-3.8-flash-lite-tts',
      latencyMs: 120,
      phrase: getPhraseForCueId(cueId, language),
      language,
    }));
    const adapter = makeMockAdapter();
    const player = createVoiceCuePlayer({ fetcher, adapter });

    player.setEnabled(true);
    await player.speakCue('MOVE_CLOSER');
    expect(fetcher).toHaveBeenCalledWith('MOVE_CLOSER', expect.any(AbortSignal), 'en-US');

    player.setLanguage('en-SG');
    await player.replayLastCue();
    expect(fetcher).toHaveBeenCalledWith('MOVE_CLOSER', expect.any(AbortSignal), 'en-SG');
    expect(player.getState().lastPhrase).toBe('Step forward a bit lah.');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('never cuts off an active sentence during live queueCue and flows into the latest cue after finishing', async () => {
    let finishFirstPlayback!: () => void;
    let playCount = 0;
    const playedPhrases: string[] = [];

    const adapter: AudioPlaybackAdapter = {
      unlockFromGesture() {},
      async playBlob(blob: Blob) {
        playCount += 1;
        playedPhrases.push(await blob.text());
        if (playCount === 1) {
          await new Promise<void>((resolve) => {
            finishFirstPlayback = resolve;
          });
        }
      },
      stop() {},
      setVolume() {},
    };

    const fetcher = vi.fn(async (cueId, _signal, language) => ({
      blob: new Blob([cueId], { type: 'audio/wav' }),
      model: 'gemini-3.8-flash-lite-tts',
      latencyMs: 50,
      phrase: getPhraseForCueId(cueId, language),
      language,
    }));

    const player = createVoiceCuePlayer({
      fetcher,
      adapter,
      interUtterancePauseMs: 10,
    });
    player.setEnabled(true);

    // Start speaking first cue
    const firstTurn = player.queueCue('MOVE_CLOSER');
    await new Promise((r) => setTimeout(r, 5));
    expect(player.getState().status).toBe('playing');

    // Photographer moves while Gemini is mid-sentence: first to REFRAME_LEFT, then nails HOLD_CLOSE.
    // Neither should cut off MOVE_CLOSER, and only the latest cue (HOLD_CLOSE) should follow!
    await player.queueCue('REFRAME_LEFT');
    await player.queueCue('HOLD_CLOSE');
    expect(player.getState().status).toBe('playing');
    expect(playedPhrases).toEqual(['MOVE_CLOSER']);

    // Now the first sentence finishes naturally
    finishFirstPlayback();
    await firstTurn;

    // Wait past the short inter-utterance pause for the latest pending cue to flow in
    await new Promise((r) => setTimeout(r, 40));
    expect(playedPhrases).toEqual(['MOVE_CLOSER', 'HOLD_CLOSE']);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('Prompt 4 Live Camera cover-crop alignment math', () => {
  it('crops 16:9 landscape video to match a 4:3 reference identically to object-fit: cover', () => {
    const crop = computeCoverCropRect(1920, 1080, 4 / 3);
    expect(crop.sy).toBe(0);
    expect(crop.sh).toBe(1080);
    expect(crop.sw).toBeCloseTo(1440, 2);
    expect(crop.sx).toBeCloseTo(240, 2);
  });

  it('crops 3:4 portrait video to match a 1:1 square reference evenly top/bottom', () => {
    const crop = computeCoverCropRect(900, 1200, 1);
    expect(crop.sx).toBe(0);
    expect(crop.sw).toBe(900);
    expect(crop.sh).toBe(900);
    expect(crop.sy).toBe(150);
  });
});
