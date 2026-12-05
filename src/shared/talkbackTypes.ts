import { z } from 'zod';
import type { GuidanceCueId } from './geometry.js';
import {
  getPhraseForCueId,
  isApprovedGuidanceCueId,
} from './voiceCues.js';

export type TalkbackQuestionIntent = 'REPEAT' | 'WHY_MOVING';

export interface VerifiedTalkbackContext {
  cueId: GuidanceCueId;
  headline: string;
  followUp?: string;
  why: string;
  nearLabel?: string | null;
  farLabel?: string | null;
  sNear?: number | null;
  sFar?: number | null;
  parallaxRatio?: number | null;
  calibratedHeadline?: string | null;
}

export interface TalkbackRequest {
  context: VerifiedTalkbackContext;
  audioPcm16kBase64?: string;
  quickIntent?: TalkbackQuestionIntent;
}

export interface TalkbackResponse {
  ok: true;
  transport: 'gemini-live' | 'tts-grounded-fallback';
  modelUsed: string;
  liveModelAttempted: string;
  liveFallbackReason?: string;
  recognizedIntent: TalkbackQuestionIntent;
  userTranscript: string;
  replyText: string;
  audioWavBase64: string;
  latencyMs: number;
}

export interface LiveSmokeResponse {
  ok: boolean;
  modelRequested: string;
  modelUsed: string | null;
  transport: 'gemini-live' | 'unavailable';
  byteLength: number;
  riffValid: boolean;
  replyText: string;
  latencyMs: number;
  error?: string;
}

/**
 * Maximum raw PCM payload accepted by /api/live/talkback:
 * 7 seconds of mono 16-bit 16 kHz audio (client caps push-to-talk at 6 seconds).
 */
export const TALKBACK_SAMPLE_RATE_HZ = 16_000;
export const MAX_TALKBACK_DURATION_SEC = 6;
export const MAX_TALKBACK_PCM_BYTES = TALKBACK_SAMPLE_RATE_HZ * 2 * 7; // 224,000 bytes
export const MAX_TALKBACK_PCM_BASE64_CHARS =
  Math.ceil((MAX_TALKBACK_PCM_BYTES * 4) / 3) + 64;

const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

export const TalkbackQuestionIntentSchema = z.enum(['REPEAT', 'WHY_MOVING']);

export const VerifiedTalkbackContextSchema = z.object({
  cueId: z.custom<GuidanceCueId>(isApprovedGuidanceCueId, {
    message: 'Unsupported guidance cueId.',
  }),
  headline: z.string().trim().min(1).max(240),
  followUp: z.string().trim().max(280).optional(),
  why: z.string().trim().min(1).max(600),
  nearLabel: z.string().trim().max(120).nullable().optional(),
  farLabel: z.string().trim().max(120).nullable().optional(),
  sNear: z.number().finite().positive().max(20).nullable().optional(),
  sFar: z.number().finite().positive().max(20).nullable().optional(),
  parallaxRatio: z.number().finite().positive().max(20).nullable().optional(),
  calibratedHeadline: z.string().trim().max(240).nullable().optional(),
});

export const TalkbackRequestSchema = z
  .object({
    context: VerifiedTalkbackContextSchema,
    audioPcm16kBase64: z
      .string()
      .trim()
      .min(16, 'Audio clip is too short.')
      .max(
        MAX_TALKBACK_PCM_BASE64_CHARS,
        `Audio clip exceeds maximum allowed size (${MAX_TALKBACK_PCM_BYTES} PCM bytes).`
      )
      .regex(BASE64_RE, 'audioPcm16kBase64 must be valid base64.')
      .optional(),
    quickIntent: TalkbackQuestionIntentSchema.optional(),
  })
  .refine(
    (req) => Boolean(req.audioPcm16kBase64 || req.quickIntent),
    {
      message:
        'Talkback request must include either audioPcm16kBase64 or quickIntent.',
    }
  );

