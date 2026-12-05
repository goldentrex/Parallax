import { describe, expect, it, vi } from 'vitest';
import type { LiveConnectParameters, LiveServerMessage } from '@google/genai';
import { loadConfig, type ServerConfig } from '../src/server/config.js';
import { isRiffWave } from '../src/server/wav.js';
import {
  DEFAULT_GEMINI_LIVE_MODEL,
  InvalidTalkbackRequestError,
  LiveTalkbackService,
  type LiveClientTarget,
  type LiveSessionLike,
} from '../src/server/liveTalkbackService.js';
import {
  MAX_TALKBACK_PCM_BASE64_CHARS,
  MAX_TALKBACK_PCM_BYTES,
  TalkbackRequestSchema,
  buildGroundedTalkbackFallbackText,
  buildLiveSystemInstruction,
  classifyTalkbackIntent,
  encodeFloat32ToPcm16kMono,
  type VerifiedTalkbackContext,
} from '../src/shared/talkbackTypes.js';

function makeSampleContext(
  overrides: Partial<VerifiedTalkbackContext> = {}
): VerifiedTalkbackContext {
  return {
    cueId: 'MOVE_CLOSER',
    headline: 'Take one small step closer.',
    followUp: 'Recheck framing or zoom after stepping closer.',
    why: 'Near "stone bollard" scaled -15% versus far "clock tower" at -2% (S_near/S_far = 0.87), indicating the camera is farther from the scene than the reference.',
    nearLabel: 'stone bollard',
    farLabel: 'clock tower',
    sNear: 0.85,
    sFar: 0.98,
    parallaxRatio: 0.867,
    calibratedHeadline: null,
    ...overrides,
  };
}

function makeTestConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    ...loadConfig({}),
    backend: 'enterprise',
    gcpProject: 'gdp-event-agj4xm',
    gcpLocation: 'global',
    gcpFallbackLocation: 'us-central1',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    ttsFallbackModel: 'gemini-3.8-flash-tts',
    ...overrides,
  };
}

function makeFakePcmBytes(sampleCount = 2400): Buffer {
  const buf = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    buf.writeInt16LE(Math.round(Math.sin(i * 0.1) * 8000), i * 2);
  }
  return buf;
}

describe('Prompt 4B Talkback Grounding & System Instruction Guardrails', () => {
  it('constrains Gemini Live strictly to Repeat / Why Moving with zero invented distance or movement', () => {
    const ctx = makeSampleContext();
    const sys = buildLiveSystemInstruction(ctx);

    expect(sys).toContain('"Repeat that"');
    expect(sys).toContain('"Why am I moving?"');
    expect(sys).toContain('ZERO MOVEMENT AUTHORITY');
    expect(sys).toContain('ZERO INVENTED DISTANCE');
    expect(sys).toContain('NONE (uncalibrated mode');
    expect(sys).toContain('Take one small step closer.');
    expect(sys).toContain('stone bollard');
    expect(sys).toContain('0.850');
    expect(sys).toContain('0.980');
    expect(sys).toContain('0.867');
  });

  it('builds deterministic fallback replies with zero uncalibrated metric/imperial distances or reversed directions', () => {
    const ctx = makeSampleContext();

    const repeatText = buildGroundedTalkbackFallbackText('REPEAT', ctx);
    expect(repeatText).toBe(
      'Take one small step closer. Recheck framing or zoom after stepping closer.'
    );
    expect(repeatText).not.toMatch(/\b(meters?|feet|foot|inches|cm|paces)\b/i);
    expect(repeatText).not.toMatch(/\b(step back|move back|aim left|aim right)\b/i);

    const whyText = buildGroundedTalkbackFallbackText('WHY_MOVING', ctx);
    expect(whyText).toContain('Take one small step closer.');
    expect(whyText).toContain('Near "stone bollard" scaled -15%');
    expect(whyText).toContain('S_near/S_far = 0.87');
    expect(whyText).not.toMatch(/\b(meters?|feet|foot|inches|cm)\b/i);
  });

  it('uses supplied calibratedHeadline only when deterministic calibration provided one', () => {
    const calibratedCtx = makeSampleContext({
      calibratedHeadline: 'Move ~0.6 m closer.',
      followUp: undefined,
    });

    const repeatCalibrated = buildGroundedTalkbackFallbackText(
      'REPEAT',
      calibratedCtx
    );
    expect(repeatCalibrated).toBe('Move ~0.6 m closer.');

    const sys = buildLiveSystemInstruction(calibratedCtx);
    expect(sys).toContain('CALIBRATED CUE: Move ~0.6 m closer.');
  });

  it('classifies user transcripts cleanly into REPEAT vs WHY_MOVING', () => {
    expect(classifyTalkbackIntent('Can you repeat that please?')).toBe('REPEAT');
    expect(classifyTalkbackIntent('Say it again')).toBe('REPEAT');
    expect(classifyTalkbackIntent('Why am I moving closer?')).toBe('WHY_MOVING');
    expect(classifyTalkbackIntent('What changed with the anchors?')).toBe(
      'WHY_MOVING'
    );
    expect(classifyTalkbackIntent('', 'WHY_MOVING')).toBe('WHY_MOVING');
  });
});

