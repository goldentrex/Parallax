import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_TALKBACK_DURATION_SEC,
  encodeFloat32ToPcm16kMono,
  type TalkbackQuestionIntent,
  type TalkbackRequest,
  type TalkbackResponse,
  type VerifiedTalkbackContext,
} from '../../shared/talkbackTypes';

export interface LiveTalkbackBarProps {
  context: VerifiedTalkbackContext | null;
  contextKey: string;
  muted: boolean;
  volume: number;
  onStopOtherAudio?: () => void;
}

type TalkbackPhase =
  | 'idle'
  | 'requesting-mic'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'tap-to-play';

const HOLD_THRESHOLD_MS = 420;
const CLIENT_FETCH_TIMEOUT_MS = 15_000;
const SILENT_UNLOCK_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToWavBlob(b64: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

function concatFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

function isMicPermissionDenied(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'NotAllowedError' ||
    err.name === 'PermissionDeniedError' ||
    err.name === 'SecurityError' ||
    /permission|denied|not allowed/i.test(err.message)
  );
}

export const LiveTalkbackBar: React.FC<LiveTalkbackBarProps> = ({
  context,
  contextKey,
  muted,
  volume,
  onStopOtherAudio,
}) => {
  const [localMuted, setLocalMuted] = useState(false);
  const [phase, setPhase] = useState<TalkbackPhase>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lastReply, setLastReply] = useState<TalkbackResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [micDenied, setMicDenied] = useState(false);

  const effectiveMuted = muted || localMuted;

  // Monotonic generation counter invalidated on every retake, context change, mute, or cancel
  const sessionGenRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);

  // Playback element & blob URL refs (unlocked from user gesture for iPhone Safari)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const pendingWavBase64Ref = useRef<string | null>(null);

  // Active microphone capture refs (strictly created on tap & torn down immediately on stop/leave)
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainNodeRef = useRef<GainNode | null>(null);
  const pcmFloatChunksRef = useRef<Float32Array[]>([]);
  const inputSampleRateRef = useRef<number>(48_000);
  const recordStartedAtRef = useRef<number>(0);
  const pointerReleasedEarlyRef = useRef<boolean>(false);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Keep latest context & volume accessible inside callbacks without re-triggering stale effects
  const latestContextRef = useRef<VerifiedTalkbackContext | null>(context);
  latestContextRef.current = context;
  const effectiveMutedRef = useRef<boolean>(effectiveMuted);
  effectiveMutedRef.current = effectiveMuted;
  const volumeRef = useRef<number>(volume);
  volumeRef.current = volume;

  const ensureAudioElement = useCallback((): HTMLAudioElement => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  const stopReplyPlayback = useCallback(() => {
    const el = audioElRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.currentTime = 0;
    }
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  }, []);

  const unlockSafariAudioFromGesture = useCallback(() => {
    const el = ensureAudioElement();
    stopReplyPlayback();
    el.src = SILENT_UNLOCK_WAV;
    el.muted = true;
    void el.play().then(
      () => {
        el.pause();
        el.currentTime = 0;
        el.muted = false;
      },
      () => {
        el.muted = false;
      }
    );
  }, [ensureAudioElement, stopReplyPlayback]);

  /**
   * Immediately stops every MediaStreamTrack and closes the WebAudio graph.
   * Ensures the iOS orange mic indicator turns off right away when released or abandoned.
   */
  const teardownMicHardware = useCallback(() => {
    if (maxRecordTimerRef.current !== null) {
      clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
    if (elapsedTimerRef.current !== null) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
    if (processorNodeRef.current) {
      processorNodeRef.current.onaudioprocess = null;
      try {
        processorNodeRef.current.disconnect();
      } catch {
        // ignore disconnect errors
      }
      processorNodeRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (muteGainNodeRef.current) {
      try {
        muteGainNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      muteGainNodeRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctxToClose = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctxToClose.close().catch(() => {});
    }
    recordStartedAtRef.current = 0;
    setElapsedSec(0);
  }, []);

  const cancelAllActivity = useCallback(
    (clearTranscript: boolean) => {
      sessionGenRef.current += 1;
      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
        fetchAbortRef.current = null;
      }
      teardownMicHardware();
      pcmFloatChunksRef.current = [];
      stopReplyPlayback();
      pendingWavBase64Ref.current = null;
      setPhase('idle');
      if (clearTranscript) {
        setLastReply(null);
        setErrorMessage(null);
      }
    },
    [stopReplyPlayback, teardownMicHardware]
  );

  // Stale retake / reference reset guard: immediately clear cue context, abort fetch, stop mic & audio
  useEffect(() => {
    cancelAllActivity(true);
  }, [contextKey, cancelAllActivity]);

  // Mute guard: immediately stop mic capture, abort in-flight talkback, and silence playback
  useEffect(() => {
    if (effectiveMuted) {
      cancelAllActivity(false);
    }
  }, [effectiveMuted, cancelAllActivity]);

  // Live volume updates
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = Math.max(0, Math.min(1, volume));
    }
  }, [volume]);

  // Stop sending mic audio immediately if user leaves tab, locks iPhone, or unmounts
  useEffect(() => {
    const handleLeave = () => {
      if (
        mediaStreamRef.current ||
        phase === 'listening' ||
        phase === 'requesting-mic'
      ) {
        cancelAllActivity(false);
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        handleLeave();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleLeave);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleLeave);
      cancelAllActivity(false);
    };
  }, [cancelAllActivity, phase]);

  const playReplyAudio = useCallback(
    async (gen: number, wavBase64: string) => {
      if (gen !== sessionGenRef.current || effectiveMutedRef.current) {
        setPhase('idle');
        return;
      }

      const el = ensureAudioElement();
      stopReplyPlayback();
      const blob = base64ToWavBlob(wavBase64);
      const url = URL.createObjectURL(blob);
      activeBlobUrlRef.current = url;

      el.src = url;
      el.volume = Math.max(0, Math.min(1, volumeRef.current));
      el.muted = false;
      el.currentTime = 0;

      el.onended = () => {
        if (gen === sessionGenRef.current) {
          setPhase('idle');
        }
      };
      el.onerror = () => {
        if (gen === sessionGenRef.current) {
          setPhase('idle');
        }
      };

      setPhase('speaking');
      try {
        await el.play();
        pendingWavBase64Ref.current = null;
      } catch (err) {
        if (gen !== sessionGenRef.current) return;
        const name = err instanceof Error ? err.name : '';
        if (
          name === 'NotAllowedError' ||
          /notallowed|gesture|autoplay/i.test(String(err))
        ) {
          pendingWavBase64Ref.current = wavBase64;
          setPhase('tap-to-play');
        } else {
          setPhase('idle');
        }
      }
    },
    [ensureAudioElement, stopReplyPlayback]
  );

  const submitTalkback = useCallback(
    async (payload: {
      audioPcm16kBase64?: string;
      quickIntent?: TalkbackQuestionIntent;
    }) => {
      const currentContext = latestContextRef.current;
      if (!currentContext) return;

      onStopOtherAudio?.();
      stopReplyPlayback();

      sessionGenRef.current += 1;
      const gen = sessionGenRef.current;

      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
      }
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      const timeoutId = setTimeout(() => {
        controller.abort();
      }, CLIENT_FETCH_TIMEOUT_MS);

      setPhase('thinking');
      setErrorMessage(null);

      const reqBody: TalkbackRequest = {
        context: currentContext,
        ...(payload.audioPcm16kBase64
          ? { audioPcm16kBase64: payload.audioPcm16kBase64 }
          : {}),
        ...(payload.quickIntent ? { quickIntent: payload.quickIntent } : {}),
      };

      try {
        const res = await fetch('/api/live/talkback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
          signal: controller.signal,
        });

        if (gen !== sessionGenRef.current) {
          return;
        }

        if (!res.ok) {
          let serverMsg = `Talkback connection unavailable (HTTP ${res.status}).`;
          try {
            const errJson = (await res.json()) as { message?: string };
            if (errJson.message) serverMsg = errJson.message;
          } catch {
            // keep default message
          }
          throw new Error(serverMsg);
        }

        const data = (await res.json()) as TalkbackResponse;
        if (gen !== sessionGenRef.current) {
          return;
        }

        setLastReply(data);
        pendingWavBase64Ref.current = data.audioWavBase64;

        if (!effectiveMutedRef.current && data.audioWavBase64) {
          await playReplyAudio(gen, data.audioWavBase64);
        } else {
          setPhase('idle');
        }
      } catch (err) {
        if (gen !== sessionGenRef.current) {
          return;
        }
        setPhase('idle');
        if (err instanceof Error && err.name === 'AbortError') {
          setErrorMessage(
            'Live session expired or timed out. Tap a question pill to retry.'
          );
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Live talkback unavailable right now. Visual guidance still works.'
        );
      } finally {
        clearTimeout(timeoutId);
        if (fetchAbortRef.current === controller) {
          fetchAbortRef.current = null;
        }
      }
    },
    [onStopOtherAudio, playReplyAudio, stopReplyPlayback]
  );

  const finishMicAndSend = useCallback(() => {
    const chunks = pcmFloatChunksRef.current;
    const sampleRate = inputSampleRateRef.current;
    pcmFloatChunksRef.current = [];
    teardownMicHardware();

    const merged = concatFloat32Chunks(chunks);
    const pcmBytes = encodeFloat32ToPcm16kMono(
      merged,
      sampleRate,
      16_000,
      MAX_TALKBACK_DURATION_SEC
    );

    // Require at least ~180ms of audio (2880 samples = 5760 bytes) so accidental micro-taps don't send empty noise
    if (pcmBytes.byteLength < 5_760) {
      setPhase('idle');
      setErrorMessage(
        'Clip was too brief. Hold the mic button while speaking, or tap “Repeat that” / “Why am I moving?”.'
      );
      return;
    }

    const audioPcm16kBase64 = uint8ToBase64(pcmBytes);
    void submitTalkback({ audioPcm16kBase64 });
  }, [submitTalkback, teardownMicHardware]);

  const startMicCapture = useCallback(async () => {
    if (!latestContextRef.current) return;
    if (effectiveMutedRef.current) {
      setLocalMuted(false);
    }

    onStopOtherAudio?.();
    unlockSafariAudioFromGesture();
    setErrorMessage(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicDenied(true);
      setPhase('idle');
      setErrorMessage(
        'Microphone capture requires HTTPS on iPhone Safari. Use the 1-tap question buttons below.'
      );
      return;
    }

    sessionGenRef.current += 1;
    const gen = sessionGenRef.current;
    pointerReleasedEarlyRef.current = false;
    setPhase('requesting-mic');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // If user muted, navigated away, or started a retake while permission sheet was open, release tracks immediately!
      if (gen !== sessionGenRef.current || effectiveMutedRef.current) {
        for (const t of stream.getTracks()) {
          t.stop();
        }
        return;
      }

      setMicDenied(false);
      mediaStreamRef.current = stream;

      const AudioCtxCtor =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtxCtor) {
        for (const t of stream.getTracks()) {
          t.stop();
        }
        mediaStreamRef.current = null;
        setPhase('idle');
        setErrorMessage(
          'WebAudio capture is unavailable in this browser. Tap a quick question below.'
        );
        return;
      }

      const audioCtx = new AudioCtxCtor();
      audioCtxRef.current = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      inputSampleRateRef.current = audioCtx.sampleRate || 48_000;
      pcmFloatChunksRef.current = [];

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;

      processor.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (gen !== sessionGenRef.current) return;
        const channelData = ev.inputBuffer.getChannelData(0);
        pcmFloatChunksRef.current.push(new Float32Array(channelData));
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      sourceNodeRef.current = source;
      processorNodeRef.current = processor;
      muteGainNodeRef.current = silentGain;

      recordStartedAtRef.current = performance.now();
      setElapsedSec(0);
      setPhase('listening');

      elapsedTimerRef.current = setInterval(() => {
        if (recordStartedAtRef.current > 0) {
          const sec = Math.min(
            MAX_TALKBACK_DURATION_SEC,
            (performance.now() - recordStartedAtRef.current) / 1000
          );
          setElapsedSec(sec);
        }
      }, 100);

      maxRecordTimerRef.current = setTimeout(() => {
        if (gen === sessionGenRef.current) {
          finishMicAndSend();
        }
      }, MAX_TALKBACK_DURATION_SEC * 1000);
    } catch (err) {
      teardownMicHardware();
      if (gen !== sessionGenRef.current) return;
      setPhase('idle');

      if (isMicPermissionDenied(err)) {
        setMicDenied(true);
        setErrorMessage(
          'Microphone permission was denied. You can still tap “Repeat that” or “Why am I moving?” below.'
        );
      } else {
        setErrorMessage(
          err instanceof Error
            ? `Could not access microphone (${err.message}). Tap a question button below.`
            : 'Could not access microphone. Tap a question button below.'
        );
      }
    }
  }, [
    finishMicAndSend,
    onStopOtherAudio,
    teardownMicHardware,
    unlockSafariAudioFromGesture,
  ]);

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (phase === 'thinking') return;

    if (phase === 'listening') {
      // Tap-to-stop when already listening
      e.preventDefault();
      finishMicAndSend();
      return;
    }

    if (phase === 'idle' || phase === 'speaking' || phase === 'tap-to-play') {
      e.preventDefault();
      void startMicCapture();
    }
  };

  const handleMicPointerUp = () => {
    if (phase === 'requesting-mic') {
      // User tapped quickly or iOS permission modal stole focus; stay in tap-to-stop listening mode once granted
      pointerReleasedEarlyRef.current = true;
      return;
    }

    if (phase === 'listening' && !pointerReleasedEarlyRef.current) {
      const heldMs =
        recordStartedAtRef.current > 0
          ? performance.now() - recordStartedAtRef.current
          : 0;
      if (heldMs >= HOLD_THRESHOLD_MS) {
        finishMicAndSend();
      } else {
        // Quick tap: stay in listening mode until user taps "Stop & Send" (or 6s cap)
        pointerReleasedEarlyRef.current = true;
      }
    }
  };

  const handleMicKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (phase === 'listening') {
        finishMicAndSend();
      } else if (
        phase === 'idle' ||
        phase === 'speaking' ||
        phase === 'tap-to-play'
      ) {
        pointerReleasedEarlyRef.current = true;
        void startMicCapture();
      }
    }
  };

  const handleQuickPill = (intent: TalkbackQuestionIntent) => {
    if (phase === 'listening' || phase === 'requesting-mic') {
      teardownMicHardware();
      pcmFloatChunksRef.current = [];
    }
    if (localMuted) {
      setLocalMuted(false);
    }
    unlockSafariAudioFromGesture();
    void submitTalkback({ quickIntent: intent });
  };

  const handleReplayReply = () => {
    const wavB64 = pendingWavBase64Ref.current ?? lastReply?.audioWavBase64;
    if (!wavB64) return;
    if (localMuted) {
      setLocalMuted(false);
    }
    onStopOtherAudio?.();
    unlockSafariAudioFromGesture();
    sessionGenRef.current += 1;
    const gen = sessionGenRef.current;
    void playReplyAudio(gen, wavB64);
  };

  if (!context) {
    return null;
  }

  const isListening = phase === 'listening' || phase === 'requesting-mic';
  const isBusy = phase === 'thinking';

  return (
    <section
      aria-label="Push-to-talk Gemini Live talkback"
      style={{
        width: '100%',
        padding: '12px 14px',
        borderRadius: 'var(--radius-lg)',
        background: 'var(--surface)',
        border: isListening
          ? '1px solid var(--danger-border)'
          : '0.5px solid var(--hairline)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        boxShadow: 'var(--shadow-xs)',
      }}
    >
      {/* Top header: title + obvious live listening badge + obvious mute control */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <span
            style={{
              fontSize: '0.84rem',
              fontWeight: 600,
              color: 'var(--text)',
              letterSpacing: '-0.01em',
            }}
          >
            Ask Parallax
          </span>
          <span
            style={{
              fontSize: '0.75rem',
              color: 'var(--text-secondary)',
            }}
          >
            Optional push-to-talk · grounded to this shot
          </span>

          {isListening && (
            <span
              role="status"
              aria-live="assertive"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '3px 10px',
                borderRadius: 'var(--radius-pill)',
                background: 'var(--danger-bg)',
                border: '0.5px solid var(--danger-border)',
                color: 'var(--danger-text)',
                fontSize: '0.73rem',
                fontWeight: 600,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '999px',
                  background: 'var(--danger)',
                  display: 'inline-block',
                }}
              />
              {phase === 'requesting-mic'
                ? 'Requesting Mic…'
                : `Listening ${elapsedSec.toFixed(1)}s / ${MAX_TALKBACK_DURATION_SEC}s`}
            </span>
          )}
        </div>

        <button
          type="button"
          className="chip-btn"
          aria-pressed={effectiveMuted}
          disabled={muted}
          title={
            muted
              ? 'Voice is muted in main Voice Cues controls'
              : effectiveMuted
                ? 'Unmute talkback replies'
                : 'Mute talkback replies and stop mic'
          }
          onClick={() => {
            const next = !localMuted;
            setLocalMuted(next);
            if (next) {
              cancelAllActivity(false);
            }
          }}
          style={
            effectiveMuted
              ? {
                  borderColor: 'var(--danger-border)',
                  background: 'var(--danger-bg)',
                  color: 'var(--danger-text)',
                }
              : undefined
          }
        >
          {muted ? 'Voice Muted' : localMuted ? 'Talkback Muted' : 'Mute'}
        </button>
      </div>

      {/* Primary Push-to-Talk & 1-Tap Grounded Question Pills */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <button
          type="button"
          className={`chip-btn ${!isListening ? 'chip-btn--primary' : ''}`}
          disabled={isBusy || muted}
          onPointerDown={handleMicPointerDown}
          onPointerUp={handleMicPointerUp}
          onKeyDown={handleMicKeyDown}
          aria-label={
            phase === 'listening'
              ? 'Stop recording and send question'
              : 'Hold or tap to ask with microphone'
          }
          style={
            isListening
              ? {
                  background: 'var(--danger)',
                  borderColor: 'var(--danger)',
                  color: '#ffffff',
                  fontWeight: 600,
                  touchAction: 'manipulation',
                }
              : {
                  touchAction: 'manipulation',
                }
          }
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {phase === 'listening' ? (
              <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
            ) : (
              <>
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </>
            )}
          </svg>
          {phase === 'requesting-mic'
            ? 'Allow Mic…'
            : phase === 'listening'
              ? `Stop & Send (${Math.max(0, MAX_TALKBACK_DURATION_SEC - elapsedSec).toFixed(0)}s)`
              : phase === 'thinking'
                ? 'Asking…'
                : micDenied
                  ? 'Retry Mic'
                  : 'Hold / Tap to Ask'}
        </button>

        {isListening && (
          <button
            type="button"
            className="chip-btn"
            onClick={() => cancelAllActivity(false)}
          >
            Cancel
          </button>
        )}

        <button
          type="button"
          className="chip-btn"
          disabled={isBusy}
          onClick={() => handleQuickPill('REPEAT')}
        >
          “Repeat that”
        </button>

        <button
          type="button"
          className="chip-btn"
          disabled={isBusy}
          onClick={() => handleQuickPill('WHY_MOVING')}
        >
          “Why am I moving?”
        </button>
      </div>

      {/* Error / Denied-Mic Notice */}
      {errorMessage && (
        <div
          role="status"
          style={{
            padding: '8px 11px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-elevated)',
            border: '0.5px solid var(--hairline-strong)',
            color: 'var(--text-secondary)',
            fontSize: '0.78rem',
            lineHeight: 1.4,
          }}
        >
          {errorMessage}
        </div>
      )}

      {/* Grounded Reply & Honest Transport Telemetry */}
      {(phase === 'thinking' || lastReply) && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface-elevated)',
            border: '0.5px solid var(--hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              {phase === 'thinking' && (
                <span className="voice-pill voice-pill--live">
                  Connecting to Gemini 3.8 Live…
                </span>
              )}

              {phase !== 'thinking' &&
                lastReply?.transport === 'gemini-live' && (
                  <span className="voice-pill voice-pill--live">
                    Gemini 3.8 Live
                  </span>
                )}

              {phase !== 'thinking' &&
                lastReply?.transport === 'tts-grounded-fallback' && (
                  <span
                    className="voice-pill voice-pill--warn"
                    title={lastReply.liveFallbackReason || 'Gemini Live unavailable'}
                  >
                    Grounded Gemini TTS (Live unavailable)
                  </span>
                )}

              {phase !== 'thinking' && lastReply && (
                <span className="voice-pill">
                  {lastReply.modelUsed} · {lastReply.latencyMs} ms
                </span>
              )}

              {phase === 'speaking' && (
                <span className="voice-pill voice-pill--live">Speaking…</span>
              )}
            </div>

            {phase !== 'thinking' && lastReply && (
              <div style={{ display: 'inline-flex', gap: '6px' }}>
                {phase === 'speaking' ? (
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() => {
                      stopReplyPlayback();
                      setPhase('idle');
                    }}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`chip-btn ${phase === 'tap-to-play' ? 'chip-btn--primary' : ''}`}
                    disabled={muted}
                    onClick={handleReplayReply}
                  >
                    {phase === 'tap-to-play' ? 'Play Reply' : 'Replay'}
                  </button>
                )}
              </div>
            )}
          </div>

          {phase !== 'thinking' && lastReply && (
            <>
              <div
                style={{
                  fontSize: '0.74rem',
                  color: 'var(--text-secondary)',
                }}
              >
                Asked: “{lastReply.userTranscript}”
              </div>
              <div
                style={{
                  fontSize: '0.86rem',
                  fontWeight: 500,
                  color: 'var(--text)',
                  lineHeight: 1.42,
                }}
              >
                {lastReply.replyText}
              </div>
              {lastReply.transport === 'tts-grounded-fallback' &&
                lastReply.liveFallbackReason && (
                  <div
                    style={{
                      fontSize: '0.71rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    Live status ({lastReply.liveModelAttempted}):{' '}
                    {lastReply.liveFallbackReason}
                  </div>
                )}
            </>
          )}
        </div>
      )}
    </section>
  );
};

export default LiveTalkbackBar;
