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
          <p className="photo-card-subtitle">{subtitle}</p>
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
                {validOverlays.map((item) => {
                  const { ymin, xmin, ymax, xmax } = item.box;
                  const width = xmax - xmin;
                  const height = ymax - ymin;
                  const strokeColor =
                    item.role === 'near' ? '#5AC8FA' : '#FFD60A';
                  const fillColor =
                    item.role === 'near'
                      ? 'rgba(90, 200, 250, 0.1)'
                      : 'rgba(255, 214, 10, 0.1)';

                  return (
                    <g key={item.role}>
                      <rect
                        x={xmin}
                        y={ymin}
                        width={width}
                        height={height}
                        fill={fillColor}
                        stroke="rgba(0, 0, 0, 0.45)"
                        strokeWidth={4}
                        vectorEffect="non-scaling-stroke"
                        rx={10}
                      />
                      <rect
                        x={xmin}
                        y={ymin}
                        width={width}
                        height={height}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                        rx={10}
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
