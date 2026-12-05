import React from 'react';
import type { VoicePlayerState } from '../lib/voicePlayer';

interface VoiceControlsProps {
  state: VoicePlayerState;
  onToggleEnabled: () => void;
  onToggleMuted: () => void;
  onVolumeChange: (volume: number) => void;
  onReplay: () => void;
}

export const VoiceControls: React.FC<VoiceControlsProps> = ({
  state,
  onToggleEnabled,
  onToggleMuted,
  onVolumeChange,
  onReplay,
}) => {
  const canReplay = Boolean(state.lastCueId);
  const needsTap = state.status === 'tap-to-play';

  return (
    <div className="voice-bar" aria-label="Gemini voice cue controls">
      <div className="voice-bar-main">
        <button
          type="button"
          className={`voice-toggle-btn ${state.enabled ? 'is-active' : ''}`}
          onClick={onToggleEnabled}
          aria-pressed={state.enabled}
        >
          {state.enabled ? 'Voice cues: ON' : 'Voice cues: OFF'}
        </button>

        {state.enabled && (
          <>
            <button
              type="button"
              className={`chip-btn ${needsTap ? 'chip-btn--primary' : ''}`}
              onClick={onReplay}
              disabled={!canReplay || state.status === 'loading'}
            >
              {needsTap
                ? 'Tap to play cue'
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