function ensureTerminalPunctuation(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function formatScaleDeltaPct(scale: number): string {
  const pct = Math.round((scale - 1) * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

/**
 * Maps a recognized user transcript to one of the ONLY two supported talkback intents:
 * 'REPEAT' ("Repeat that") or 'WHY_MOVING' ("Why am I moving?").
 */
export function classifyTalkbackIntent(
  transcript: string | null | undefined,
  fallbackIntent: TalkbackQuestionIntent = 'REPEAT'
): TalkbackQuestionIntent {
  const cleaned = (transcript ?? '').trim().toLowerCase();
  if (!cleaned) {
    return fallbackIntent;
  }

  const asksWhy =
    /\b(why|how come|reason|explain|because|anchor|anchors|landmark|landmarks|parallax|scale|moving|move|closer|back|zoom)\b/i.test(
      cleaned
    );
  const asksRepeat =
    /\b(repeat|say (?:that|it) again|one more time|what did you say|what was (?:that|the cue)|pardon|again)\b/i.test(
      cleaned
    );

  if (asksWhy && !asksRepeat) {
    return 'WHY_MOVING';
  }
  if (asksRepeat && !asksWhy) {
    return 'REPEAT';
  }
  if (/\bwhy\b/i.test(cleaned)) {
    return 'WHY_MOVING';
  }
  if (/\brepeat\b/i.test(cleaned)) {
    return 'REPEAT';
  }
  return fallbackIntent;
}

/**
 * Pure deterministic spoken text builder for grounded TTS fallback and transcript backup.
 * Strictly uses ONLY the supplied VerifiedTalkbackContext — never invents a movement
 * direction, never alters the cue, and never fabricates metric/imperial distances.
 */
export function buildGroundedTalkbackFallbackText(
  intent: TalkbackQuestionIntent,
  ctx: VerifiedTalkbackContext
): string {
  const primaryHeadline = ensureTerminalPunctuation(
    ctx.calibratedHeadline?.trim() ||
      ctx.headline.trim() ||
      getPhraseForCueId(ctx.cueId)
  );
  const followUp = ctx.followUp?.trim()
    ? ensureTerminalPunctuation(ctx.followUp)
    : '';

  if (intent === 'REPEAT') {
    return followUp ? `${primaryHeadline} ${followUp}` : primaryHeadline;
  }

  const whySentence = ensureTerminalPunctuation(ctx.why);
  const alreadyHasNumbers =
    /%|s_near|ratio|\b\d+\.\d+\b/i.test(whySentence);

  let measurementClause = '';
  if (
    !alreadyHasNumbers &&
    typeof ctx.sNear === 'number' &&
    Number.isFinite(ctx.sNear) &&
    typeof ctx.sFar === 'number' &&
    Number.isFinite(ctx.sFar)
  ) {
    const nearName = ctx.nearLabel?.trim() || 'near anchor';
    const farName = ctx.farLabel?.trim() || 'far anchor';
    const ratioPart =
      typeof ctx.parallaxRatio === 'number' && Number.isFinite(ctx.parallaxRatio)
        ? `, parallax ratio ${ctx.parallaxRatio.toFixed(2)}`
        : '';
    measurementClause = ` Measured ${nearName} at ${formatScaleDeltaPct(
      ctx.sNear
    )} and ${farName} at ${formatScaleDeltaPct(ctx.sFar)}${ratioPart}.`;
  }

  return `${primaryHeadline} ${whySentence}${measurementClause}`.trim();
}

/**
 * Builds the strict read-only system instruction for Gemini 3.8 Live.
 * Gives the model ZERO authority to pick a new movement direction or invent distance,
 * restricting answers strictly to "Repeat that" and "Why am I moving?".
 */
export function buildLiveSystemInstruction(ctx: VerifiedTalkbackContext): string {
  const approvedPhrase = getPhraseForCueId(ctx.cueId);
  const primaryCue =
    ctx.calibratedHeadline?.trim() || ctx.headline.trim() || approvedPhrase;
  const followUpLine = ctx.followUp?.trim() || 'none';
  const calibratedLine = ctx.calibratedHeadline?.trim()
    ? ctx.calibratedHeadline.trim()
    : 'NONE (uncalibrated mode — NEVER state meters, feet, inches, centimeters, or step counts)';
  const nearSummary =
    ctx.sNear != null && Number.isFinite(ctx.sNear)
      ? `${ctx.nearLabel?.trim() || 'near anchor'} (S_near = ${ctx.sNear.toFixed(3)}, ${formatScaleDeltaPct(ctx.sNear)})`
      : ctx.nearLabel?.trim() || 'not available';
  const farSummary =
    ctx.sFar != null && Number.isFinite(ctx.sFar)
      ? `${ctx.farLabel?.trim() || 'far anchor'} (S_far = ${ctx.sFar.toFixed(3)}, ${formatScaleDeltaPct(ctx.sFar)})`
      : ctx.farLabel?.trim() || 'not available';
  const ratioSummary =
    ctx.parallaxRatio != null && Number.isFinite(ctx.parallaxRatio)
      ? ctx.parallaxRatio.toFixed(3)
      : 'not available';

  return [
    'You are Parallax Push-to-Talk Talkback, a read-only voice assistant for a photographer aligning a shot.',
    'ALLOWED SCOPE (STRICT): You may ONLY answer two questions:',
    '1. "Repeat that" — Restate the VERIFIED CUE clearly and briefly.',
    '2. "Why am I moving?" — Briefly explain why the deterministic geometry engine selected the VERIFIED CUE using ONLY the DETERMINISTIC MEASUREMENTS below.',
    'If the user asks anything else (such as what to do next, a new camera direction, how far to walk when uncalibrated, or unrelated questions), state in one short sentence that you can only repeat the cue or explain why from the measured anchors, then repeat the VERIFIED CUE.',
    '',
    'NON-NEGOTIABLE SAFETY & GROUNDING RULES:',
    '- ZERO MOVEMENT AUTHORITY: Never choose a new movement direction, reverse the cue, or suggest any adjustment other than the exact VERIFIED CUE below.',
    '- ZERO INVENTED DISTANCE: Never invent or estimate meters, feet, inches, paces, or step counts. You may ONLY mention a numeric distance if CALIBRATED CUE below is not NONE, and only using that exact value.',
    '- ZERO INVENTED NUMBERS: Only cite scale percentages or ratios explicitly provided below.',
    '- STYLE: Keep your spoken answer calm, crisp, and under 2 short sentences so the photographer can take the photo right away.',
    '',
    'VERIFIED DETERMINISTIC CONTEXT:',
    `- Cue ID: ${ctx.cueId}`,
    `- Approved fixed phrase: ${approvedPhrase}`,
    `- VERIFIED CUE: ${primaryCue}`,
    `- Follow-up hint: ${followUpLine}`,
    `- CALIBRATED CUE: ${calibratedLine}`,
    `- Deterministic explanation: ${ctx.why.trim()}`,
    `- Near static anchor: ${nearSummary}`,
    `- Far static anchor: ${farSummary}`,
    `- Parallax ratio (S_near / S_far): ${ratioSummary}`,
  ].join('\n');
}

/**
 * Downsamples mono Float32 audio samples from an arbitrary WebAudio sampleRate (e.g. 48000 Hz or 44100 Hz on iOS Safari)
 * to 16000 Hz signed 16-bit little-endian PCM bytes, bounded to MAX_TALKBACK_DURATION_SEC (6 seconds).
 */
export function encodeFloat32ToPcm16kMono(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = TALKBACK_SAMPLE_RATE_HZ,
  maxDurationSec = MAX_TALKBACK_DURATION_SEC
): Uint8Array {
  if (
    samples.length === 0 ||
    !Number.isFinite(inputSampleRate) ||
    inputSampleRate <= 0
  ) {
    return new Uint8Array(0);
  }

  const maxOutputSamples = Math.floor(targetSampleRate * maxDurationSec);
  const ratio = inputSampleRate / targetSampleRate;
  const rawOutputLength = Math.floor(samples.length / ratio);
  const outputSamples = Math.min(maxOutputSamples, rawOutputLength);

  if (outputSamples <= 0) {
    return new Uint8Array(0);
  }

  const pcm16 = new Int16Array(outputSamples);
  const view = new DataView(pcm16.buffer);

  for (let i = 0; i < outputSamples; i++) {
    const startIdx = Math.floor(i * ratio);
    const endIdx = Math.min(
      samples.length,
      Math.max(startIdx + 1, Math.floor((i + 1) * ratio))
    );
    let sum = 0;
    let count = 0;
    for (let j = startIdx; j < endIdx; j++) {
      sum += samples[j];
      count += 1;
    }
    const avg = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    const intSample =
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, intSample, true); // explicit little-endian
  }

  return new Uint8Array(pcm16.buffer);
}
