import React from 'react';
import {
  GUIDANCE_LANGUAGES,
  type GuidanceLanguage,
} from '../../shared/voiceCues';
import type { VoicePlayerState } from '../lib/voicePlayer';

interface VoiceControlsProps {
  state: VoicePlayerState;
  onToggleEnabled: () => void;
  onToggleMuted: () => void;
  onVolumeChange: (volume: number) => void;
  onLanguageChange: (language: GuidanceLanguage) => void;
  onReplay: () => void;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({
  state,
  onToggleEnabled,
  onToggleMuted,
  onVolumeChange,
  onLanguageChange,
  onReplay,
}) => {
  const canReplay = Boolean(state.lastCueId);
  const needsTap = state.status === 'tap-to-play';

  return (
    <div className="voice-bar" aria-label="Gemini voice cue controls">
      <div className="voice-bar-main">
        <div className="voice-switch-row" onClick={onToggleEnabled}>
          <span className="voice-switch-label">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              style={{ opacity: state.enabled ? 0.9 : 0.45 }}
            >
              {state.enabled ? (
                <>
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </>
              ) : (
                <>
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="22" y1="9" x2="16" y2="15" />
                  <line x1="16" y1="9" x2="22" y2="15" />
                </>
              )}
            </svg>
            Voice Cues
          </span>

          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            aria-label="Toggle voice cues"
            className={`ios-switch ${state.enabled ? 'is-on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleEnabled();
            }}
          >
            <span className="ios-switch-thumb" />
          </button>
        </div>

        <div className="voice-controls-inline">
          <select
            className="lang-select"
            value={state.language}
            onChange={(e) =>
              onLanguageChange(e.target.value as GuidanceLanguage)
            }
            aria-label="Guidance language"
          >
            {GUIDANCE_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.nativeLabel}
              </option>
            ))}
          </select>

          {state.enabled && (
            <>
              <button
                type="button"
                className={`chip-btn ${needsTap ? 'chip-btn--primary' : ''}`}
                onClick={onReplay}
                disabled={!canReplay || state.status === 'loading'}
              >
                {needsTap
                  ? 'Play Cue'
                  : state.status === 'loading'
                    ? 'Synthesizing…'
                    : 'Replay'}
              </button>

              <button
                type="button"
                className="chip-btn"
                onClick={onToggleMuted}
                aria-pressed={state.muted}
              >
                {state.muted ? 'Unmute' : 'Mute'}
              </button>

              <label className="voice-volume-label">
                <span>Vol</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(state.volume * 100)}
                  onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
                  className="range-input range-input--compact"
                  aria-label="Voice cue volume"
                />
              </label>
            </>
          )}
        </div>
      </div>

      {state.enabled && (state.lastModel || state.errorMessage || state.status === 'playing') && (
        <div className="voice-meta-row">
          {state.status === 'playing' && (
            <span className="voice-pill voice-pill--live">Speaking cue…</span>
          )}
          {state.lastModel && (
            <span className="voice-pill">
              {state.lastModel}
              {state.lastLatencyMs !== null ? ` · ${state.lastLatencyMs} ms` : ''}
            </span>
          )}
          {state.errorMessage && (
            <span className="voice-pill voice-pill--warn">{state.errorMessage}</span>
          )}
        </div>
      )}
    </div>
  );
};
