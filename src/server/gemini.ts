import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import type { ServerConfig } from './config.js';
import type { NormalizedImage } from './imageNormalize.js';
import { ensureWavBuffer, isRiffWave } from './wav.js';
import { validateLandmarkPair } from '../shared/boxes.js';
import {
  DEFAULT_GUIDANCE_LANGUAGE,
  getGuidanceLanguageInfo,
  type GuidanceLanguage,
} from '../shared/voiceCues.js';
import type {
  CompareSuccessResponse,
  TtsSmokeResponse,
} from '../shared/types.js';

export const SMOKE_TTS_PHRASE = 'Take one small step closer.';

const SYSTEM_INSTRUCTION = `You are Parallax's camera-geometry grounding engine.
You receive two orientation-normalized photographs in a single request:
- IMAGE 1 is the REFERENCE PHOTO (the target framing set up before handing off the phone).
- IMAGE 2 is the TRIAL PHOTO (taken after the phone changed hands).

Your job is to find TWO corresponding rigid, static scene landmarks visible in BOTH photos at clearly different depths:
1. nearLandmark: ONE rigid, static foreground/near object or distinct rigid sub-feature with clear, stable physical dimensions.
2. farLandmark: ONE rigid, static background/farther landmark at visibly greater distance from the camera than nearLandmark, also with clear, stable physical dimensions.

STRICT EXCLUSION RULES:
- NEVER select people, faces, hands, clothing, hair, pets, or any subject whose pose or presence may change between shots. A person may enter the frame or change pose between Image 1 and Image 2—ignore them completely.
- NEVER select moving props, swaying foliage, vehicles in traffic, clouds, water ripples, shadows, mirror/glass reflections, or specular glare.
- NEVER select an object or region that is cut off / clipped by any border of Image 1 or Image 2. Both boxes for each landmark must lie cleanly inside the frame (strictly inside [5, 995]) and enclose the exact same physical object/feature in both images.
- NEVER guess, hallucinate, or copy Image 1 box coordinates into Image 2 when Image 2 is pointing at a different area, a different room/angle, or far away from the reference scene. Only set "matched": true when you can clearly verify the EXACT SAME physical near and far objects in both photos.
- Return 2D bounding boxes as [ymin, xmin, ymax, xmax] scaled to [0, 1000] relative to each image's dimensions, with ymin < ymax and xmin < xmax.

If both a valid near static landmark and a valid far static landmark with visible depth separation cannot be reliably matched across both images, set "matched" to false and provide a clear, concise user-facing "explanation" stating why (for example: different scenes, background landmark obscured, only people visible, or candidate anchor clipped at the frame edge).`;

const USER_PROMPT = `Compare IMAGE 1 (REFERENCE PHOTO) and IMAGE 2 (TRIAL PHOTO).
Identify BOTH:
1. nearLandmark — one rigid, static foreground object/feature close to the camera, present and unclipped in both images.
2. farLandmark — one rigid, static farther/background landmark at visibly greater depth than nearLandmark, also present and unclipped in both images.
Remember: ignore any person or pose changes completely. If both a near and a far static landmark cannot be reliably matched across both images, set matched=false, explain why in explanation, and return empty label "" and empty [] arrays for nearLandmark and farLandmark.`;

export const LANDMARK_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    matched: {
      type: 'boolean',
      description:
        'True only if BOTH nearLandmark and farLandmark are rigid, static, unclipped, depth-separated, and matched across Image 1 and Image 2.',
    },
    explanation: {
      type: 'string',
      description:
        'Concise explanation of the two matched static landmarks and their depth separation, or why static landmarks could not be matched.',
    },
    nearLandmark: {
      type: 'object',
      description:
        'Rigid, static foreground/near landmark present in both photos. Required when matched=true; use empty label "" and empty [] boxes only when matched=false.',
      properties: {
        label: {
          type: 'string',
          description: 'Short descriptive name of the static foreground landmark.',
        },
        referenceBox2d: {
          type: 'array',
          items: { type: 'number' },
          description:
            'Tight bounding box in Image 1 (Reference) as [ymin, xmin, ymax, xmax] in 0..1000.',
        },
        trialBox2d: {
          type: 'array',
          items: { type: 'number' },
          description:
            'Tight bounding box of the same landmark in Image 2 (Trial) as [ymin, xmin, ymax, xmax] in 0..1000.',
        },
      },
      required: ['label', 'referenceBox2d', 'trialBox2d'],
    },
    farLandmark: {
      type: 'object',
      description:
        'Rigid, static farther/background landmark at visibly greater depth than nearLandmark. Required when matched=true; use empty label "" and empty [] boxes only when matched=false.',
      properties: {
        label: {
          type: 'string',
          description: 'Short descriptive name of the static farther landmark.',
        },
        referenceBox2d: {
          type: 'array',
          items: { type: 'number' },
          description:
            'Tight bounding box in Image 1 (Reference) as [ymin, xmin, ymax, xmax] in 0..1000.',
        },
        trialBox2d: {
          type: 'array',
          items: { type: 'number' },
          description:
            'Tight bounding box of the same landmark in Image 2 (Trial) as [ymin, xmin, ymax, xmax] in 0..1000.',
        },
      },
      required: ['label', 'referenceBox2d', 'trialBox2d'],
    },
  },
  required: ['matched', 'explanation', 'nearLandmark', 'farLandmark'],
};

