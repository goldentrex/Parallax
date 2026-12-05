import React, { useRef, useState } from 'react';
import type { LandmarkCorrespondence } from '../../shared/types';
import type { PreparedPhoto } from '../lib/normalizeUpload';

interface WipeCompareProps {
  reference: PreparedPhoto;
  trial: PreparedPhoto;
  trialLabel: string;
  nearLandmark?: LandmarkCorrespondence | null;
  farLandmark?: LandmarkCorrespondence | null;
  showAnchors: boolean;
  onToggleAnchors: () => void;
  onSaveTrial: () => void;
}

export const WipeCompare: React.FC<WipeCompareProps> = ({
  reference,
  trial,
  trialLabel,
  nearLandmark,
  farLandmark,
  showAnchors,
  onToggleAnchors,
  onSaveTrial,
}) => {
  const [splitPct, setSplitPct] = useState(50);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(0, Math.min(100, Math.round(pct))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div className="wipe-card">
      <div className="wipe-toolbar">
        <div className="wipe-legend">
          <span className="wipe-pill wipe-pill--ref">Left: Reference</span>
          <span className="wipe-pill wipe-pill--trial">Right: {trialLabel}</span>
        </div>
        <div className="wipe-toolbar-actions">
          {(nearLandmark || farLandmark) && (
            <button
              type="button"
              className="chip-btn"
              onClick={onToggleAnchors}
              aria-pressed={showAnchors}
            >
              {showAnchors ? 'Hide anchors' : 'Show anchors'}
            </button>
          )}
          <button type="button" className="chip-btn chip-btn--primary" onClick={onSaveTrial}>
            Save photo
          </button>
        </div>
      </div>

      <div className="viewfinder-well">
        <div
          ref={stageRef}
          className="aspect-stage wipe-stage"
          style={{ aspectRatio: `${reference.width} / ${reference.height}` }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Base layer: Trial photo */}
          <img
            src={trial.previewUrl}
            alt={`${trialLabel} photo`}
            className="stage-photo wipe-img"
            draggable={false}
          />

          {/* Top clipped layer: Reference photo */}
          <div
            className="wipe-clip"
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
          >
            <img
              src={reference.previewUrl}
              alt="Reference photo"
              className="stage-photo wipe-img"
              draggable={false}
            />
          </div>

          {/* Optional trial anchor overlay */}
          {showAnchors && nearLandmark && farLandmark && (
            <svg
              className="bbox-overlay"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {[
                { role: 'near', box: nearLandmark.trialBox, color: '#22d3ee' },
                { role: 'far', box: farLandmark.trialBox, color: '#fbbf24' },
              ].map((item) => (
                <rect
                  key={item.role}
                  x={item.box.xmin}
                  y={item.box.ymin}
                  width={item.box.xmax - item.box.xmin}
                  height={item.box.ymax - item.box.ymin}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={3}
                  strokeDasharray="8 6"
                  vectorEffect="non-scaling-stroke"
                  rx={6}
                />
              ))}
            </svg>
          )}

          {/* Wipe handle */}
          <div
            className="wipe-divider"
            style={{ left: `${splitPct}%` }}
            aria-hidden="true"
          >
            <span className="wipe-handle">⇆</span>
          </div>
        </div>
      </div>

      <div className="wipe-slider-row">
        <label htmlFor="wipe-range" className="wipe-slider-label">
          Drag wipe ({splitPct}% Reference)
        </label>
        <input
          id="wipe-range"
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
