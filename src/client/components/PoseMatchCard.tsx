import React, { useEffect, useId, useState } from 'react';
import {
  POSE_LANDMARK_INDEX,
  type PoseComparisonStatus,
  type PoseLandmark,
} from '../../shared/poseComparison.js';
import type { GuidanceCueId } from '../../shared/geometry.js';
import type { ImageDimensions } from '../../shared/types.js';
import {
  analyzePoseMatchLocally,
  type LocalPoseAnalysisOutcome,
} from '../lib/poseMatcher.js';

export interface PoseMatchCardProps {
  referenceUrl: string | null;
  trialUrl: string | null;
  referenceImage?: ImageDimensions | null;
  trialImage?: ImageDimensions | null;
  /**
   * True only when the primary camera framing workflow is ready (`guidance.cueId === 'HOLD_CLOSE'`).
   * If omitted, derived automatically from `cameraCueId === 'HOLD_CLOSE'`.
   */
  framingComparable?: boolean;
  cameraCueId?: GuidanceCueId | null;
  /** Explicit non-blocking skip action so the photographer can always skip pose matching and save/take the photo. */
  onSkipPose?: () => void;
  skipActionLabel?: string;
}

const SKELETON_EDGES: ReadonlyArray<readonly [number, number]> = [
  // Torso frame
  [POSE_LANDMARK_INDEX.LEFT_SHOULDER, POSE_LANDMARK_INDEX.RIGHT_SHOULDER],
  [POSE_LANDMARK_INDEX.LEFT_HIP, POSE_LANDMARK_INDEX.RIGHT_HIP],
  [POSE_LANDMARK_INDEX.LEFT_SHOULDER, POSE_LANDMARK_INDEX.LEFT_HIP],
  [POSE_LANDMARK_INDEX.RIGHT_SHOULDER, POSE_LANDMARK_INDEX.RIGHT_HIP],
  // Left arm
  [POSE_LANDMARK_INDEX.LEFT_SHOULDER, POSE_LANDMARK_INDEX.LEFT_ELBOW],
  [POSE_LANDMARK_INDEX.LEFT_ELBOW, POSE_LANDMARK_INDEX.LEFT_WRIST],
  // Right arm
  [POSE_LANDMARK_INDEX.RIGHT_SHOULDER, POSE_LANDMARK_INDEX.RIGHT_ELBOW],
  [POSE_LANDMARK_INDEX.RIGHT_ELBOW, POSE_LANDMARK_INDEX.RIGHT_WRIST],
];

interface PoseThumbnailOverlayProps {
  label: string;
  imageUrl: string;
  dimensions: ImageDimensions;
  pose: PoseLandmark[] | undefined;
  visibleIndices: number[];
  accentStroke: string;
}

