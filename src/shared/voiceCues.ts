import type { GuidanceCueId } from './geometry.js';

/**
 * Supported guidance languages across webapp, server Gemini TTS, and iOS app.
 */
export type GuidanceLanguage = 'en-US' | 'zh-CN' | 'fr-FR' | 'en-SG';

export const DEFAULT_GUIDANCE_LANGUAGE: GuidanceLanguage = 'en-US';

export interface GuidanceLanguageInfo {
  code: GuidanceLanguage;
  label: string;
  nativeLabel: string;
  shortLabel: string;
  ttsStyle: string;
}

export const GUIDANCE_LANGUAGES: readonly GuidanceLanguageInfo[] = [
  {
    code: 'en-US',
    label: 'American English',
    nativeLabel: 'English (US)',
    shortLabel: 'US',
    ttsStyle: 'calm, clear, and helpful American English',
  },
  {
    code: 'zh-CN',
    label: 'Chinese',
    nativeLabel: '中文',
    shortLabel: '中文',
    ttsStyle: 'calm, clear, and helpful Mandarin Chinese',
  },
  {
    code: 'fr-FR',
    label: 'French',
    nativeLabel: 'Français',
    shortLabel: 'FR',
    ttsStyle: 'calm, clear, and helpful French',
  },
  {
    code: 'en-SG',
    label: 'Singlish',
    nativeLabel: 'Singlish',
    shortLabel: 'SG',
    ttsStyle: 'calm, friendly, natural Singaporean English (Singlish) accent',
  },
] as const;

export const SUPPORTED_GUIDANCE_LANGUAGES: readonly GuidanceLanguage[] =
  GUIDANCE_LANGUAGES.map((l) => l.code);

export function isSupportedGuidanceLanguage(
  value: unknown
): value is GuidanceLanguage {
  return (
    typeof value === 'string' &&
    SUPPORTED_GUIDANCE_LANGUAGES.includes(value as GuidanceLanguage)
  );
}

export function getGuidanceLanguageInfo(
  language: GuidanceLanguage
): GuidanceLanguageInfo {
  return (
    GUIDANCE_LANGUAGES.find((l) => l.code === language) ?? GUIDANCE_LANGUAGES[0]
  );
}