const RawModelOutputSchema = z.object({
  matched: z.boolean(),
  explanation: z.string().min(1),
  nearLandmark: z
    .object({
      label: z.string(),
      referenceBox2d: z.array(z.number()),
      trialBox2d: z.array(z.number()),
    })
    .nullable()
    .optional(),
  farLandmark: z
    .object({
      label: z.string(),
      referenceBox2d: z.array(z.number()),
      trialBox2d: z.array(z.number()),
    })
    .nullable()
    .optional(),
});

export class GeminiTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiTimeoutError';
  }
}

export class GeminiUnusableResultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiUnusableResultError';
  }
}

export interface CompareTwoPhotosOptions {
  /** Use the lowest-latency model, timeout, and failover budget for live viewfinder locking. */
  fast?: boolean;
}

export interface GeminiService {
  compareTwoPhotos(
    reference: NormalizedImage,
    trial: NormalizedImage,
    options?: CompareTwoPhotosOptions
  ): Promise<CompareSuccessResponse>;
  runTtsSmokeCheck(): Promise<TtsSmokeResponse>;
  synthesizePhrase?(
    phrase: string,
    language?: GuidanceLanguage
  ): Promise<{ wavBuffer: Buffer; modelUsed: string }>;
}

function formatErr(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: number }).status;
    return status ? `[HTTP ${status}] ${err.message}` : err.message;
  }
  return String(err);
}

function isAbortOrTimeout(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'AbortError' ||
    err.name === 'TimeoutError' ||
    /timed?\s*out|aborted|deadline/i.test(err.message)
  );
}

export function parseAndValidateLandmarkJson(
  rawJsonText: string,
  meta: {
    model: string;
    backend: 'enterprise' | 'developer';
    referenceImage: { width: number; height: number };
    trialImage: { width: number; height: number };
  }
): CompareSuccessResponse {
  const cleanedJsonText = rawJsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleanedJsonText);
  } catch {
    throw new GeminiUnusableResultError(
      'Gemini returned malformed JSON. Please retry the comparison.'
    );
  }

  const schemaResult = RawModelOutputSchema.safeParse(parsedJson);
  if (!schemaResult.success) {
    throw new GeminiUnusableResultError(
      'Gemini response did not match the expected landmark schema. Please retry.'
    );
  }

  const data = schemaResult.data;
  if (!data.matched) {
    return {
      ok: true,
      matched: false,
      explanation: data.explanation.trim(),
      model: meta.model,
      backend: meta.backend,
      referenceImage: meta.referenceImage,
      trialImage: meta.trialImage,
      nearLandmark: null,
      farLandmark: null,
    };
  }

  const nearValidation = validateLandmarkPair(data.nearLandmark, 'Near landmark');
  const farValidation = validateLandmarkPair(data.farLandmark, 'Far landmark');

  if (!nearValidation.valid || !nearValidation.landmark) {
    const notes = [nearValidation.reason ?? 'Near landmark validation failed'];
    if (!farValidation.valid) {
      notes.push(farValidation.reason ?? 'Far landmark validation failed');
    }
    return {
      ok: true,
      matched: false,
      explanation: `Could not confirm a reliable static foreground landmark (${nearValidation.reason ?? 'invalid coordinates'}). Try another shot with a clear rigid foreground object away from the frame edges.`,
      model: meta.model,
      backend: meta.backend,
      referenceImage: meta.referenceImage,
      trialImage: meta.trialImage,
      nearLandmark: null,
      farLandmark: null,
      validationNotes: notes,
    };
  }

  if (!farValidation.valid || !farValidation.landmark) {
    return {
      ok: true,
      matched: false,
      explanation: `Could not confirm a reliable static background landmark (${farValidation.reason ?? 'invalid coordinates'}). Make sure a distant static feature is clearly visible and unclipped in both photos.`,
      model: meta.model,
      backend: meta.backend,
      referenceImage: meta.referenceImage,
      trialImage: meta.trialImage,
      nearLandmark: null,
      farLandmark: null,
      validationNotes: [farValidation.reason ?? 'Far landmark validation failed'],
    };
  }

  if (
    nearValidation.landmark.label.toLowerCase() ===
    farValidation.landmark.label.toLowerCase()
  ) {
    return {
      ok: true,
      matched: false,
      explanation:
        'Gemini selected duplicate labels for near and far anchors instead of two distinct depth planes. Please retry or choose a clearer background feature.',
      model: meta.model,
      backend: meta.backend,
      referenceImage: meta.referenceImage,
      trialImage: meta.trialImage,
      nearLandmark: null,
      farLandmark: null,
      validationNotes: ['Duplicate near/far landmark labels'],
    };
  }

  return {
    ok: true,
    matched: true,
    explanation: data.explanation.trim(),
    model: meta.model,
    backend: meta.backend,
    referenceImage: meta.referenceImage,
    trialImage: meta.trialImage,
    nearLandmark: nearValidation.landmark,
    farLandmark: farValidation.landmark,
  };
}