describe('Prompt 4B Zod Request Validation & 16 kHz PCM Bounds', () => {
  it('accepts valid quickIntent and valid bounded 16 kHz PCM base64 requests', () => {
    const ctx = makeSampleContext();
    const quickRes = TalkbackRequestSchema.safeParse({
      context: ctx,
      quickIntent: 'WHY_MOVING',
    });
    expect(quickRes.success).toBe(true);

    const smallPcmB64 = makeFakePcmBytes(1600).toString('base64');
    const audioRes = TalkbackRequestSchema.safeParse({
      context: ctx,
      audioPcm16kBase64: smallPcmB64,
    });
    expect(audioRes.success).toBe(true);
  });

  it('rejects oversized PCM payloads, missing inputs, invalid base64, and unapproved cue IDs', () => {
    const ctx = makeSampleContext();

    // Oversized base64 string (> MAX_TALKBACK_PCM_BASE64_CHARS)
    const oversized = 'A'.repeat(MAX_TALKBACK_PCM_BASE64_CHARS + 128);
    expect(
      TalkbackRequestSchema.safeParse({
        context: ctx,
        audioPcm16kBase64: oversized,
      }).success
    ).toBe(false);

    // Neither audioPcm16kBase64 nor quickIntent provided
    expect(TalkbackRequestSchema.safeParse({ context: ctx }).success).toBe(
      false
    );

    // Invalid base64 characters
    expect(
      TalkbackRequestSchema.safeParse({
        context: ctx,
        audioPcm16kBase64: 'not-valid-base64-$$$===',
      }).success
    ).toBe(false);

    // Unapproved cueId or empty required context fields
    expect(
      TalkbackRequestSchema.safeParse({
        context: { ...ctx, cueId: 'INVENTED_CUE' },
        quickIntent: 'REPEAT',
      }).success
    ).toBe(false);

    expect(
      TalkbackRequestSchema.safeParse({
        context: { ...ctx, headline: '   ' },
        quickIntent: 'REPEAT',
      }).success
    ).toBe(false);
  });

  it('downsamples 48 kHz Float32 browser audio to 16 kHz 16-bit mono PCM and caps at 6 seconds', () => {
    // 8 seconds at 48 kHz -> should be capped to 6 seconds at 16 kHz (96,000 samples = 192,000 bytes)
    const eightSec48k = new Float32Array(48_000 * 8);
    eightSec48k.fill(0.5);
    const pcmBytes = encodeFloat32ToPcm16kMono(eightSec48k, 48_000);

    expect(pcmBytes.byteLength).toBe(16_000 * 2 * 6);
    expect(pcmBytes.byteLength).toBeLessThanOrEqual(MAX_TALKBACK_PCM_BYTES);

    const sample0 = new DataView(pcmBytes.buffer).getInt16(0, true);
    expect(sample0).toBeGreaterThan(16_000);
    expect(sample0).toBeLessThan(16_500);
  });
});

