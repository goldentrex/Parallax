import type { GuidanceCueId } from '../../shared/geometry.js';
import { getPhraseForCueId } from '../../shared/voiceCues.js';

export interface VoicePlayerState {
  enabled: boolean;
  muted: boolean;
  volume: number; // 0..1
  status: 'idle' | 'loading' | 'playing' | 'tap-to-play' | 'error';
  lastCueId: GuidanceCueId | null;
  lastPhrase: string | null;
  lastModel: string | null;
  lastLatencyMs: number | null;
  errorMessage: string | null;
}

export interface FetchedCueAudio {
  blob: Blob;
  model: string;
  latencyMs: number;
  phrase: string;
}

export type CueAudioFetcher = (
  cueId: GuidanceCueId,
  signal: AbortSignal
) => Promise<FetchedCueAudio>;

export interface AudioPlaybackAdapter {
  unlockFromGesture(): void;
  playBlob(blob: Blob, volume: number): Promise<void>;
  stop(): void;
  setVolume(volume: number): void;
}

/**
 * Default browser playback adapter built for iPhone Safari:
 * - Reuses a single unlocked HTMLAudioElement when possible.
 * - Falls back cleanly if Safari rejects autoplay (caller surfaces Tap to play).
 */
export function createBrowserAudioAdapter(): AudioPlaybackAdapter {
  let audioEl: HTMLAudioElement | null = null;
  let activeUrl: string | null = null;
  let playGen = 0;

  function ensureElement(): HTMLAudioElement {
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = 'auto';
      // playsInline is important on iOS Safari
      (audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    }
    return audioEl;
  }

  function revokeActiveUrl(): void {
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
  }

  return {
    unlockFromGesture() {
      // Prime the Audio element synchronously inside the user's tap gesture
      // with a minimal 44-byte silent WAV data URL so Safari permits later async playback.
      const el = ensureElement();
      const gen = ++playGen;
      const silentWav =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      el.src = silentWav;
      el.muted = true;
      void el.play().then(
        () => {
          if (gen !== playGen) return;
          el.pause();
          el.currentTime = 0;
          el.muted = false;
        },
        () => {
          if (gen !== playGen) return;
          el.muted = false;
        }
      );
    },

    async playBlob(blob: Blob, volume: number): Promise<void> {
      const el = ensureElement();
      playGen += 1;
      el.pause();
      revokeActiveUrl();
      activeUrl = URL.createObjectURL(blob);
      el.src = activeUrl;
      el.volume = Math.max(0, Math.min(1, volume));
      el.muted = false;
      el.currentTime = 0;
      await el.play();
    },

    stop() {
      playGen += 1;
      if (audioEl) {
        audioEl.pause();
        audioEl.currentTime = 0;
      }
    },

    setVolume(volume: number) {
      if (audioEl) {
        audioEl.volume = Math.max(0, Math.min(1, volume));
      }
    },
  };
}

