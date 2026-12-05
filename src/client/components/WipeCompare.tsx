import React, { useId, useRef, useState } from 'react';
import { validateAndNormalizeBox2d } from '../../shared/boxes';
import type { LandmarkCorrespondence, NormalizedBox } from '../../shared/types';
import type { PreparedPhoto } from '../lib/normalizeUpload';

export interface WipeCompareProps {
  reference: PreparedPhoto;
  trial: PreparedPhoto;
  trialLabel: string;
  nearLandmark?: LandmarkCorrespondence | null;
  farLandmark?: LandmarkCorrespondence | null;
  sNear?: number | null;
  sFar?: number | null;
  showAnchors: boolean;
  onToggleAnchors: () => void;
  onSaveTrial: () => void;
}

function safeBox(box: NormalizedBox | undefined | null): NormalizedBox | null {
  if (!box) return null;
  const res = validateAndNormalizeBox2d(
    [box.ymin, box.xmin, box.ymax, box.xmax],
    'Wipe overlay',
    { rejectClippedEdges: false }
  );
  return res.valid && res.box ? res.box : null;
}

export const WipeCompare: React.FC<WipeCompareProps> = ({
  reference,
  trial,
  trialLabel,
  nearLandmark,
  farLandmark,
  sNear,
  sFar,
  showAnchors,
  onToggleAnchors,
  onSaveTrial,
}) => {
  const sliderId = useId();
  const [splitPct, setSplitPct] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const safeW = reference.width > 0 ? reference.width : 4;
  const safeH = reference.height > 0 ? reference.height : 3;

  const updateFromClientX = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(0, Math.min(100, Math.round(pct))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointerIdRef.current = e.pointerId;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic event errors
    }
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
  };

  const nearRefBox = safeBox(nearLandmark?.referenceBox);
  const farRefBox = safeBox(farLandmark?.referenceBox);
  const nearTrialBox = safeBox(nearLandmark?.trialBox);
  const farTrialBox = safeBox(farLandmark?.trialBox);

  const refBoxes = [
    nearRefBox ? { role: 'near' as const, box: nearRefBox, color: '#5AC8FA' } : null,
    farRefBox ? { role: 'far' as const, box: farRefBox, color: '#FFD60A' } : null,
  ].filter((x): x is { role: 'near' | 'far'; box: NormalizedBox; color: string } => x !== null);

  const trialBoxes = [
    nearTrialBox && nearLandmark
      ? {
          role: 'near' as const,
          label: nearLandmark.label,
          scale: sNear,
          box: nearTrialBox,
          color: '#5AC8FA',
        }
      : null,
    farTrialBox && farLandmark
      ? {
          role: 'far' as const,
          label: farLandmark.label,
          scale: sFar,
          box: farTrialBox,
          color: '#FFD60A',
        }
      : null,
  ].filter(
    (
      x
    ): x is {
      role: 'near' | 'far';
      label: string;
      scale: number | null | undefined;
      box: NormalizedBox;
      color: string;
    } => x !== null
  );

  return (
    <div className="wipe-card">
      <div className="wipe-toolbar">
        <span className="wipe-toolbar-title">Slide to compare</span>
        <div className="wipe-toolbar-actions">
          {(nearLandmark || farLandmark) && (
            <button
              type="button"
              className={`chip-btn ${showAnchors ? 'chip-btn--tinted' : ''}`}
              onClick={onToggleAnchors}
              aria-pressed={showAnchors}
            >
              {showAnchors ? 'Anchors On' : 'Anchors Off'}
            </button>
          )}
          <button
            type="button"
            className="chip-btn chip-btn--primary"
            onClick={onSaveTrial}
          >
            Save Photo
          </button>
        </div>
      </div>

      <div className="viewfinder-well">
        <div
          ref={stageRef}
          className={`aspect-stage wipe-stage ${isDragging ? 'is-dragging' : ''}`}
          style={
            {
              aspectRatio: `${safeW} / ${safeH}`,
              '--stage-aspect': String(safeW / safeH),
              touchAction: 'none',
            } as React.CSSProperties
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Floating iOS corner pills */}
          <span
            className={`wipe-corner-pill wipe-corner-pill--left ${splitPct <= 16 ? 'is-hidden' : ''}`}
            aria-hidden="true"
          >
            Reference
          </span>
          <span
            className={`wipe-corner-pill wipe-corner-pill--right ${splitPct >= 84 ? 'is-hidden' : ''}`}
            aria-hidden="true"
          >
            {trialLabel}
          </span>

          {/* Base layer: Trial photo + right-clipped Trial anchor boxes */}
          <img
            src={trial.previewUrl}
            alt={`${trialLabel} photo`}
            className="stage-photo wipe-img"
            draggable={false}
          />

          {showAnchors && trialBoxes.length > 0 && (
            <div
              className="wipe-clip"
              style={{
                clipPath: `inset(0 0 0 ${splitPct}%)`,
                pointerEvents: 'none',
              }}
            >
              <svg
                className="bbox-overlay"
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {trialBoxes.map((item) => (
                  <g key={`trial-${item.role}`}>
                    <rect
                      x={item.box.xmin}
                      y={item.box.ymin}
                      width={item.box.xmax - item.box.xmin}
                      height={item.box.ymax - item.box.ymin}
                      fill={item.role === 'near' ? 'rgba(90, 200, 250, 0.08)' : 'rgba(255, 214, 10, 0.08)'}
                      stroke="rgba(0, 0, 0, 0.45)"
                      strokeWidth={4}
                      vectorEffect="non-scaling-stroke"
                      rx={10}
                    />
                    <rect
                      x={item.box.xmin}
                      y={item.box.ymin}
                      width={item.box.xmax - item.box.xmin}
                      height={item.box.ymax - item.box.ymin}
                      fill="none"
                      stroke={item.color}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      rx={10}
                    />
                  </g>
                ))}
              </svg>

              {trialBoxes.map((item) => {
                const placeAbove = item.box.ymin >= 85;
                const topPct = placeAbove
                  ? Math.max(1, item.box.ymin / 10)
                  : Math.min(93, item.box.ymax / 10 + 1);
                const leftPct = Math.min(68, Math.max(1.5, item.box.xmin / 10));
                const scaleStr =
                  typeof item.scale === 'number' && Number.isFinite(item.scale)
                    ? `${item.scale.toFixed(2)}×`
                    : '';
                return (
                  <div
                    key={`trial-pill-${item.role}`}
                    className={`bbox-pill bbox-pill--${item.role} ${
                      placeAbove ? 'bbox-pill--above' : 'bbox-pill--below'
                    }`}
                    style={{ top: `${topPct}%`, left: `${leftPct}%` }}
                  >
                    <span className="bbox-pill-dot" aria-hidden="true" />
                    <span className="bbox-pill-label">{item.label}</span>
                    {scaleStr && <span className="bbox-pill-role">{scaleStr}</span>}
                  </div>
                );
              })}
            </div>
          )}

          {/* Top clipped layer: Reference photo + left-clipped Reference anchor boxes */}
          <div
            className="wipe-clip"
            style={{
              clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
              pointerEvents: 'none',
            }}
          >
            <img
              src={reference.previewUrl}
              alt="Reference photo"
              className="stage-photo wipe-img"
              draggable={false}
            />
            {showAnchors && refBoxes.length > 0 && (
              <svg
                className="bbox-overlay"
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {refBoxes.map((item) => (
                  <rect
                    key={`ref-${item.role}`}
                    x={item.box.xmin}
                    y={item.box.ymin}
                    width={item.box.xmax - item.box.xmin}
                    height={item.box.ymax - item.box.ymin}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={2}
                    strokeDasharray="8 6"
                    vectorEffect="non-scaling-stroke"
                    rx={10}
                  />
                ))}
              </svg>
            )}
          </div>

          {/* Wipe handle */}
          <div
            className="wipe-divider"
            style={{ left: `${splitPct}%` }}
            aria-hidden="true"
          >
            <span className="wipe-handle">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="m9 18-6-6 6-6" />
                <path d="m15 6 6 6-6 6" />
              </svg>
            </span>
          </div>
        </div>
      </div>

      <div className="wipe-slider-row">
        <label htmlFor={sliderId} className="wipe-slider-label">
          Wipe ({splitPct}%)
        </label>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={100}
          value={splitPct}
          onChange={(e) => setSplitPct(Number(e.target.value))}
          className="range-input"
          aria-label="Compare reference and trial photo wipe position"
        />
      </div>
    </div>
  );
};