function isTransientRateOrServerError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 503) return true;
  const msg = formatErr(err);
  return /RESOURCE_EXHAUSTED|429|rate\s*limit|temporarily\s*unavailable/i.test(
    msg
  );
}

async function withTransientRetry<T>(
  fn: () => Promise<T>,
  abortSignal: AbortSignal,
  maxAttempts = 4
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (
        attempt >= maxAttempts ||
        abortSignal.aborted ||
        isAbortOrTimeout(err) ||
        !isTransientRateOrServerError(err)
      ) {
        throw err;
      }
      const baseMs = Math.min(4500, 900 * Math.pow(1.8, attempt - 1));
      const delayMs = Math.round(baseMs + Math.random() * 400);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        abortSignal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new GeminiTimeoutError('Aborted during backoff.'));
          },
          { once: true }
        );
      });
    }
  }
  throw lastErr;
}

export function createGeminiService(config: ServerConfig): GeminiService {
  const createEnterpriseClient = (location: string) =>
    new GoogleGenAI({
      vertexai: true,
      project: config.gcpProject,
      location,
    });

  const createDeveloperClient = (apiVersion?: string) =>
    new GoogleGenAI({
      apiKey: config.apiKey,
      ...(apiVersion ? { httpOptions: { apiVersion } } : {}),
    });

  function getThinkingLevel(model: string): ThinkingLevel {
    if (
      /gemini-3\.(?:1|5)-flash-lite|gemini-3\.6-flash|gemini-3-flash/i.test(model)
    ) {
      return ThinkingLevel.MINIMAL;
    }
    return ThinkingLevel.LOW;
  }

  async function callEnterpriseVision(
    model: string,
    location: string,
    referenceBase64: string,
    trialBase64: string,
    abortSignal: AbortSignal
  ): Promise<string> {
    const ai = createEnterpriseClient(location);
    const thinkingLevel = getThinkingLevel(model);
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: 'IMAGE 1 — REFERENCE PHOTO (target framing locked by the user):',
            },
            {
              inlineData: {
                mimeType: 'image/jpeg',
                data: referenceBase64,
              },
            },
            {
              text: 'IMAGE 2 — TRIAL PHOTO (handoff attempt to compare against Image 1):',
            },
            {
              inlineData: {
                mimeType: 'image/jpeg',
                data: trialBase64,
              },
            },
            { text: USER_PROMPT },
          ],
        },
      ],
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.1,
        thinkingConfig: {
          thinkingLevel,
        },
        responseMimeType: 'application/json',
        responseJsonSchema: LANDMARK_JSON_SCHEMA,
        abortSignal,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new GeminiUnusableResultError('Gemini returned an empty response.');
    }
    return text;
  }

  function isModelFallbackableError(err: unknown): boolean {
    if (isTransientRateOrServerError(err)) return true;
    const status = (err as { status?: number })?.status;
    if (status === 404) return true;
    return /not found|not supported|does not have access/i.test(formatErr(err));
  }

  async function callDeveloperVision(
    model: string,
    refBase64: string,
    trialBase64: string,
    abortSignal: AbortSignal,
    maxAttempts: number,
    timeoutMs: number
  ): Promise<string> {
    const ai = createDeveloperClient();
    const thinkingLevel =
      getThinkingLevel(model) === ThinkingLevel.MINIMAL ? 'minimal' : 'low';
    const interaction = await withTransientRetry(
      () =>
        Promise.race([
          ai.interactions.create({
            model,
            store: false,
            system_instruction: SYSTEM_INSTRUCTION,
            input: [
              {
                type: 'text',
                text: 'IMAGE 1 — REFERENCE PHOTO (target framing locked by the user):',
              },
              {
                type: 'image',
                mime_type: 'image/jpeg',
                data: refBase64,
              },
              {
                type: 'text',
                text: 'IMAGE 2 — TRIAL PHOTO (handoff attempt to compare against Image 1):',
              },
              {
                type: 'image',
                mime_type: 'image/jpeg',
                data: trialBase64,
              },
              { type: 'text', text: USER_PROMPT },
            ],
            generation_config: {
              temperature: 0.1,
              thinking_level: thinkingLevel,
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: LANDMARK_JSON_SCHEMA,
            },
          }),
          new Promise<never>((_, reject) => {
            abortSignal.addEventListener(
              'abort',
              () =>
                reject(
                  new GeminiTimeoutError(
                    `Gemini comparison timed out after ${timeoutMs}ms.`
                  )
                ),
              { once: true }
            );
          }),
        ]),
      abortSignal,
      maxAttempts
    );

    const text = interaction.output_text?.trim() ?? '';
    if (!text) {
      throw new GeminiUnusableResultError(
        'Gemini returned an empty interaction output.'
      );
    }
    return text;
  }

  async function compareTwoPhotos(
    reference: NormalizedImage,
    trial: NormalizedImage,
    options?: CompareTwoPhotosOptions
  ): Promise<CompareSuccessResponse> {
    const isFast = Boolean(options?.fast);
    const timeoutMs = isFast ? config.liveCompareTimeoutMs : config.compareTimeoutMs;
    const refBase64 = reference.buffer.toString('base64');
    const trialBase64 = trial.buffer.toString('base64');
    const abortSignal = AbortSignal.timeout(timeoutMs);
    const orderedModels = isFast
      ? [
          config.liveVisionModel,
          ...(config.visionFallbackModels ?? []),
          config.visionModel,
        ]
      : [config.visionModel, ...(config.visionFallbackModels ?? [])];
    const candidateModels = Array.from(new Set(orderedModels.filter(Boolean)));

    try {
      let rawText: string | null = null;
      let modelUsed = candidateModels[0] ?? config.visionModel;
      let lastErr: unknown;

      if (config.backend === 'developer') {
        if (!config.apiKey) {
          throw new Error(
            'GEMINI_BACKEND=developer is set, but GEMINI_API_KEY is missing.'
          );
        }
        for (let i = 0; i < candidateModels.length; i++) {
          const model = candidateModels[i];
          const hasMoreFallbacks = i < candidateModels.length - 1;
          const attempts = isFast
            ? hasMoreFallbacks
              ? 1
              : 2
            : hasMoreFallbacks
              ? 2
              : 3;
          try {
            rawText = await callDeveloperVision(
              model,
              refBase64,
              trialBase64,
              abortSignal,
              attempts,
              timeoutMs
            );
            modelUsed = model;
            break;
          } catch (err) {
            lastErr = err;
            if (
              !hasMoreFallbacks ||
              abortSignal.aborted ||
              isAbortOrTimeout(err) ||
              !isModelFallbackableError(err)
            ) {
              throw err;
            }
          }
        }
      } else {
        for (let i = 0; i < candidateModels.length; i++) {
          const model = candidateModels[i];
          const hasMoreFallbacks = i < candidateModels.length - 1;
          const attempts = isFast
            ? hasMoreFallbacks
              ? 1
              : 2
            : hasMoreFallbacks
              ? 2
              : 3;
          try {
            rawText = await withTransientRetry(
              () =>
                callEnterpriseVision(
                  model,
                  config.gcpLocation,
                  refBase64,
                  trialBase64,
                  abortSignal
                ),
              abortSignal,
              attempts
            );
            modelUsed = model;
            break;
          } catch (primaryErr) {
            lastErr = primaryErr;
            const status = (primaryErr as { status?: number })?.status;
            const isLocationMissing =
              status === 404 ||
              /not found|not supported in location/i.test(formatErr(primaryErr));
            const canFailoverLocation =
              isLocationMissing &&
              Boolean(config.gcpFallbackLocation) &&
              config.gcpFallbackLocation !== config.gcpLocation &&
              !abortSignal.aborted;

            if (canFailoverLocation) {
              try {
                rawText = await withTransientRetry(
                  () =>
                    callEnterpriseVision(
                      model,
                      config.gcpFallbackLocation,
                      refBase64,
                      trialBase64,
                      abortSignal
                    ),
                  abortSignal,
                  attempts
                );
                modelUsed = model;
                break;
              } catch (fallbackLocErr) {
                lastErr = fallbackLocErr;
                if (
                  !hasMoreFallbacks ||
                  abortSignal.aborted ||
                  isAbortOrTimeout(fallbackLocErr) ||
                  !isModelFallbackableError(fallbackLocErr)
                ) {
                  throw fallbackLocErr;
                }
                continue;
              }
            }

            if (
              !hasMoreFallbacks ||
              abortSignal.aborted ||
              isAbortOrTimeout(primaryErr) ||
              !isModelFallbackableError(primaryErr)
            ) {
              throw primaryErr;
            }
          }
        }
      }

      if (rawText === null) {
        throw lastErr instanceof Error
          ? lastErr
          : new Error('All configured Gemini vision models failed.');
      }

      return parseAndValidateLandmarkJson(rawText, {
        model: modelUsed,
        backend: config.backend,
        referenceImage: { width: reference.width, height: reference.height },
        trialImage: { width: trial.width, height: trial.height },
      });
    } catch (err) {
      if (isAbortOrTimeout(err) || err instanceof GeminiTimeoutError) {
        throw new GeminiTimeoutError(
          `Gemini landmark analysis timed out after ${Math.round(
            config.compareTimeoutMs / 1000
          )}s. Please tap Retry.`
        );
      }
      throw err;
    }
  }

  async function synthesizeSingleUtterance(
    model: string,
    phrase: string,
    language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE
  ): Promise<{ wavBuffer: Buffer; mimeType: string }> {
    const abortSignal = AbortSignal.timeout(config.ttsTimeoutMs);
    const langInfo = getGuidanceLanguageInfo(language);

    if (config.backend === 'developer') {
      if (!config.apiKey) {
        throw new Error(
          'GEMINI_BACKEND=developer is set, but GEMINI_API_KEY is missing.'
        );
      }
      const ai = createDeveloperClient('v1beta');
      const interaction = await withTransientRetry(
        () =>
          Promise.race([
            ai.interactions.create({
              model,
              store: false,
              input: [
                {
                  type: 'user_input',
                  content: [
                    {
                      type: 'text',
                      text: phrase,
                      annotations: [
                        {
                          type: 'speech_metadata',
                          style: langInfo.ttsStyle,
                        },
                      ],
                    },
                  ],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: {
                speech_config: [{ voice: 'Kore' }],
              },
            }),
            new Promise<never>((_, reject) => {
              abortSignal.addEventListener(
                'abort',
                () => reject(new GeminiTimeoutError('Gemini TTS request timed out.')),
                { once: true }
              );
            }),
          ]),
        abortSignal
      );

      const b64 = interaction.output_audio?.data;
      const rawMime = interaction.output_audio?.mime_type ?? 'audio/wav';
      if (!b64) {
        throw new Error('Gemini TTS interaction returned no audio bytes.');
      }
      const rawBytes = Buffer.from(b64, 'base64');
      const wavBuffer = ensureWavBuffer(rawBytes, rawMime);
      if (!isRiffWave(wavBuffer) || wavBuffer.byteLength <= 100) {
        throw new Error(`Model "${model}" returned empty or invalid WAV audio.`);
      }
      return { wavBuffer, mimeType: 'audio/wav' };
    }

    // Enterprise / Cloud Gemini endpoint (Cloud Run Service Identity)
    const locations = Array.from(
      new Set([config.gcpLocation, config.gcpFallbackLocation].filter(Boolean))
    );
    let lastError: unknown;

    for (const loc of locations) {
      try {
        const ai = createEnterpriseClient(loc);
        const response = await withTransientRetry(
          () =>
            ai.models.generateContent({
              model,
              contents: [
                {
                  role: 'user',
                  parts: [{ text: phrase }],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: 'Kore',
                    },
                  },
                },
                abortSignal,
              },
            }),
          abortSignal
        );

        let inlineBase64: string | undefined;
        let inlineMime: string | undefined;

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            inlineBase64 = part.inlineData.data;
            inlineMime = part.inlineData.mimeType;
            break;
          }
        }
        if (!inlineBase64 && response.data) {
          inlineBase64 = response.data;
        }

        if (!inlineBase64) {
          throw new Error(
            `Model "${model}" in location "${loc}" returned no inline audio data.`
          );
        }

        const rawBytes = Buffer.from(inlineBase64, 'base64');
        const wavBuffer = ensureWavBuffer(rawBytes, inlineMime);
        if (!isRiffWave(wavBuffer) || wavBuffer.byteLength <= 100) {
          throw new Error(
            `Model "${model}" in location "${loc}" returned empty or invalid WAV audio.`
          );
        }
        return { wavBuffer, mimeType: 'audio/wav' };
      } catch (err) {
        lastError = err;
        const status = (err as { status?: number })?.status;
        // Only try next location on 404 / location unsupported; fail fast on 401/403/timeout
        if (
          status !== 404 &&
          !/not found|not supported in location/i.test(formatErr(err))
        ) {
          break;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async function runTtsSmokeCheck(): Promise<TtsSmokeResponse> {
    const start = performance.now();
    try {
      const { wavBuffer, mimeType } = await synthesizeSingleUtterance(
        config.ttsModel,
        SMOKE_TTS_PHRASE
      );
      const riffValid = isRiffWave(wavBuffer) && wavBuffer.byteLength > 100;
      return {
        ok: riffValid,
        phrase: SMOKE_TTS_PHRASE,
        backend: config.backend,
        modelRequested: config.ttsModel,
        modelUsed: config.ttsModel,
        mimeType,
        byteLength: wavBuffer.byteLength,
        riffValid,
        latencyMs: Math.round(performance.now() - start),
        fallbackAttempted: false,
      };
    } catch (primaryErr) {
      const primaryMessage = formatErr(primaryErr);

      if (
        config.ttsFallbackModel &&
        config.ttsFallbackModel !== config.ttsModel
      ) {
        try {
          const { wavBuffer, mimeType } = await synthesizeSingleUtterance(
            config.ttsFallbackModel,
            SMOKE_TTS_PHRASE
          );
          const riffValid = isRiffWave(wavBuffer) && wavBuffer.byteLength > 100;
          return {
            ok: riffValid,
            phrase: SMOKE_TTS_PHRASE,
            backend: config.backend,
            modelRequested: config.ttsModel,
            modelUsed: config.ttsFallbackModel,
            mimeType,
            byteLength: wavBuffer.byteLength,
            riffValid,
            latencyMs: Math.round(performance.now() - start),
            fallbackAttempted: true,
            primaryError: primaryMessage,
          };
        } catch (fallbackErr) {
          return {
            ok: false,
            phrase: SMOKE_TTS_PHRASE,
            backend: config.backend,
            modelRequested: config.ttsModel,
            modelUsed: null,
            mimeType: null,
            byteLength: 0,
            riffValid: false,
            latencyMs: Math.round(performance.now() - start),
            fallbackAttempted: true,
            primaryError: primaryMessage,
            error: `${config.ttsFallbackModel}: ${formatErr(fallbackErr)}`,
          };
        }
      }

      return {
        ok: false,
        phrase: SMOKE_TTS_PHRASE,
        backend: config.backend,
        modelRequested: config.ttsModel,
        modelUsed: null,
        mimeType: null,
        byteLength: 0,
        riffValid: false,
        latencyMs: Math.round(performance.now() - start),
        fallbackAttempted: false,
        error: primaryMessage,
      };
    }
  }

  async function synthesizePhrase(
    phrase: string,
    language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE
  ): Promise<{ wavBuffer: Buffer; modelUsed: string }> {
    try {
      const { wavBuffer } = await synthesizeSingleUtterance(
        config.ttsModel,
        phrase,
        language
      );
      return { wavBuffer, modelUsed: config.ttsModel };
    } catch (primaryErr) {
      if (
        config.ttsFallbackModel &&
        config.ttsFallbackModel !== config.ttsModel
      ) {
        const { wavBuffer } = await synthesizeSingleUtterance(
          config.ttsFallbackModel,
          phrase,
          language
        );
        return { wavBuffer, modelUsed: config.ttsFallbackModel };
      }
      throw primaryErr;
    }
  }

  return {
    compareTwoPhotos,
    runTtsSmokeCheck,
    synthesizePhrase,
  };
}
