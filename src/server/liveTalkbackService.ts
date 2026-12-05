import {
  GoogleGenAI,
  Modality,
  type LiveConnectParameters,
  type LiveSendRealtimeInputParameters,
  type LiveServerMessage,
} from '@google/genai';
import type { ServerConfig } from './config.js';
import type { PhraseSynthesizer } from './voiceCueService.js';
import { ensureWavBuffer, isRiffWave } from './wav.js';
import {
  MAX_TALKBACK_PCM_BYTES,
  TalkbackRequestSchema,
  buildGroundedTalkbackFallbackText,
  buildLiveSystemInstruction,
  classifyTalkbackIntent,
  type LiveSmokeResponse,
  type TalkbackQuestionIntent,
  type TalkbackRequest,
  type TalkbackResponse,
  type VerifiedTalkbackContext,
} from '../shared/talkbackTypes.js';

export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_LIVE_TURN_TIMEOUT_MS = 12_000;

export const SMOKE_TALKBACK_CONTEXT: VerifiedTalkbackContext = {
  cueId: 'MOVE_CLOSER',
  headline: 'Take one small step closer.',
  why: 'Near "stone bollard" scaled -14% versus far "archway" at -2% (S_near/S_far = 0.88), indicating the camera is farther from the scene than the reference.',
  nearLabel: 'stone bollard',
  farLabel: 'archway',
  sNear: 0.86,
  sFar: 0.98,
  parallaxRatio: 0.878,
  calibratedHeadline: null,
};

export class InvalidTalkbackRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTalkbackRequestError';
  }
}

export class LiveTalkbackUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveTalkbackUnavailableError';
  }
}

export type LiveClientTarget =
  | { backend: 'developer'; apiKey: string; apiVersion: string }
  | { backend: 'enterprise'; project: string; location: string };

export interface LiveSessionLike {
  sendRealtimeInput(params: LiveSendRealtimeInputParameters): void;
  close(): void;
}

export interface LiveClientLike {
  live: {
    connect(params: LiveConnectParameters): Promise<LiveSessionLike>;
  };
}

export interface LiveTalkbackServiceOptions {
  config: ServerConfig;
  liveModel?: string;
  turnTimeoutMs?: number;
  synthesizePhraseFallback?: PhraseSynthesizer;
  clientFactory?: (target: LiveClientTarget) => LiveClientLike;
}

interface RawLiveTurnOutput {
  wavBuffer: Buffer;
  userTranscript: string;
  replyText: string;
  recognizedIntent: TalkbackQuestionIntent;
}

export function resolveLiveModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_GEMINI_LIVE_MODEL;
}

function formatLiveError(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: number }).status;
    return status ? `[HTTP ${status}] ${err.message}` : err.message;
  }
  if (err && typeof err === 'object') {
    const maybeMessage = (err as { message?: unknown }).message;
    if (typeof maybeMessage === 'string' && maybeMessage.trim()) {
      return maybeMessage.trim();
    }
    const maybeErr = (err as { error?: unknown }).error;
    if (maybeErr instanceof Error) {
      return maybeErr.message;
    }
  }
  return String(err);
}

function defaultClientFactory(target: LiveClientTarget): LiveClientLike {
  if (target.backend === 'developer') {
    return new GoogleGenAI({
      apiKey: target.apiKey,
      httpOptions: { apiVersion: target.apiVersion },
    });
  }
  return new GoogleGenAI({
    vertexai: true,
    project: target.project,
    location: target.location,
  });
}

function normalizePcm16Base64(rawBase64: string): string {
  const cleaned = rawBase64.replace(/\s+/g, '');
  const decoded = Buffer.from(cleaned, 'base64');
  if (decoded.byteLength < 2) {
    throw new InvalidTalkbackRequestError(
      'Audio clip contains fewer than 1 PCM sample.'
    );
  }
  if (decoded.byteLength > MAX_TALKBACK_PCM_BYTES) {
    throw new InvalidTalkbackRequestError(
      `Audio clip exceeds ${MAX_TALKBACK_PCM_BYTES} byte PCM limit.`
    );
  }
  // Ensure 16-bit alignment (even byte length)
  if (decoded.byteLength % 2 !== 0) {
    return decoded.subarray(0, decoded.byteLength - 1).toString('base64');
  }
  return cleaned;
}