/**
 * Approved deterministic cue phrases for Gemini TTS across all supported languages.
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

export const VOICE_CUE_PHRASES_BY_LANGUAGE: Readonly<
  Record<GuidanceLanguage, Readonly<Record<GuidanceCueId, string>>>
> = {
  'en-US': VOICE_CUE_PHRASES,
  'zh-CN': {
    HOLD_CLOSE: '保持不动，构图很接近了。',
    MOVE_CLOSER: '往前走一小步。',
    MOVE_CLOSER_AND_WIDEN: '往前走一小步，再稍微缩小变焦。',
    MOVE_BACK: '往后退一小步。',
    MOVE_BACK_AND_ZOOM_IN: '往后退一小步，再稍微放大变焦。',
    ZOOM_OUT: '稍微缩小一点。',
    ZOOM_IN: '稍微放大一点。',
    REFRAME_LEFT: '镜头稍微往左移。',
    REFRAME_RIGHT: '镜头稍微往右移。',
    REFRAME_UP: '镜头稍微往上抬。',
    REFRAME_DOWN: '镜头稍微往下压。',
    UNCLEAR_MISSING_ANCHOR: '背景参照物不清晰，请重拍。',
    UNCLEAR_ASPECT_MISMATCH: '请保持相同的横竖屏方向再重拍。',
    UNCLEAR_LANDMARK_DISTORTION: '请拿稳手机再重拍一张。',
    UNCLEAR_WEAK_SEPARATION: '请让前景和背景更清晰分开。',
  },
  'fr-FR': {
    HOLD_CLOSE: 'Ne bougez plus.',
    MOVE_CLOSER: 'Faites un petit pas en avant.',
    MOVE_CLOSER_AND_WIDEN: 'Avancez un peu, puis dézoomez légèrement.',
    MOVE_BACK: 'Faites un petit pas en arrière.',
    MOVE_BACK_AND_ZOOM_IN: 'Reculez un peu, puis zoomez légèrement.',
    ZOOM_OUT: 'Dézoomez un peu.',
    ZOOM_IN: 'Zoomez un peu.',
    REFRAME_LEFT: 'Visez légèrement à gauche.',
    REFRAME_RIGHT: 'Visez légèrement à droite.',
    REFRAME_UP: 'Inclinez légèrement vers le haut.',
    REFRAME_DOWN: 'Inclinez légèrement vers le bas.',
    UNCLEAR_MISSING_ANCHOR: 'Repère arrière peu clair. Veuillez reprendre.',
    UNCLEAR_ASPECT_MISMATCH: "Adaptez l'orientation de la photo et reprenez.",
    UNCLEAR_LANDMARK_DISTORTION: 'Veuillez reprendre une photo plus stable.',
    UNCLEAR_WEAK_SEPARATION: 'Essayez un premier plan et un fond plus nets.',
  },
  'en-SG': {
    HOLD_CLOSE: 'Steady lah, hold there!',
    MOVE_CLOSER: 'Step forward a bit lah.',
    MOVE_CLOSER_AND_WIDEN: 'Step closer a bit, then zoom out slightly lah.',
    MOVE_BACK: 'Step back a bit lah.',
    MOVE_BACK_AND_ZOOM_IN: 'Step back a bit, then zoom in slightly lah.',
    ZOOM_OUT: 'Zoom out a bit lah.',
    ZOOM_IN: 'Zoom in a bit lah.',
    REFRAME_LEFT: 'Aim a bit more left lah.',
    REFRAME_RIGHT: 'Aim a bit more right lah.',
    REFRAME_UP: 'Tilt up a bit lah.',
    REFRAME_DOWN: 'Tilt down a bit lah.',
    UNCLEAR_MISSING_ANCHOR: 'Background not clear leh. Try take again.',
    UNCLEAR_ASPECT_MISMATCH: 'Turn your phone same way and retake lah.',
    UNCLEAR_LANDMARK_DISTORTION: 'A bit shaky lah, hold steady and retake.',
    UNCLEAR_WEAK_SEPARATION: 'Need clearer foreground and background leh.',
  },
};

export interface LocalizedGuidanceCopy {
  headline: string;
  followUp?: string;
}

export const GUIDANCE_UI_COPY_BY_LANGUAGE: Readonly<
  Record<GuidanceLanguage, Readonly<Record<GuidanceCueId, LocalizedGuidanceCopy>>>
> = {
  'en-US': {
    HOLD_CLOSE: {
      headline: 'Hold there — framing looks close.',
    },
    MOVE_CLOSER: {
      headline: 'Take one small step closer.',
    },
    MOVE_CLOSER_AND_WIDEN: {
      headline: 'Move closer, then recheck zoom.',
      followUp:
        'Step toward the subject and zoom out slightly to restore the background perspective.',
    },
    MOVE_BACK: {
      headline: 'Take one small step back.',
    },
    MOVE_BACK_AND_ZOOM_IN: {
      headline: 'Step back, then recheck zoom.',
      followUp:
        'Move away from the subject and zoom in slightly to restore the reference perspective.',
    },
    ZOOM_OUT: {
      headline: 'Zoom out a little.',
    },
    ZOOM_IN: {
      headline: 'Zoom in a little.',
    },
    REFRAME_LEFT: {
      headline: 'Aim slightly left.',
    },
    REFRAME_RIGHT: {
      headline: 'Aim slightly right.',
    },
    REFRAME_UP: {
      headline: 'Tilt or aim slightly up.',
    },
    REFRAME_DOWN: {
      headline: 'Tilt or aim slightly down.',
    },
    UNCLEAR_MISSING_ANCHOR: {
      headline: 'Retake or confirm the missing static landmark.',
    },
    UNCLEAR_ASPECT_MISMATCH: {
      headline: 'Match the photo orientation and crop, then retake.',
    },
    UNCLEAR_LANDMARK_DISTORTION: {
      headline: 'Confirm the landmark boxes or take a steadier shot.',
    },
    UNCLEAR_WEAK_SEPARATION: {
      headline: 'Pick a clearer foreground and background anchor pair.',
    },
  },
  'zh-CN': {
    HOLD_CLOSE: {
      headline: '保持不动 — 构图已经很接近了。',
    },
    MOVE_CLOSER: {
      headline: '往前走一小步。',
    },
    MOVE_CLOSER_AND_WIDEN: {
      headline: '往前走一步，再重新检查变焦。',
      followUp: '朝拍摄对象走近一点，并稍微缩小变焦以还原背景透视。',
    },
    MOVE_BACK: {
      headline: '往后退一小步。',
    },
    MOVE_BACK_AND_ZOOM_IN: {
      headline: '往后退一步，再重新检查变焦。',
      followUp: '远离拍摄对象一点，并稍微放大变焦以还原参考透视。',
    },
    ZOOM_OUT: {
      headline: '稍微缩小一点。',
    },
    ZOOM_IN: {
      headline: '稍微放大一点。',
    },
    REFRAME_LEFT: {
      headline: '镜头稍微往左移。',
    },
    REFRAME_RIGHT: {
      headline: '镜头稍微往右移。',
    },
    REFRAME_UP: {
      headline: '镜头稍微往上抬。',
    },
    REFRAME_DOWN: {
      headline: '镜头稍微往下压。',
    },
    UNCLEAR_MISSING_ANCHOR: {
      headline: '请重拍或手动确认缺失的静态参照物。',
    },
    UNCLEAR_ASPECT_MISMATCH: {
      headline: '请保持相同的横竖屏方向与画幅比例后重拍。',
    },
    UNCLEAR_LANDMARK_DISTORTION: {
      headline: '请确认参照物框选或拿稳手机重拍。',
    },
    UNCLEAR_WEAK_SEPARATION: {
      headline: '请选择前景与背景更分明的参照物。',
    },
  },
  'fr-FR': {
    HOLD_CLOSE: {
      headline: 'Ne bougez plus — le cadrage est presque parfait.',
    },
    MOVE_CLOSER: {
      headline: 'Faites un petit pas en avant.',
    },
    MOVE_CLOSER_AND_WIDEN: {
      headline: 'Avancez, puis vérifiez le zoom.',
      followUp:
        'Approchez-vous du sujet et dézoomez légèrement pour retrouver la perspective de fond.',
    },
    MOVE_BACK: {
      headline: 'Faites un petit pas en arrière.',
    },
    MOVE_BACK_AND_ZOOM_IN: {
      headline: 'Reculez, puis vérifiez le zoom.',
      followUp:
        'Éloignez-vous du sujet et zoomez légèrement pour retrouver la perspective de référence.',
    },
    ZOOM_OUT: {
      headline: 'Dézoomez un peu.',
    },
    ZOOM_IN: {
      headline: 'Zoomez un peu.',
    },
    REFRAME_LEFT: {
      headline: 'Visez légèrement à gauche.',
    },
    REFRAME_RIGHT: {
      headline: 'Visez légèrement à droite.',
    },
    REFRAME_UP: {
      headline: 'Inclinez légèrement vers le haut.',
    },
    REFRAME_DOWN: {
      headline: 'Inclinez légèrement vers le bas.',
    },
    UNCLEAR_MISSING_ANCHOR: {
      headline: 'Reprenez la photo ou confirmez le repère fixe manquant.',
    },
    UNCLEAR_ASPECT_MISMATCH: {
      headline: "Adaptez l'orientation et le format, puis reprenez.",
    },
    UNCLEAR_LANDMARK_DISTORTION: {
      headline: 'Confirmez les repères ou prenez une photo plus stable.',
    },
    UNCLEAR_WEAK_SEPARATION: {
      headline: 'Choisissez un premier plan et un fond mieux séparés.',
    },
  },
  'en-SG': {
    HOLD_CLOSE: {
      headline: 'Steady lah — framing almost chio already!',
    },
    MOVE_CLOSER: {
      headline: 'Step forward a bit lah.',
    },
    MOVE_CLOSER_AND_WIDEN: {
      headline: 'Move closer first, then check zoom lah.',
      followUp:
        'Walk closer a bit and zoom out slightly so the background matches nicely.',
    },
    MOVE_BACK: {
      headline: 'Step back a bit lah.',
    },
    MOVE_BACK_AND_ZOOM_IN: {
      headline: 'Step back first, then check zoom lah.',
      followUp:
        'Move back a bit and zoom in slightly to match the reference angle.',
    },
    ZOOM_OUT: {
      headline: 'Zoom out a bit lah.',
    },
    ZOOM_IN: {
      headline: 'Zoom in a bit lah.',
    },
    REFRAME_LEFT: {
      headline: 'Aim a bit more left lah.',
    },
    REFRAME_RIGHT: {
      headline: 'Aim a bit more right lah.',
    },
    REFRAME_UP: {
      headline: 'Tilt up a bit lah.',
    },
    REFRAME_DOWN: {
      headline: 'Tilt down a bit lah.',
    },
    UNCLEAR_MISSING_ANCHOR: {
      headline: 'Missing landmark leh — retake or confirm the boxes.',
    },
    UNCLEAR_ASPECT_MISMATCH: {
      headline: 'Turn your phone same orientation and retake lah.',
    },
    UNCLEAR_LANDMARK_DISTORTION: {
      headline: 'Check the boxes or hold steady and retake lah.',
    },
    UNCLEAR_WEAK_SEPARATION: {
      headline: 'Pick a clearer foreground and background pair lah.',
    },
  },
};

export const APPROVED_CUE_IDS = Object.keys(VOICE_CUE_PHRASES) as GuidanceCueId[];

export function isApprovedGuidanceCueId(value: unknown): value is GuidanceCueId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(VOICE_CUE_PHRASES, value);
}

export function getPhraseForCueId(
  cueId: GuidanceCueId,
  language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE
): string {
  const table = VOICE_CUE_PHRASES_BY_LANGUAGE[language] ?? VOICE_CUE_PHRASES;
  return table[cueId];
}

export function getLocalizedGuidanceCopy(
  cueId: GuidanceCueId,
  language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE
): LocalizedGuidanceCopy {
  const table =
    GUIDANCE_UI_COPY_BY_LANGUAGE[language] ?? GUIDANCE_UI_COPY_BY_LANGUAGE['en-US'];
  return table[cueId];
}

export function getLocalizedCalibratedHeadline(
  calibrated: {
    moveDirection: 'forward' | 'backward' | 'hold' | null;
    roundedMoveMeters: number | null;
    effectiveZoomRatioQ: number | null;
    restoreEffectiveZoomFactor: number | null;
    headline: string;
  },
  language: GuidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE
): string {
  if (language === 'en-US') {
    return calibrated.headline;
  }
  const dist =
    calibrated.roundedMoveMeters !== null
      ? calibrated.roundedMoveMeters.toFixed(2)
      : null;
  const q = calibrated.effectiveZoomRatioQ;
  const restore =
    calibrated.restoreEffectiveZoomFactor !== null
      ? calibrated.restoreEffectiveZoomFactor.toFixed(2)
      : null;
  const needsZoom =
    calibrated.restoreEffectiveZoomFactor !== null &&
    Math.abs(calibrated.restoreEffectiveZoomFactor - 1) >= 0.06;

  if (calibrated.moveDirection === 'hold') {
    if (q !== null && Math.abs(q - 1) < 0.04) {
      switch (language) {
        case 'zh-CN':
          return '保持不动 — 距离和变焦都已对齐。';
        case 'fr-FR':
          return 'Ne bougez plus — la distance et le cadrage correspondent.';
        case 'en-SG':
          return 'Steady lah — distance and zoom both ngam already!';
      }
    }
    if (q !== null && q > 1 && restore) {
      switch (language) {
        case 'zh-CN':
          return `保持位置，将画幅缩小至约 ${restore}×。`;
        case 'fr-FR':
          return `Restez ici et dézoomez à environ ${restore}×.`;
        case 'en-SG':
          return `Stay there and zoom out to about ${restore}× lah.`;
      }
    }
    if (restore) {
      switch (language) {
        case 'zh-CN':
          return `保持位置，将画幅放大至约 ${restore}×。`;
        case 'fr-FR':
          return `Restez ici et zoomez à environ ${restore}×.`;
        case 'en-SG':
          return `Stay there and zoom in to about ${restore}× lah.`;
      }
    }
  }

  if (calibrated.moveDirection === 'forward' && dist) {
    switch (language) {
      case 'zh-CN':
        return needsZoom && restore
          ? `向前移动约 ${dist} 米，再将变焦调至约 ${restore}×。`
          : `向前移动约 ${dist} 米。`;
      case 'fr-FR':
        return needsZoom && restore
          ? `Avancez d'environ ${dist} m, puis réglez le zoom à ~${restore}×.`
          : `Avancez d'environ ${dist} m.`;
      case 'en-SG':
        return needsZoom && restore
          ? `Walk forward about ${dist} m, then set zoom to ~${restore}× lah.`
          : `Walk forward about ${dist} m lah.`;
    }
  }

  if (calibrated.moveDirection === 'backward' && dist) {
    switch (language) {
      case 'zh-CN':
        return needsZoom && restore
          ? `向后移动约 ${dist} 米，再将变焦调至约 ${restore}×。`
          : `向后移动约 ${dist} 米。`;
      case 'fr-FR':
        return needsZoom && restore
          ? `Reculez d'environ ${dist} m, puis réglez le zoom à ~${restore}×.`
          : `Reculez d'environ ${dist} m.`;
      case 'en-SG':
        return needsZoom && restore
          ? `Step back about ${dist} m, then set zoom to ~${restore}× lah.`
          : `Step back about ${dist} m lah.`;
    }
  }

  return calibrated.headline;
}

export interface VoiceCueAudioMeta {
  cueId: GuidanceCueId;
  language: GuidanceLanguage;
  phrase: string;
  model: string;
  cache: 'HIT' | 'MISS';
  latencyMs: number;
}