const PoseThumbnailOverlay: React.FC<PoseThumbnailOverlayProps> = ({
  label,
  imageUrl,
  dimensions,
  pose,
  visibleIndices,
  accentStroke,
}) => {
  const visibleSet = new Set(visibleIndices);
  const aspectRatio =
    dimensions.width > 0 && dimensions.height > 0
      ? `${dimensions.width} / ${dimensions.height}`
      : '4 / 3';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '0.75rem',
          fontWeight: 600,
          color: 'var(--text-secondary)',
        }}
      >
        <span>{label}</span>
        <span
          style={{
            fontSize: '0.7rem',
            fontWeight: 500,
            color: 'var(--text-muted)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {visibleIndices.length > 0
            ? `${visibleIndices.length} visible joints`
            : 'No skeleton'}
        </span>
      </div>

      <div
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio,
          maxHeight: 220,
          borderRadius: 'var(--radius-md)',
          overflow: 'hidden',
          background: 'var(--surface)',
          border: '0.5px solid var(--hairline-strong)',
        }}
      >
        <img
          src={imageUrl}
          alt={`${label} still with visible pose landmarks`}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
          }}
        />

        {pose && visibleIndices.length > 0 && (
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
          >
            {SKELETON_EDGES.map(([aIdx, bIdx]) => {
              if (!visibleSet.has(aIdx) || !visibleSet.has(bIdx)) {
                return null;
              }
              const a = pose[aIdx];
              const b = pose[bIdx];
              if (!a || !b) return null;
              return (
                <g key={`${aIdx}-${bIdx}`}>
                  <line
                    x1={a.x * 1000}
                    y1={a.y * 1000}
                    x2={b.x * 1000}
                    y2={b.y * 1000}
                    stroke="rgba(0, 0, 0, 0.45)"
                    strokeWidth={11}
                    strokeLinecap="round"
                  />
                  <line
                    x1={a.x * 1000}
                    y1={a.y * 1000}
                    x2={b.x * 1000}
                    y2={b.y * 1000}
                    stroke={accentStroke}
                    strokeWidth={6}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}

            {visibleIndices.map((idx) => {
              const lm = pose[idx];
              if (!lm) return null;
              return (
                <circle
                  key={idx}
                  cx={lm.x * 1000}
                  cy={lm.y * 1000}
                  r={10}
                  fill="#ffffff"
                  stroke={accentStroke}
                  strokeWidth={5}
                />
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
};

function statusBannerPalette(status: PoseComparisonStatus): {
  bg: string;
  border: string;
  dot: string;
  headlineColor: string;
  badgeText: string;
} {
  switch (status) {
    case 'matched':
      return {
        bg: 'var(--success-bg)',
        border: 'var(--success-border)',
        dot: 'var(--success)',
        headlineColor: 'var(--success-text)',
        badgeText: 'Pose close',
      };
    case 'adjust':
      return {
        bg: 'var(--accent-soft)',
        border: 'var(--accent-border)',
        dot: 'var(--accent)',
        headlineColor: 'var(--text)',
        badgeText: 'Reference pose cue',
      };
    case 'unclear':
      return {
        bg: 'var(--warn-bg)',
        border: 'var(--warn-border)',
        dot: 'var(--warning)',
        headlineColor: 'var(--text)',
        badgeText: 'Pose cue skipped',
      };
    case 'framing-not-ready':
    case 'inactive':
    default:
      return {
        bg: 'var(--surface)',
        border: 'var(--hairline-strong)',
        dot: 'var(--text-muted)',
        headlineColor: 'var(--text)',
        badgeText: 'Inactive',
      };
  }
}

/**
 * Optional Prompt 5B "Match this pose" card.
 *
 * - Off by default; strictly secondary to camera framing (`framingComparable`).
 * - Runs MediaPipe Pose Landmarker 100% locally on stills when opted in and framing is ready.
 * - Keeps pose results completely out of the camera geometry solver.
 * - Always offers a clear "Skip pose & save photo" path.
 */
export const PoseMatchCard: React.FC<PoseMatchCardProps> = ({
  referenceUrl,
  trialUrl,
  referenceImage = null,
  trialImage = null,
  framingComparable,
  cameraCueId = null,
  onSkipPose,
  skipActionLabel = 'Skip pose & save photo',
}) => {
  const switchLabelId = useId();
  const [enabled, setEnabled] = useState(false);
  const [skippedByUser, setSkippedByUser] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<LocalPoseAnalysisOutcome | null>(null);

  const isFramingReady =
    framingComparable !== undefined
      ? framingComparable
      : cameraCueId === 'HOLD_CLOSE';

  const canRunComparison =
    enabled && !skippedByUser && isFramingReady && Boolean(referenceUrl && trialUrl);

  // Reset skipped banner if a new trial photo arrives.
  useEffect(() => {
    setSkippedByUser(false);
  }, [trialUrl]);

  useEffect(() => {
    if (!canRunComparison || !referenceUrl || !trialUrl) {
      setRunning(false);
      if (!enabled || !isFramingReady) {
        setOutcome(null);
      }
      return;
    }

    let cancelled = false;
    setRunning(true);

    analyzePoseMatchLocally({
      referenceUrl,
      trialUrl,
      framingComparable: true,
      referenceDimensions: referenceImage,
      trialDimensions: trialImage,
    })
      .then((res) => {
        if (!cancelled) {
          setOutcome(res);
          setRunning(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOutcome({
            ok: false,
            reason:
              err instanceof Error
                ? err.message
                : 'Local pose check unavailable on this device.',
            latencyMs: 0,
          });
          setRunning(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    canRunComparison,
    enabled,
    isFramingReady,
    referenceUrl,
    trialUrl,
    referenceImage,
    trialImage,
  ]);

  const handleToggle = () => {
    setSkippedByUser(false);
    setEnabled((prev) => !prev);
  };

  const handleSkip = () => {
    setEnabled(false);
    setSkippedByUser(true);
    setOutcome(null);
    onSkipPose?.();
  };

  return (
    <section
      aria-labelledby={switchLabelId}
      style={{
        background: 'var(--surface-elevated)',
        border: '0.5px solid var(--hairline-strong)',
        borderRadius: 'var(--radius-xl)',
        padding: 18,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        boxShadow: 'var(--shadow-xs)',
      }}
    >
      {/* Header & Opt-in Toggle */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              id={switchLabelId}
              style={{
                fontWeight: 600,
                fontSize: '0.94rem',
                color: 'var(--text)',
                letterSpacing: '-0.01em',
              }}
            >
              Match this pose (Optional)
            </span>
            <span className="model-chip">On-device · Single subject</span>
          </div>
          <p
            style={{
              margin: 0,
              fontSize: '0.8rem',
              lineHeight: 1.45,
              color: 'var(--text-secondary)',
            }}
          >
            For a consenting single subject after camera framing matches. Runs locally in your
            browser and never affects camera distance or zoom cues.
          </p>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-labelledby={switchLabelId}
            className={`ios-switch ${enabled ? 'is-on' : ''}`}
            onClick={handleToggle}
          >
            <span className="ios-switch-thumb" />
          </button>
        </div>
      </div>

      {/* Inactive explanation when camera framing still needs correction */}
      {!isFramingReady && (
        <div
          role="status"
          style={{
            padding: '12px 14px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--surface)',
            border: '0.5px solid var(--hairline)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <strong style={{ fontSize: '0.85rem', color: 'var(--text)' }}>
              Inactive until camera framing is close
            </strong>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {enabled
                ? 'Match this pose is armed and will check visible shoulder & arm landmarks automatically once camera framing reaches Hold Close.'
                : 'Align camera position and framing first, or skip pose matching altogether and take the photo.'}
            </span>
          </div>

          <button
            type="button"
            className="chip-btn"
            onClick={handleSkip}
            style={{ flexShrink: 0 }}
          >
            {skipActionLabel}
          </button>
        </div>
      )}

      {/* User opted out / skipped confirmation */}
      {isFramingReady && !enabled && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            paddingTop: 4,
            borderTop: '0.5px solid var(--hairline)',
          }}
        >
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            {skippedByUser
              ? 'Pose step skipped — camera framing stays primary.'
              : 'Camera framing is ready. Turn on Match this pose for an optional shoulder/elbow check, or save the photo now.'}
          </span>
          <button type="button" className="chip-btn" onClick={handleSkip}>
            {skipActionLabel}
          </button>
        </div>
      )}

      {/* Active analysis when enabled and framingComparable === true */}
      {enabled && isFramingReady && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            paddingTop: 12,
            borderTop: '0.5px solid var(--hairline)',
          }}
        >
          {running && (
            <div
              role="status"
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--surface)',
                border: '0.5px solid var(--hairline)',
                fontSize: '0.84rem',
                color: 'var(--text-secondary)',
              }}
            >
              Checking visible shoulder, elbow, and hip landmarks locally on device…
            </div>
          )}

          {!running && outcome && !outcome.ok && (
            <div
              role="status"
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--warn-bg)',
                border: '0.5px solid var(--warn-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <strong style={{ fontSize: '0.86rem', color: 'var(--warning-text)' }}>
                Pose check unavailable on this browser
              </strong>
              <p
                style={{
                  margin: 0,
                  fontSize: '0.81rem',
                  lineHeight: 1.45,
                  color: 'var(--text)',
                }}
              >
                {outcome.reason}
              </p>
            </div>
          )}

          {!running && outcome && outcome.ok && (() => {
            const { comparison } = outcome;
            const palette = statusBannerPalette(comparison.status);
            const showOverlays =
              Boolean(referenceUrl && trialUrl) &&
              (comparison.visibleReferenceIndices.length > 0 ||
                comparison.visibleTrialIndices.length > 0);

            return (
              <>
                <div
                  role="status"
                  style={{
                    padding: '14px 16px',
                    borderRadius: 'var(--radius-lg)',
                    background: palette.bg,
                    border: `0.5px solid ${palette.border}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 999,
                          background: palette.dot,
                        }}
                      />
                      {palette.badgeText}
                    </span>

                    <span className="model-chip">
                      Local MediaPipe ({outcome.delegateUsed}) · {outcome.latencyMs}ms
                    </span>
                  </div>

                  <strong
                    style={{
                      fontSize: '1.06rem',
                      fontWeight: 700,
                      letterSpacing: '-0.015em',
                      color: palette.headlineColor,
                    }}
                  >
                    {comparison.headline}
                  </strong>

                  <p
                    style={{
                      margin: 0,
                      fontSize: '0.84rem',
                      lineHeight: 1.45,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {comparison.detail}
                  </p>
                </div>

                {showOverlays && referenceUrl && trialUrl && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                      gap: 12,
                    }}
                  >
                    <PoseThumbnailOverlay
                      label="Reference pose"
                      imageUrl={referenceUrl}
                      dimensions={outcome.referenceImage}
                      pose={outcome.referencePoses[0]}
                      visibleIndices={comparison.visibleReferenceIndices}
                      accentStroke="#5ac8fa"
                    />
                    <PoseThumbnailOverlay
                      label="Trial pose"
                      imageUrl={trialUrl}
                      dimensions={outcome.trialImage}
                      pose={outcome.trialPoses[0]}
                      visibleIndices={comparison.visibleTrialIndices}
                      accentStroke={
                        comparison.status === 'matched' ? '#34c759' : '#007aff'
                      }
                    />
                  </div>
                )}
              </>
            );
          })()}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Anatomical left/right uses subject perspective · Occluded joints are skipped
            </span>

            <button type="button" className="chip-btn" onClick={handleSkip}>
              {skipActionLabel}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
