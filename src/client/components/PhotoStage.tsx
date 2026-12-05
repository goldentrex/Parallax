import React, { useId } from 'react';
import type { NormalizedBox } from '../../shared/types';
import { validateAndNormalizeBox2d } from '../../shared/boxes';
import type { PreparedPhoto } from '../lib/normalizeUpload';

export interface LandmarkOverlayItem {
  role: 'near' | 'far';
  label: string;
  box: NormalizedBox;
}

interface PhotoStageProps {
  stepBadge: string;
  title: string;
  subtitle: string;
  photo: PreparedPhoto | null;
  disabled?: boolean;
  overlays: LandmarkOverlayItem[];
  onSelectFile: (file: File) => void;
}

function getSafeRenderableBox(box: NormalizedBox): NormalizedBox | null {
  const checked = validateAndNormalizeBox2d(
    [box.ymin, box.xmin, box.ymax, box.xmax],
    'Client overlay',
    { rejectClippedEdges: false }
  );
  return checked.valid && checked.box ? checked.box : null;
}

export const PhotoStage: React.FC<PhotoStageProps> = ({
  stepBadge,
  title,
  subtitle,
  photo,
  disabled = false,
  overlays,
  onSelectFile,
}) => {
  const inputId = useId();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = '';
  };

  const validOverlays = overlays
    .map((item) => {
      const safeBox = getSafeRenderableBox(item.box);
      return safeBox ? { ...item, box: safeBox } : null;
    })
    .filter((item): item is LandmarkOverlayItem => item !== null);

  return (
    <section className="photo-card" aria-labelledby={`${inputId}-heading`}>
      <div className="photo-card-header">
        <div>
          <span className="step-badge">{stepBadge}</span>
          <h2 id={`${inputId}-heading`} className="photo-card-title">
            {title}
          </h2>
          {!photo && subtitle && <p className="photo-card-subtitle">{subtitle}</p>}
        </div>

        <label
          htmlFor={inputId}
          className={`file-trigger-btn ${disabled ? 'is-disabled' : ''}`}
        >
          {photo ? 'Replace' : 'Choose photo'}
        </label>
        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleChange}
          disabled={disabled}
          className="sr-only-input"
        />
      </div>

      <div className="viewfinder-well">
        {photo ? (
          <div
            className="aspect-stage"
            style={
              {
                aspectRatio: `${photo.width > 0 ? photo.width : 4} / ${photo.height > 0 ? photo.height : 3}`,
                '--stage-aspect': String(
                  (photo.width > 0 ? photo.width : 4) /
                    (photo.height > 0 ? photo.height : 3)
                ),
              } as React.CSSProperties
            }
          >
            <img
              src={photo.previewUrl}
              alt={`${title} preview`}
              className="stage-photo"
              draggable={false}
            />
            {validOverlays.length > 0 && (
              <svg
                className="bbox-overlay"
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                aria-label={`${title} landmark bounding boxes`}
              >
                {/* Optical parallax depth-separation baseline between near and far anchors */}
                {(() => {
                  const nearItem = validOverlays.find((o) => o.role === 'near');
                  const farItem = validOverlays.find((o) => o.role === 'far');
                  if (!nearItem || !farItem) return null;
                  const nx = (nearItem.box.xmin + nearItem.box.xmax) / 2;
                  const ny = (nearItem.box.ymin + nearItem.box.ymax) / 2;
                  const fx = (farItem.box.xmin + farItem.box.xmax) / 2;
                  const fy = (farItem.box.ymin + farItem.box.ymax) / 2;
                  const mx = (nx + fx) / 2;
                  const my = (ny + fy) / 2;
                  return (
                    <g aria-hidden="true">
                      <line
                        x1={nx}
                        y1={ny}
                        x2={fx}
                        y2={fy}
                        stroke="rgba(0, 0, 0, 0.5)"
                        strokeWidth={4}
                        strokeDasharray="8 6"
                        vectorEffect="non-scaling-stroke"
                      />
                      <line
                        x1={nx}
                        y1={ny}
                        x2={fx}
                        y2={fy}
                        stroke="rgba(255, 255, 255, 0.92)"
                        strokeWidth={1.75}
                        strokeDasharray="8 6"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={mx}
                        cy={my}
                        r={6}
                        fill="#1d1d1f"
                        stroke="#ffffff"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })()}

                {validOverlays.map((item) => {
                  const { ymin, xmin, ymax, xmax } = item.box;
                  const width = xmax - xmin;
                  const height = ymax - ymin;
                  const cx = (xmin + xmax) / 2;
                  const cy = (ymin + ymax) / 2;
                  const arm = Math.max(18, Math.min(48, Math.min(width, height) * 0.24));
                  const strokeColor =
                    item.role === 'near' ? '#5AC8FA' : '#FFD60A';
                  const fillColor =
                    item.role === 'near'
                      ? 'rgba(90, 200, 250, 0.10)'
                      : 'rgba(255, 214, 10, 0.10)';
                  const bracketsPath = [
                    `M ${xmin} ${ymin + arm} L ${xmin} ${ymin} L ${xmin + arm} ${ymin}`,
                    `M ${xmax - arm} ${ymin} L ${xmax} ${ymin} L ${xmax} ${ymin + arm}`,
                    `M ${xmin} ${ymax - arm} L ${xmin} ${ymax} L ${xmin + arm} ${ymax}`,
                    `M ${xmax - arm} ${ymax} L ${xmax} ${ymax} L ${xmax} ${ymax - arm}`,
                  ].join(' ');

                  return (
                    <g key={item.role}>
                      <rect
                        x={xmin}
                        y={ymin}
                        width={width}
                        height={height}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeOpacity={0.35}
                        strokeWidth={1.25}
                        vectorEffect="non-scaling-stroke"
                        rx={8}
                      />
                      <path
                        d={bracketsPath}
                        fill="none"
                        stroke="rgba(0, 0, 0, 0.55)"
                        strokeWidth={5.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        d={bracketsPath}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={5}
                        fill={strokeColor}
                        stroke="rgba(0, 0, 0, 0.65)"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })}
              </svg>
            )}

            {validOverlays.map((item) => {
              const { ymin, xmin, ymax } = item.box;
              const placeAbove = ymin >= 85;
              const topPct = placeAbove
                ? Math.max(1, ymin / 10)
                : Math.min(93, ymax / 10 + 1);
              const leftPct = Math.min(72, Math.max(1.5, xmin / 10));

              return (
                <div
                  key={`${item.role}-tag`}
                  className={`bbox-pill bbox-pill--${item.role} ${
                    placeAbove ? 'bbox-pill--above' : 'bbox-pill--below'
                  }`}
                  style={{
                    top: `${topPct}%`,
                    left: `${leftPct}%`,
                  }}
                >
                  <span className="bbox-pill-dot" aria-hidden="true" />
                  <span className="bbox-pill-label">{item.label}</span>
                  <span className="bbox-pill-role">
                    {item.role === 'near' ? 'NEAR' : 'FAR'}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <label
            htmlFor={inputId}
            className={`empty-dropzone ${disabled ? 'is-disabled' : ''}`}
          >
            <span className="reticle-corner reticle-tl" aria-hidden="true" />
            <span className="reticle-corner reticle-tr" aria-hidden="true" />
            <span className="reticle-corner reticle-bl" aria-hidden="true" />
            <span className="reticle-corner reticle-br" aria-hidden="true" />
            <span className="dropzone-icon" aria-hidden="true">
              +
            </span>
            <span className="dropzone-cta">Tap to select {title.toLowerCase()}</span>
            <span className="dropzone-hint">JPEG, PNG, or WebP · Max 10 MB</span>
          </label>
        )}
      </div>

      {photo && (
        <div className="photo-meta-bar">
          <span className="photo-meta-name" title={photo.name}>
            {photo.name}
          </span>
          <span className="photo-meta-dims">
            {photo.width} × {photo.height}px · Upright normalized
          </span>
        </div>
      )}
    </section>
  );
};
