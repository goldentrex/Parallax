import type { GuidanceCueId } from './geometry.js';

/**
 * Approved deterministic cue phrases for Prompt 4A Gemini TTS.
 * The speech model ONLY speaks these server-mapped phrases—it never receives photos,
 * never chooses movement direction, and never invents distances.
 */
export const VOICE_CUE_PHRASES: Readonly<Record<GuidanceCueId, string>> = {
  HOLD_CLOSE: 'Hold there.',
  MOVE_CLOSER: 'Take one small step closer.',
  MOVE_CLOSER_AND_WIDEN: 'Step closer, then zoom out a little.',
  MOVE_BACK: 'Take one small step back.',
  MOVE_BACK_AND_ZOOM_IN: 'Step back, then zoom in a little.',
  ZOOM_OUT: 'Zoom out a little.',
  ZOOM_IN: 'Zoom in a little.',
  REFRAME_LEFT: 'Aim slightly left.',
  REFRAME_RIGHT: 'Aim slightly right.',
  REFRAME_UP: 'Tilt slightly up.',
  REFRAME_DOWN: 'Tilt slightly down.',
  UNCLEAR_MISSING_ANCHOR: 'Background anchor unclear. Please retake.',
  UNCLEAR_ASPECT_MISMATCH: 'Match the photo orientation and retake.',
  UNCLEAR_LANDMARK_DISTORTION: 'Please retake a steadier shot.',
  UNCLEAR_WEAK_SEPARATION: 'Try a clearer foreground and background.',
};

export const APPROVED_CUE_IDS = Object.keys(VOICE_CUE_PHRASES) as GuidanceCueId[];

export function isApprovedGuidanceCueId(value: unknown): value is GuidanceCueId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(VOICE_CUE_PHRASES, value);
}

export function getPhraseForCueId(cueId: GuidanceCueId): string {
  return VOICE_CUE_PHRASES[cueId];
}

export interface VoiceCueAudioMeta {
  cueId: GuidanceCueId;
  phrase: string;
  model: string;
  cache: 'HIT' | 'MISS';
  latencyMs: number;
}