export class LiveTalkbackService {
  private readonly config: ServerConfig;
  private readonly liveModel: string;
  private readonly turnTimeoutMs: number;
  private readonly synthesizePhraseFallback?: PhraseSynthesizer;
  private readonly clientFactory: (target: LiveClientTarget) => LiveClientLike;

  constructor(options: LiveTalkbackServiceOptions) {
    this.config = options.config;
    this.liveModel = options.liveModel?.trim() || resolveLiveModel();
    this.turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_LIVE_TURN_TIMEOUT_MS;
    this.synthesizePhraseFallback = options.synthesizePhraseFallback;
    this.clientFactory = options.clientFactory ?? defaultClientFactory;
  }

  getLiveModel(): string {
    return this.liveModel;
  }

  private buildTargets(): LiveClientTarget[] {
    if (this.config.backend === 'developer') {
      const apiKey = this.config.apiKey?.trim();
      if (!apiKey) {
        throw new LiveTalkbackUnavailableError(
          'GEMINI_BACKEND=developer is set, but GEMINI_API_KEY is missing.'
        );
      }
      return [{ backend: 'developer', apiKey, apiVersion: 'v1beta' }];
    }

    const locations = Array.from(
      new Set(
        [
          this.config.gcpLocation,
          this.config.gcpFallbackLocation,
          'us-central1',
        ]
          .map((loc) => loc?.trim())
          .filter((loc): loc is string => Boolean(loc))
      )
    );

    return locations.map((location) => ({
      backend: 'enterprise' as const,
      project: this.config.gcpProject,
      location,
    }));
  }

