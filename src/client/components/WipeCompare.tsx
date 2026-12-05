import React, { useRef, useState } from 'react';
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

  const nearRefBox = safeBox(nearLandmark?.referenceBox);
  const farRefBox = safeBox(farLandmark?.referenceBox);
  const nearTrialBox = safeBox(nearLandmark?.trialBox);
  const farTrialBox = safeBox(farLandmark?.trialBox);

  const refBoxes = [
    nearRefBox ? { role: 'near' as const, box: nearRefBox, color: '#22d3ee' } : null,
    farRefBox ? { role: 'far' as const, box: farRefBox, color: '#fbbf24' } : null,
  ].filter((x): x is { role: 'near' | 'far'; box: NormalizedBox; color: string } => x !== null);

  const trialBoxes = [
    nearTrialBox && nearLandmark
      ? {
          role: 'near' as const,
          label: nearLandmark.label,
          scale: sNear,
          box: nearTrialBox,
          color: '#22d3ee',
        }
      : null,
    farTrialBox && farLandmark
      ? {
          role: 'far' as const,
          label: farLandmark.label,
          scale: sFar,
          box: farTrialBox,
          color: '#fbbf24',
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
          <button
            type="button"
            className="chip-btn chip-btn--primary"
            onClick={onSaveTrial}
          >
            Save photo
          </button>
        </div>
      </div>

      <div className="viewfinder-well">
        <div
          ref={stageRef}
          className="aspect-stage wipe-stage"
          style={{
            aspectRatio: `${reference.width} / ${reference.height}`,
            touchAction: 'none',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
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
                      fill="none"
                      stroke="#090b0e"
                      strokeWidth={5}
                      vectorEffect="non-scaling-stroke"
                      rx={6}
                    />
                    <rect
                      x={item.box.xmin}
                      y={item.box.ymin}
                      width={item.box.xmax - item.box.xmin}
                      height={item.box.ymax - item.box.ymin}
                      fill="none"
                      stroke={item.color}
                      strokeWidth={3}
                      vectorEffect="non-scaling-stroke"
                      rx={6}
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
                    ? ` · ${item.scale.toFixed(2)}×`
                    : '';
                return (
                  <div
                    key={`trial-pill-${item.role}`}
                    className={`bbox-pill bbox-pill--${item.role} ${
                      placeAbove ? 'bbox-pill--above' : 'bbox-pill--below'
                    }`}
                    style={{ top: `${topPct}%`, left: `${leftPct}%` }}
                  >
                    <span className="bbox-pill-role">
                      {item.role === 'near' ? 'NEAR' : 'FAR'}
                      {scaleStr}
                    </span>
                    <span className="bbox-pill-label">{item.label}</span>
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
                    strokeWidth={2.5}
                    strokeDasharray="8 6"
                    vectorEffect="non-scaling-stroke"
                    rx={6}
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