describe('Prompt 4B LiveTalkbackService (gemini-3.8-live session + honest fallback)', () => {
  it('streams 16 kHz PCM + audioStreamEnd to gemini-3.8-live, wraps 24 kHz PCM into RIFF/WAVE, and closes session', async () => {
    const realtimeInputs: unknown[] = [];
    const closeSpy = vi.fn();
    const connectCalls: { target: LiveClientTarget; model: string }[] = [];
    const raw24kChunk1 = makeFakePcmBytes(1200);
    const raw24kChunk2 = makeFakePcmBytes(1200);

    const svc = new LiveTalkbackService({
      config: makeTestConfig(),
      clientFactory: (target) => ({
        live: {
          async connect(params: LiveConnectParameters): Promise<LiveSessionLike> {
            connectCalls.push({ target, model: params.model });
            // Simulate Vertex AI global rejecting Live Bidi WebSocket, succeeding on us-central1
            if (target.backend === 'enterprise' && target.location === 'global') {
              const err = new Error('Model gemini-3.8-live is not supported in location global');
              (err as Error & { status?: number }).status = 404;
              throw err;
            }

            params.callbacks.onopen?.();
            return {
              sendRealtimeInput(input) {
                realtimeInputs.push(input);
                if (input.audioStreamEnd) {
                  queueMicrotask(() => {
                    const msg1 = {
                      serverContent: {
                        inputTranscription: { text: 'Why am I moving?' },
                        modelTurn: {
                          parts: [
                            {
                              inlineData: {
                                data: raw24kChunk1.toString('base64'),
                                mimeType: 'audio/pcm;rate=24000',
                              },
                            },
                          ],
                        },
                      },
                    } as unknown as LiveServerMessage;

                    const msg2 = {
                      serverContent: {
                        modelTurn: {
                          parts: [
                            {
                              inlineData: {
                                data: raw24kChunk2.toString('base64'),
                                mimeType: 'audio/pcm;rate=24000',
                              },
                            },
                          ],
                        },
                        outputTranscription: {
                          text: 'Take one small step closer because the stone bollard shrank 15% while the clock tower stayed near -2%.',
                        },
                        turnComplete: true,
                      },
                    } as unknown as LiveServerMessage;

                    params.callbacks.onmessage(msg1);
                    params.callbacks.onmessage(msg2);
                  });
                }
              },
              close: closeSpy,
            };
          },
        },
      }),
    });

    const userMicPcm = makeFakePcmBytes(3200).toString('base64');
    const res = await svc.handleTalkback({
      context: makeSampleContext(),
      audioPcm16kBase64: userMicPcm,
    });

    expect(res.ok).toBe(true);
    expect(res.transport).toBe('gemini-live');
    expect(res.modelUsed).toBe(DEFAULT_GEMINI_LIVE_MODEL);
    expect(res.liveModelAttempted).toBe('gemini-3.8-live');
    expect(res.recognizedIntent).toBe('WHY_MOVING');
    expect(res.userTranscript).toBe('Why am I moving?');
    expect(res.replyText).toContain('stone bollard');

    // Verified global -> us-central1 failover
    expect(connectCalls.map((c) => (c.target.backend === 'enterprise' ? c.target.location : 'dev'))).toEqual([
      'global',
      'us-central1',
    ]);

    // Verified Hybrid VAD audioStreamEnd sent after PCM chunk
    expect(realtimeInputs).toHaveLength(2);
    expect(realtimeInputs[0]).toEqual({
      audio: { data: userMicPcm, mimeType: 'audio/pcm;rate=16000' },
    });
    expect(realtimeInputs[1]).toEqual({ audioStreamEnd: true });
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Verified 44-byte RIFF/WAVE header wrapping raw 24 kHz PCM chunks
    const wavBuf = Buffer.from(res.audioWavBase64, 'base64');
    expect(isRiffWave(wavBuf)).toBe(true);
    expect(wavBuf.byteLength).toBe(
      44 + raw24kChunk1.byteLength + raw24kChunk2.byteLength
    );
    expect(wavBuf.readUInt32LE(24)).toBe(24_000); // 24 kHz sample rate in WAV header
  });

  it('falls back honestly to grounded Gemini TTS when gemini-3.8-live returns 404/unavailable', async () => {
    const fallbackSynthesizer = vi.fn(async (_phrase: string) => ({
      wavBuffer: Buffer.concat([
        Buffer.from('RIFF\x64\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\xc0\x5d\x00\x00\x80\xbb\x00\x00\x02\x00\x10\x00data\x40\x00\x00\x00', 'binary'),
        Buffer.alloc(64, 1),
      ]),
      modelUsed: 'gemini-3.8-flash-lite-tts',
    }));

    const svc = new LiveTalkbackService({
      config: makeTestConfig(),
      synthesizePhraseFallback: fallbackSynthesizer,
      clientFactory: () => ({
        live: {
          async connect(): Promise<LiveSessionLike> {
            const err = new Error('Publisher Model gemini-3.8-live not found');
            (err as Error & { status?: number }).status = 404;
            throw err;
          },
        },
      }),
    });

    const ctx = makeSampleContext();
    const res = await svc.handleTalkback({
      context: ctx,
      quickIntent: 'WHY_MOVING',
    });

    expect(res.ok).toBe(true);
    expect(res.transport).toBe('tts-grounded-fallback');
    expect(res.modelUsed).toBe('gemini-3.8-flash-lite-tts');
    expect(res.liveModelAttempted).toBe('gemini-3.8-live');
    expect(res.liveFallbackReason).toContain('404');
    expect(res.recognizedIntent).toBe('WHY_MOVING');
    expect(res.replyText).toBe(buildGroundedTalkbackFallbackText('WHY_MOVING', ctx));
    expect(fallbackSynthesizer).toHaveBeenCalledTimes(1);
    expect(fallbackSynthesizer).toHaveBeenCalledWith(res.replyText);

    const wavBuf = Buffer.from(res.audioWavBase64, 'base64');
    expect(isRiffWave(wavBuf)).toBe(true);
  });

  it('rejects malformed requests with InvalidTalkbackRequestError instead of masking via fallback', async () => {
    const fallbackSynthesizer = vi.fn();
    const svc = new LiveTalkbackService({
      config: makeTestConfig(),
      synthesizePhraseFallback: fallbackSynthesizer,
    });

    await expect(svc.handleTalkback({ context: makeSampleContext() })).rejects.toThrow(
      InvalidTalkbackRequestError
    );
    expect(fallbackSynthesizer).not.toHaveBeenCalled();
  });

  it('runLiveSmokeCheck reports unavailable honestly without invoking TTS fallback when Live fails', async () => {
    const fallbackSynthesizer = vi.fn();
    const unavailableSvc = new LiveTalkbackService({
      config: makeTestConfig(),
      synthesizePhraseFallback: fallbackSynthesizer,
      clientFactory: () => ({
        live: {
          async connect(): Promise<LiveSessionLike> {
            throw new Error('404 Gemini Live model not enabled on project');
          },
        },
      }),
    });

    const failedSmoke = await unavailableSvc.runLiveSmokeCheck();
    expect(failedSmoke.ok).toBe(false);
    expect(failedSmoke.transport).toBe('unavailable');
    expect(failedSmoke.modelRequested).toBe('gemini-3.8-live');
    expect(failedSmoke.modelUsed).toBeNull();
    expect(failedSmoke.riffValid).toBe(false);
    expect(failedSmoke.error).toContain('404');
    expect(fallbackSynthesizer).not.toHaveBeenCalled();

    // And when Live succeeds, reports ok: true, transport: 'gemini-live'
    const healthySvc = new LiveTalkbackService({
      config: makeTestConfig({ backend: 'developer', apiKey: 'test-key' }),
      clientFactory: () => ({
        live: {
          async connect(params: LiveConnectParameters): Promise<LiveSessionLike> {
            return {
              sendRealtimeInput() {
                queueMicrotask(() => {
                  params.callbacks.onmessage({
                    serverContent: {
                      modelTurn: {
                        parts: [
                          {
                            inlineData: {
                              data: makeFakePcmBytes(800).toString('base64'),
                              mimeType: 'audio/L16;rate=24000',
                            },
                          },
                        ],
                      },
                      outputTranscription: {
                        text: 'Take one small step closer.',
                      },
                      turnComplete: true,
                    },
                  } as unknown as LiveServerMessage);
                });
              },
              close() {},
            };
          },
        },
      }),
    });

    const okSmoke = await healthySvc.runLiveSmokeCheck();
    expect(okSmoke.ok).toBe(true);
    expect(okSmoke.transport).toBe('gemini-live');
    expect(okSmoke.modelUsed).toBe('gemini-3.8-live');
    expect(okSmoke.riffValid).toBe(true);
    expect(okSmoke.byteLength).toBeGreaterThan(100);
    expect(okSmoke.replyText).toBe('Take one small step closer.');
  });
});