  private async executeSingleTarget(
    target: LiveClientTarget,
    request: TalkbackRequest,
    normalizedPcmBase64: string | undefined,
    timeoutMs: number,
    partialTranscriptSink?: { value: string }
  ): Promise<RawLiveTurnOutput> {
    const ai = this.clientFactory(target);
    const pcmChunks: Buffer[] = [];
    const inputTranscriptParts: string[] = [];
    const outputTranscriptParts: string[] = [];
    const modelTextParts: string[] = [];
    let detectedMimeType: string | undefined;

    let session: LiveSessionLike | null = null;
    let settled = false;
    let resolveTurn!: () => void;
    let rejectTurn!: (reason: Error) => void;

    const turnPromise = new Promise<void>((resolve, reject) => {
      resolveTurn = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      rejectTurn = (reason: Error) => {
        if (!settled) {
          settled = true;
          reject(reason);
        }
      };
    });
    // Prevent unhandled rejection if callbacks fire before connect() settles
    turnPromise.catch(() => {});

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        const err = new Error(
          `Gemini Live session timed out after ${timeoutMs}ms.`
        );
        rejectTurn(err);
        reject(err);
      }, timeoutMs);
    });
    timeoutPromise.catch(() => {});

    try {
      session = await Promise.race([
        ai.live.connect({
          model: this.liveModel,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Kore',
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [{ text: buildLiveSystemInstruction(request.context) }],
            },
          },
          callbacks: {
            onopen: () => {},
            onmessage: (response: LiveServerMessage) => {
              const content = response.serverContent;
              if (!content) return;

              // Always process ALL parts in each server event
              if (content.modelTurn?.parts) {
                for (const part of content.modelTurn.parts) {
                  if (part.inlineData?.data) {
                    pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
                    if (part.inlineData.mimeType && !detectedMimeType) {
                      detectedMimeType = part.inlineData.mimeType;
                    }
                  }
                  if (part.text) {
                    modelTextParts.push(part.text);
                  }
                }
              }

              if (content.inputTranscription?.text) {
                inputTranscriptParts.push(content.inputTranscription.text);
                if (partialTranscriptSink) {
                  partialTranscriptSink.value = inputTranscriptParts
                    .join(' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                }
              }

              if (content.outputTranscription?.text) {
                outputTranscriptParts.push(content.outputTranscription.text);
              }

              const status = content.interactionStatus as string | undefined;
              if (status) {
                if (status === 'IDLE') {
                  resolveTurn();
                }
              } else if (content.turnComplete) {
                resolveTurn();
              }
            },
            onerror: (err) => {
              rejectTurn(
                new Error(`Gemini Live WebSocket error: ${formatLiveError(err)}`)
              );
            },
            onclose: (ev) => {
              if (!settled) {
                const code = (ev as { code?: number } | undefined)?.code;
                const reason = (
                  ev as { reason?: string } | undefined
                )?.reason?.trim();
                if (code === 1000 && pcmChunks.length > 0) {
                  resolveTurn();
                } else {
                  rejectTurn(
                    new Error(
                      reason
                        ? `Gemini Live connection closed (${code ?? 'closed'}): ${reason}`
                        : `Gemini Live connection closed before turn completed (code ${code ?? 'unknown'}).`
                    )
                  );
                }
              }
            },
          },
        }),
        timeoutPromise,
      ]);

      if (normalizedPcmBase64) {
        session.sendRealtimeInput({
          audio: {
            data: normalizedPcmBase64,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
        session.sendRealtimeInput({
          audioStreamEnd: true,
        });
      } else {
        const promptText =
          request.quickIntent === 'WHY_MOVING'
            ? 'Why am I moving?'
            : 'Repeat that.';
        session.sendRealtimeInput({
          text: promptText,
        });
      }

      await Promise.race([turnPromise, timeoutPromise]);

      const rawPcm = Buffer.concat(pcmChunks);
      if (rawPcm.byteLength === 0) {
        throw new Error(
          `Model "${this.liveModel}" completed turn without returning audio chunks.`
        );
      }

      const wavBuffer = ensureWavBuffer(
        rawPcm,
        detectedMimeType ?? 'audio/L16;rate=24000',
        24000
      );
      if (!isRiffWave(wavBuffer) || wavBuffer.byteLength <= 44) {
        throw new Error(
          `Model "${this.liveModel}" returned invalid PCM/WAV bytes.`
        );
      }

      const rawUserTranscript = inputTranscriptParts
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      const userTranscript =
        rawUserTranscript ||
        (request.quickIntent === 'WHY_MOVING'
          ? 'Why am I moving?'
          : request.quickIntent === 'REPEAT'
            ? 'Repeat that.'
            : '(spoken question)');

      const recognizedIntent: TalkbackQuestionIntent =
        !normalizedPcmBase64 && request.quickIntent
          ? request.quickIntent
          : classifyTalkbackIntent(
              rawUserTranscript,
              request.quickIntent ?? 'REPEAT'
            );

      const rawReplyText =
        outputTranscriptParts.join(' ').replace(/\s+/g, ' ').trim() ||
        modelTextParts.join(' ').replace(/\s+/g, ' ').trim();

      const replyText =
        rawReplyText ||
        buildGroundedTalkbackFallbackText(recognizedIntent, request.context);

      return {
        wavBuffer,
        userTranscript,
        replyText,
        recognizedIntent,
      };
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (session) {
        try {
          session.close();
        } catch {
          // Ignore close errors during teardown
        }
      }
    }
  }

  private async runLiveExchange(
    request: TalkbackRequest,
    normalizedPcmBase64: string | undefined,
    partialTranscriptSink?: { value: string }
  ): Promise<RawLiveTurnOutput> {
    const targets = this.buildTargets();
    const deadline = performance.now() + this.turnTimeoutMs;
    const errors: string[] = [];

    for (const target of targets) {
      const remainingMs = Math.max(1500, Math.round(deadline - performance.now()));
      if (performance.now() >= deadline && errors.length > 0) {
        break;
      }

      try {
        return await this.executeSingleTarget(
          target,
          request,
          normalizedPcmBase64,
          Math.min(this.turnTimeoutMs, remainingMs),
          partialTranscriptSink
        );
      } catch (err) {
        const label =
          target.backend === 'enterprise'
            ? `${target.location}`
            : `developer:${target.apiVersion}`;
        errors.push(`${label}: ${formatLiveError(err)}`);
      }
    }

    throw new LiveTalkbackUnavailableError(errors.join(' | '));
  }

  /**
   * Validates the request, runs a short Gemini 3.8 Live voice turn, and if Live is
   * unavailable in the active region/account and `synthesizePhraseFallback` is injected,
   * honestly falls back to deterministic grounded Gemini TTS with `transport: 'tts-grounded-fallback'`.
   */
  async handleTalkback(rawRequest: unknown): Promise<TalkbackResponse> {
    const parsed = TalkbackRequestSchema.safeParse(rawRequest);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const fieldPath = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
      throw new InvalidTalkbackRequestError(
        `${fieldPath}${issue?.message ?? 'Invalid talkback request.'}`
      );
    }

    const request = parsed.data;
    const normalizedPcmBase64 = request.audioPcm16kBase64
      ? normalizePcm16Base64(request.audioPcm16kBase64)
      : undefined;

    const start = performance.now();
    const partialTranscript = { value: '' };

    try {
      const liveOut = await this.runLiveExchange(
        request,
        normalizedPcmBase64,
        partialTranscript
      );

      return {
        ok: true,
        transport: 'gemini-live',
        modelUsed: this.liveModel,
        liveModelAttempted: this.liveModel,
        recognizedIntent: liveOut.recognizedIntent,
        userTranscript: liveOut.userTranscript,
        replyText: liveOut.replyText,
        audioWavBase64: liveOut.wavBuffer.toString('base64'),
        latencyMs: Math.round(performance.now() - start),
      };
    } catch (liveErr) {
      const liveFallbackReason = formatLiveError(liveErr);

      if (!this.synthesizePhraseFallback) {
        throw liveErr instanceof LiveTalkbackUnavailableError
          ? liveErr
          : new LiveTalkbackUnavailableError(liveFallbackReason);
      }

      const fallbackIntent: TalkbackQuestionIntent = partialTranscript.value
        ? classifyTalkbackIntent(
            partialTranscript.value,
            request.quickIntent ?? 'REPEAT'
          )
        : (request.quickIntent ?? 'REPEAT');

      const replyText = buildGroundedTalkbackFallbackText(
        fallbackIntent,
        request.context
      );

      try {
        const synthesized = await this.synthesizePhraseFallback(replyText);
        const wavBuffer = ensureWavBuffer(
          synthesized.wavBuffer,
          'audio/wav',
          24000
        );
        if (!isRiffWave(wavBuffer) || wavBuffer.byteLength <= 44) {
          throw new Error(
            'Fallback TTS returned an invalid RIFF/WAVE container.'
          );
        }

        const userTranscript =
          partialTranscript.value ||
          (request.quickIntent === 'WHY_MOVING'
            ? 'Why am I moving?'
            : request.quickIntent === 'REPEAT'
              ? 'Repeat that.'
              : '(spoken question — answered via grounded TTS fallback)');

        return {
          ok: true,
          transport: 'tts-grounded-fallback',
          modelUsed: synthesized.modelUsed,
          liveModelAttempted: this.liveModel,
          liveFallbackReason,
          recognizedIntent: fallbackIntent,
          userTranscript,
          replyText,
          audioWavBase64: wavBuffer.toString('base64'),
          latencyMs: Math.round(performance.now() - start),
        };
      } catch (ttsErr) {
        throw new LiveTalkbackUnavailableError(
          `Gemini Live failed (${liveFallbackReason}); TTS fallback also failed (${formatLiveError(ttsErr)}).`
        );
      }
    }
  }

  /** Alias for callers invoking respondToTalkback(...) */
  async respondToTalkback(rawRequest: unknown): Promise<TalkbackResponse> {
    return this.handleTalkback(rawRequest);
  }

  /**
   * Runs one short real Gemini Live exchange ("Repeat that." on a MOVE_CLOSER context)
   * and reports LiveSmokeResponse honestly WITHOUT falling back to TTS.
   */
  async runLiveSmokeCheck(): Promise<LiveSmokeResponse> {
    const start = performance.now();
    try {
      const liveOut = await this.runLiveExchange(
        {
          context: SMOKE_TALKBACK_CONTEXT,
          quickIntent: 'REPEAT',
        },
        undefined
      );
      const riffValid =
        isRiffWave(liveOut.wavBuffer) && liveOut.wavBuffer.byteLength > 100;

      return {
        ok: riffValid,
        modelRequested: this.liveModel,
        modelUsed: riffValid ? this.liveModel : null,
        transport: riffValid ? 'gemini-live' : 'unavailable',
        byteLength: liveOut.wavBuffer.byteLength,
        riffValid,
        replyText: liveOut.replyText,
        latencyMs: Math.round(performance.now() - start),
        ...(riffValid
          ? {}
          : { error: 'Live smoke check returned invalid WAV container.' }),
      };
    } catch (err) {
      return {
        ok: false,
        modelRequested: this.liveModel,
        modelUsed: null,
        transport: 'unavailable',
        byteLength: 0,
        riffValid: false,
        replyText: '',
        latencyMs: Math.round(performance.now() - start),
        error: formatLiveError(err),
      };
    }
  }
}

export function createLiveTalkbackService(
  options: LiveTalkbackServiceOptions
): LiveTalkbackService {
  return new LiveTalkbackService(options);
}