export async function defaultFetchCueAudio(
  cueId: GuidanceCueId,
  signal: AbortSignal
): Promise<FetchedCueAudio> {
  const start = performance.now();
  const res = await fetch('/api/voice/cue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cueId }),
    signal,
  });

  if (!res.ok) {
    let msg = `Voice service unavailable (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) msg = body.message;
    } catch {
      // keep fallback message
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const model = res.headers.get('X-Parallax-TTS-Model') ?? 'gemini-tts';
  const serverLatency = Number(res.headers.get('X-Parallax-TTS-Latency-Ms'));
  const latencyMs = Number.isFinite(serverLatency)
    ? serverLatency
    : Math.round(performance.now() - start);
  const phrase = res.headers.get('X-Parallax-Cue-Phrase') ?? getPhraseForCueId(cueId);

  return { blob, model, latencyMs, phrase };
}

/**
 * Headless opt-in Voice Cue Player for Prompt 4A.
 * Guarantees:
 * 1. Opt-in only; tap that enables voice unlocks Safari playback.
 * 2. Monotonic request token cancels stale synthesis on retake, scene reset, or mute.
 * 3. Client-side blob cache allows instant Replay without a new image or server call.
 * 4. Exposes explicit tap-to-play fallback if Safari blocks playback.
 */
export function createVoiceCuePlayer(options?: {
  fetcher?: CueAudioFetcher;
  adapter?: AudioPlaybackAdapter;
  onStateChange?: (state: VoicePlayerState) => void;
}) {
  const fetcher = options?.fetcher ?? defaultFetchCueAudio;
  const adapter = options?.adapter ?? createBrowserAudioAdapter();
  const clientCache = new Map<GuidanceCueId, FetchedCueAudio>();

  let requestSeq = 0;
  let activeAbort: AbortController | null = null;
  let pendingBlobForTap: Blob | null = null;

  let state: VoicePlayerState = {
    enabled: false,
    muted: false,
    volume: 1.0,
    status: 'idle',
    lastCueId: null,
    lastPhrase: null,
    lastModel: null,
    lastLatencyMs: null,
    errorMessage: null,
  };

  function emit(patch: Partial<VoicePlayerState>) {
    state = { ...state, ...patch };
    options?.onStateChange?.(state);
  }

  function abortPendingAndStop() {
    requestSeq += 1;
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    adapter.stop();
    pendingBlobForTap = null;
  }

  async function playCachedOrBlob(seq: number, cueId: GuidanceCueId, audio: FetchedCueAudio) {
    if (seq !== requestSeq || !state.enabled || state.muted) {
      return;
    }

    try {
      emit({
        status: 'playing',
        lastCueId: cueId,
        lastPhrase: audio.phrase,
        lastModel: audio.model,
        lastLatencyMs: audio.latencyMs,
        errorMessage: null,
      });
      await adapter.playBlob(audio.blob, state.volume);
      if (seq === requestSeq) {
        pendingBlobForTap = null;
        emit({ status: 'idle' });
      }
    } catch (err) {
      if (seq !== requestSeq) return;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || /notallowed|gesture|autoplay/i.test(String(err))) {
        pendingBlobForTap = audio.blob;
        emit({
          status: 'tap-to-play',
          errorMessage: 'Tap Replay to allow voice audio on this device.',
        });
      } else {
        emit({
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Audio playback failed.',
        });
      }
    }
  }

  return {
    getState(): VoicePlayerState {
      return { ...state };
    },

    /** Must be called directly from the user's tap handler when enabling Voice cues. */
    setEnabled(enabled: boolean) {
      if (enabled) {
        adapter.unlockFromGesture();
        emit({ enabled: true, errorMessage: null });
      } else {
        abortPendingAndStop();
        emit({ enabled: false, status: 'idle', errorMessage: null });
      }
    },

    setMuted(muted: boolean) {
      if (muted) {
        abortPendingAndStop();
        emit({ muted: true, status: 'idle' });
      } else {
        emit({ muted: false });
      }
    },

    setVolume(volume: number) {
      const clamped = Math.max(0, Math.min(1, volume));
      adapter.setVolume(clamped);
      emit({ volume: clamped });
    },

    /**
     * Call whenever a retake starts, the reference is reset, or comparison is cleared.
     * Guarantees no stale audio from a previous shot can ever play.
     */
    cancelForNewShot(clearLastCue = false) {
      abortPendingAndStop();
      emit({
        status: 'idle',
        errorMessage: null,
        ...(clearLastCue
          ? { lastCueId: null, lastPhrase: null, lastModel: null, lastLatencyMs: null }
          : {}),
      });
    },

    async speakCue(cueId: GuidanceCueId): Promise<void> {
      const phrase = getPhraseForCueId(cueId);

      // Always record latest cue metadata even if voice is currently off/muted so Replay works once enabled
      if (!state.enabled || state.muted) {
        abortPendingAndStop();
        emit({
          lastCueId: cueId,
          lastPhrase: phrase,
          status: 'idle',
        });
        return;
      }

      abortPendingAndStop();
      const seq = requestSeq;

      const cached = clientCache.get(cueId);
      if (cached) {
        await playCachedOrBlob(seq, cueId, cached);
        return;
      }

      const controller = new AbortController();
      activeAbort = controller;
      emit({
        status: 'loading',
        lastCueId: cueId,
        lastPhrase: phrase,
        errorMessage: null,
      });

      try {
        const fetched = await fetcher(cueId, controller.signal);
        clientCache.set(cueId, fetched);

        // Stale-response guard: if retake, reset, mute, or newer cue happened during fetch, discard!
        if (seq !== requestSeq || !state.enabled || state.muted) {
          return;
        }
        await playCachedOrBlob(seq, cueId, fetched);
      } catch (err) {
        if (seq !== requestSeq) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        emit({
          status: 'error',
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Gemini voice is unavailable right now. Text guidance still works.',
        });
      } finally {
        if (activeAbort === controller) {
          activeAbort = null;
        }
      }
    },

    /**
     * Replays the latest cue from client cache (or fetches once if not cached yet),
     * without triggering a new image analysis request. Safe as Safari tap-to-play handler.
     */
    async replayLastCue(): Promise<void> {
      if (!state.lastCueId) return;
      if (!state.enabled) {
        adapter.unlockFromGesture();
        emit({ enabled: true, muted: false });
      } else if (state.muted) {
        emit({ muted: false });
      }

      const cueId = state.lastCueId;
      if (pendingBlobForTap && clientCache.has(cueId)) {
        abortPendingAndStop();
        const seq = requestSeq;
        await playCachedOrBlob(seq, cueId, clientCache.get(cueId)!);
        return;
      }

      await this.speakCue(cueId);
    },
  };
}
