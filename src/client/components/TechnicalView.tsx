import React from 'react';
import type {
  CompareSuccessResponse,
  NormalizedBox,
} from '../../shared/types';
import { DEFAULT_GEOMETRY_THRESHOLDS } from '../../shared/geometry';
import { validateAndNormalizeBox2d } from '../../shared/boxes';
import type { CalibratedAxialResult } from '../../shared/calibration';
import type { PreparedPhoto } from '../lib/normalizeUpload';
import type { VoicePlayerState } from '../lib/voicePlayer';

export interface TechnicalViewProps {
  referencePhoto: PreparedPhoto;
  trialPhoto: PreparedPhoto;
  trialLabel: string;
  result: CompareSuccessResponse | null;
  voiceState: VoicePlayerState;
  calibratedResult: CalibratedAxialResult | null;
}

interface AnchorOverlay {
  role: 'near' | 'far';
  label: string;
  box: NormalizedBox;
}

function getSafeBox(box: NormalizedBox | undefined | null): NormalizedBox | null {
  if (!box) return null;
  const checked = validateAndNormalizeBox2d(
    [box.ymin, box.xmin, box.ymax, box.xmax],
    'TechnicalView overlay',
    { rejectClippedEdges: false }
  );
  return checked.valid && checked.box ? checked.box : null;
}

function formatBoxCoords(box: NormalizedBox | null): string {
  if (!box) return '[—, —, —, —]';
  return `[${Math.round(box.ymin)}, ${Math.round(box.xmin)}, ${Math.round(box.ymax)}, ${Math.round(box.xmax)}]`;
}

function formatSigned(val: number, decimals = 2): string {
  const prefix = val > 0 ? '+' : '';
  return `${prefix}${val.toFixed(decimals)}`;
}

function formatPctDelta(scale: number): string {
  const pct = (scale - 1) * 100;
  const prefix = pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(1)}%`;
}

function getVoiceStatusBadge(voice: VoicePlayerState): {
  label: string;
  tone: 'live' | 'warn' | 'muted';
} {
  if (voice.status === 'playing') return { label: 'PLAYING', tone: 'live' };
  if (voice.status === 'loading') return { label: 'SYNTH', tone: 'live' };
  if (voice.status === 'error') return { label: 'ERROR', tone: 'warn' };
  if (voice.status === 'tap-to-play') return { label: 'TAP TO PLAY', tone: 'warn' };
  if (!voice.enabled) return { label: 'STANDBY', tone: 'muted' };
  if (voice.muted) return { label: 'MUTED', tone: 'muted' };
  return { label: 'ARMED', tone: 'live' };
}

interface AnchorFrameProps {
  tag: string;
  photo: PreparedPhoto;
  dims: { width: number; height: number };
  near: AnchorOverlay | null;
  far: AnchorOverlay | null;
}

const AnchorFrame: React.FC<AnchorFrameProps> = ({
  tag,
  photo,
  dims,
  near,
  far,
}) => {
  const overlays = [near, far].filter((x): x is AnchorOverlay => x !== null);

  return (
    <div className="tech-frame-card">
      <div className="tech-frame-header">
        <span className="tech-frame-tag">{tag}</span>
        <span className="tech-mono-muted">
          {dims.width}×{dims.height}
        </span>
      </div>

      <div className="tech-frame-well">
        <div
          className="tech-aspect-stage"
          style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
        >
          <img
            src={photo.previewUrl}
            alt={`${tag} technical frame`}
            className="tech-frame-img"
            draggable={false}
          />
          {overlays.length > 0 && (
            <svg
              className="bbox-overlay"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-label={`${tag} validated bounding boxes and centroids`}
            >
              {overlays.map((item) => {
                const { ymin, xmin, ymax, xmax } = item.box;
                const w = xmax - xmin;
                const h = ymax - ymin;
                const cx = (xmin + xmax) / 2;
                const cy = (ymin + ymax) / 2;
                const color = item.role === 'near' ? '#22d3ee' : '#fbbf24';
                const fill =
                  item.role === 'near'
                    ? 'rgba(34, 211, 238, 0.12)'
                    : 'rgba(251, 191, 36, 0.12)';
                const arm = Math.max(18, Math.min(34, Math.min(w, h) * 0.25));

                return (
                  <g key={item.role}>
                    {/* Dark contrast outline */}
                    <rect
                      x={xmin}
                      y={ymin}
                      width={w}
                      height={h}
                      fill={fill}
                      stroke="#05070a"
                      strokeWidth={5}
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Primary role stroke */}
                    <rect
                      x={xmin}
                      y={ymin}
                      width={w}
                      height={h}
                      fill="none"
                      stroke={color}
                      strokeWidth={2.5}
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Centroid crosshair */}
                    <line
                      x1={cx - arm}
                      y1={cy}
                      x2={cx + arm}
                      y2={cy}
                      stroke="#05070a"
                      strokeWidth={4}
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={cx}
                      y1={cy - arm}
                      x2={cx}
                      y2={cy + arm}
                      stroke="#05070a"
                      strokeWidth={4}
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={cx - arm}
                      y1={cy}
                      x2={cx + arm}
                      y2={cy}
                      stroke={color}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={cx}
                      y1={cy - arm}
                      x2={cx}
                      y2={cy + arm}
                      stroke={color}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={6}
                      fill={color}
                      stroke="#05070a"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      {/* Compact coordinate readout table */}
      <div className="tech-coords-list">
        <div className="tech-coord-row">
          <span className="tech-dot tech-dot--near" aria-hidden="true" />
          <span className="tech-coord-role tech-text-near">NEAR</span>
          <span className="tech-coord-label" title={near?.label ?? '—'}>
            {near?.label ?? '—'}
          </span>
          <code className="tech-coord-vals">{formatBoxCoords(near?.box ?? null)}</code>
        </div>
        <div className="tech-coord-row">
          <span className="tech-dot tech-dot--far" aria-hidden="true" />
          <span className="tech-coord-role tech-text-far">FAR</span>
          <span className="tech-coord-label" title={far?.label ?? '—'}>
            {far?.label ?? '—'}
          </span>
          <code className="tech-coord-vals">{formatBoxCoords(far?.box ?? null)}</code>
        </div>
      </div>
    </div>
  );
};

export const TechnicalView: React.FC<TechnicalViewProps> = ({
  referencePhoto,
  trialPhoto,
  trialLabel,
  result,
  voiceState,
  calibratedResult,
}) => {
  const guidance = result?.guidance ?? null;
  const measurements = guidance?.measurements ?? null;
  const thresholds = guidance?.thresholdsUsed ?? DEFAULT_GEOMETRY_THRESHOLDS;

  const sNear = measurements?.sNear ?? null;
  const sFar = measurements?.sFar ?? null;
  const parallaxRatio = measurements?.parallaxRatio ?? null;
  const meanScale = measurements?.meanScale ?? null;
  const nearMeas = measurements?.near ?? null;
  const farMeas = measurements?.far ?? null;

  const refNearBox = getSafeBox(result?.nearLandmark?.referenceBox);
  const trialNearBox = getSafeBox(result?.nearLandmark?.trialBox);
  const refFarBox = getSafeBox(result?.farLandmark?.referenceBox);
  const trialFarBox = getSafeBox(result?.farLandmark?.trialBox);

  const refNearOverlay: AnchorOverlay | null =
    refNearBox && result?.nearLandmark
      ? { role: 'near', label: result.nearLandmark.label, box: refNearBox }
      : null;
  const trialNearOverlay: AnchorOverlay | null =
    trialNearBox && result?.nearLandmark
      ? { role: 'near', label: result.nearLandmark.label, box: trialNearBox }
      : null;
  const refFarOverlay: AnchorOverlay | null =
    refFarBox && result?.farLandmark
      ? { role: 'far', label: result.farLandmark.label, box: refFarBox }
      : null;
  const trialFarOverlay: AnchorOverlay | null =
    trialFarBox && result?.farLandmark
      ? { role: 'far', label: result.farLandmark.label, box: trialFarBox }
      : null;

  // --- Scale Bar Geometry (symmetric log around 1.00×) ---
  const logNear = sNear !== null && sNear > 0 ? Math.log(sNear) : null;
  const logFar = sFar !== null && sFar > 0 ? Math.log(sFar) : null;
  const maxScaleLog = Math.max(
    0.42,
    Math.abs(logNear ?? 0) * 1.2,
    Math.abs(logFar ?? 0) * 1.2
  );

  const computeBarStyle = (logVal: number | null): React.CSSProperties => {
    if (logVal === null) return { left: '50%', width: '0%' };
    const norm = Math.max(-1, Math.min(1, logVal / maxScaleLog));
    const widthPct = Math.abs(norm) * 50;
    const leftPct = norm >= 0 ? 50 : 50 - widthPct;
    return { left: `${leftPct}%`, width: `${widthPct}%` };
  };

  // --- Parallax Divergence Gauge ---
  const logParallax =
    parallaxRatio !== null && parallaxRatio > 0 ? Math.log(parallaxRatio) : null;
  const tau = thresholds.parallaxLogThreshold;
  const maxParallaxLog = Math.max(tau * 3.2, Math.abs(logParallax ?? 0) * 1.25);
  const deadbandHalfPct = Math.min(45, (tau / maxParallaxLog) * 50);
  const parallaxMarkerPct =
    logParallax !== null
      ? 50 + Math.max(-1, Math.min(1, logParallax / maxParallaxLog)) * 50
      : null;

  const parallaxRegime =
    logParallax === null
      ? { label: 'NO SIGNAL', tone: 'muted' as const }
      : logParallax < -tau
        ? { label: 'WALK CLOSER', tone: 'near' as const }
        : logParallax > tau
          ? { label: 'WALK BACK', tone: 'far' as const }
          : { label: 'ZOOM DEADBAND', tone: 'ok' as const };

  // --- Centroid Shift Reticle ---
  const maxObservedShift = Math.max(
    Math.abs(nearMeas?.dx ?? 0),
    Math.abs(nearMeas?.dy ?? 0),
    Math.abs(farMeas?.dx ?? 0),
    Math.abs(farMeas?.dy ?? 0)
  );
  const reticleRange = Math.max(
    0.18,
    thresholds.maxCenterOffsetForClose * 2.2,
    maxObservedShift * 1.25
  );
  const deadbandRadiusSvg = (thresholds.maxCenterOffsetForClose / reticleRange) * 86;

  const projectPoint = (dx: number, dy: number) => ({
    x: Math.max(-88, Math.min(88, (dx / reticleRange) * 86)),
    y: Math.max(-88, Math.min(88, (dy / reticleRange) * 86)),
  });

  const nearPt = nearMeas ? projectPoint(nearMeas.dx, nearMeas.dy) : null;
  const farPt = farMeas ? projectPoint(farMeas.dx, farMeas.dy) : null;

  const voiceBadge = getVoiceStatusBadge(voiceState);
  const voiceModel = voiceState.lastModel ?? 'gemini-3.8-flash-lite-tts';

  const refDims = result?.referenceImage ?? {
    width: referencePhoto.width,
    height: referencePhoto.height,
  };
  const trialDims = result?.trialImage ?? {
    width: trialPhoto.width,
    height: trialPhoto.height,
  };

  return (
    <section
      className="tech-view"
      aria-label="Technical geometry and pipeline inspector"
    >
      {/* 3. Solver & Pipeline Status Strip */}
      <div className="tech-status-strip">
        <div className="tech-chip tech-chip--vision">
          <span className="tech-chip-k">VISION</span>
          <span className="tech-chip-v">
            {result?.model ?? '—'}
          </span>
          {result?.backend && (
            <span className="tech-chip-sub">{result.backend.toUpperCase()}</span>
          )}
        </div>

        <div className="tech-chip">
          <span className="tech-chip-k">FRAMES</span>
          <span className="tech-chip-v">
            {refDims.width}×{refDims.height} → {trialDims.width}×{trialDims.height}
          </span>
        </div>

        <div className="tech-chip tech-chip--privacy">
          <span className="tech-chip-v">EXIF stripped · RAM only</span>
        </div>

        {guidance && (
          <div className={`tech-chip tech-chip--sev-${guidance.severity}`}>
            <span className="tech-chip-k">CUE</span>
            <span className="tech-chip-v">{guidance.cueId}</span>
            <span className="tech-chip-sub">{guidance.severity.toUpperCase()}</span>
            {guidance.manuallyConfirmed && (
              <span className="tech-chip-manual">MANUAL</span>
            )}
          </div>
        )}

        <div className={`tech-chip tech-chip--voice-${voiceBadge.tone}`}>
          <span className="tech-chip-k">TTS</span>
          <span className="tech-chip-v">{voiceModel}</span>
          <span className="tech-chip-sub">
            {voiceBadge.label}
            {voiceState.lastLatencyMs !== null ? ` · ${voiceState.lastLatencyMs}ms` : ''}
          </span>
        </div>

        {calibratedResult && (
          <div
            className={`tech-chip ${
              calibratedResult.stable && !calibratedResult.fallbackToQualitative
                ? 'tech-chip--cal-ok'
                : 'tech-chip--cal-warn'
            }`}
          >
            <span className="tech-chip-k">CALIBRATED</span>
            <span className="tech-chip-v">
              d={calibratedResult.displacementMeters !== null
                ? `${formatSigned(calibratedResult.displacementMeters, 2)}m`
                : '—'}
              {' · '}
              q={calibratedResult.effectiveZoomRatioQ !== null
                ? `${calibratedResult.effectiveZoomRatioQ.toFixed(2)}×`
                : '—'}
            </span>
            <span className="tech-chip-sub">
              {calibratedResult.stable && !calibratedResult.fallbackToQualitative
                ? 'STABLE'
                : 'FALLBACK'}
            </span>
          </div>
        )}
      </div>

      {/* 1. Dual-Depth Anchor Visual */}
      <div className="tech-frames-grid">
        <AnchorFrame
          tag="REF · LOCKED"
          photo={referencePhoto}
          dims={refDims}
          near={refNearOverlay}
          far={refFarOverlay}
        />
        <AnchorFrame
          tag={`TRIAL · ${trialLabel.toUpperCase()}`}
          photo={trialPhoto}
          dims={trialDims}
          near={trialNearOverlay}
          far={trialFarOverlay}
        />
      </div>

      {/* 2. Parallax vs. Zoom Telemetry */}
      <div className="tech-telemetry-grid">
        {/* Instrument A: S_near & S_far scale bars */}
        <div className="tech-instrument">
          <div className="tech-inst-header">
            <span className="tech-inst-title">SCALE RATIOS</span>
            {meanScale !== null && (
              <span className="tech-inst-badge">
                S_mean {meanScale.toFixed(2)}×
              </span>
            )}
          </div>

          <div className="tech-bars-stack">
            {/* Near bar */}
            <div className="tech-bar-row">
              <div className="tech-bar-meta">
                <span className="tech-text-near tech-bar-name">S_near</span>
                <span className="tech-bar-val">
                  {sNear !== null ? (
                    <>
                      <strong>{sNear.toFixed(3)}×</strong>
                      <span className="tech-bar-delta">{formatPctDelta(sNear)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="tech-bar-track">
                <span className="tech-bar-refline" aria-hidden="true" />
                <span
                  className="tech-bar-fill tech-bar-fill--near"
                  style={computeBarStyle(logNear)}
                />
              </div>
            </div>

            {/* Far bar */}
            <div className="tech-bar-row">
              <div className="tech-bar-meta">
                <span className="tech-text-far tech-bar-name">S_far</span>
                <span className="tech-bar-val">
                  {sFar !== null ? (
                    <>
                      <strong>{sFar.toFixed(3)}×</strong>
                      <span className="tech-bar-delta">{formatPctDelta(sFar)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="tech-bar-track">
                <span className="tech-bar-refline" aria-hidden="true" />
                <span
                  className="tech-bar-fill tech-bar-fill--far"
                  style={computeBarStyle(logFar)}
                />
              </div>
            </div>
          </div>

          <div className="tech-axis-labels">
            <span>{Math.exp(-maxScaleLog).toFixed(2)}×</span>
            <span className="tech-axis-center">1.00×</span>
            <span>{Math.exp(maxScaleLog).toFixed(2)}×</span>
          </div>
        </div>

        {/* Instrument B: Parallax Divergence P = S_near / S_far */}
        <div className="tech-instrument">
          <div className="tech-inst-header">
            <span className="tech-inst-title">PARALLAX · S_near / S_far</span>
            <span className={`tech-regime-badge tech-regime-badge--${parallaxRegime.tone}`}>
              {parallaxRegime.label}
            </span>
          </div>

          <div className="tech-big-metric">
            <span className="tech-big-num">
              {parallaxRatio !== null ? `${parallaxRatio.toFixed(3)}×` : '—'}
            </span>
            <span className="tech-big-sub">
              {logParallax !== null ? `ln(P) ${formatSigned(logParallax, 3)}` : 'ln(P) —'}
            </span>
          </div>

          <div className="tech-divergence-gauge">
            <div className="tech-div-zones">
              <span className="tech-div-zone-label">◀ CLOSER</span>
              <span className="tech-div-zone-label tech-div-zone-center">ZOOM DEADBAND</span>
              <span className="tech-div-zone-label">BACK ▶</span>
            </div>
            <div className="tech-div-track">
              {/* Shaded deadband */}
              <span
                className="tech-div-deadband"
                style={{
                  left: `${50 - deadbandHalfPct}%`,
                  width: `${deadbandHalfPct * 2}%`,
                }}
              />
              {/* 1.00× center tick */}
              <span className="tech-bar-refline" aria-hidden="true" />
              {/* Live marker */}
              {parallaxMarkerPct !== null && (
                <span
                  className={`tech-div-marker tech-div-marker--${parallaxRegime.tone}`}
                  style={{ left: `${parallaxMarkerPct}%` }}
                />
              )}
            </div>
            <div className="tech-axis-labels">
              <span>{Math.exp(-tau).toFixed(2)}×</span>
              <span className="tech-axis-center">τ = ±{tau.toFixed(3)}</span>
              <span>{Math.exp(tau).toFixed(2)}×</span>
            </div>
          </div>
        </div>

        {/* Instrument C: Centroid Shift (Δx, Δy) Reticle */}
        <div className="tech-instrument tech-instrument--reticle">
          <div className="tech-inst-header">
            <span className="tech-inst-title">CENTROID SHIFT (Δx, Δy)</span>
            <span className="tech-inst-badge">±{(reticleRange * 100).toFixed(0)}%</span>
          </div>

          <div className="tech-reticle-body">
            <svg
              className="tech-reticle-svg"
              viewBox="-100 -100 200 200"
              aria-label="Centroid shift vector reticle"
            >
              {/* Concentric rings */}
              <circle cx={0} cy={0} r={86} className="tech-reticle-ring" />
              <circle cx={0} cy={0} r={43} className="tech-reticle-ring" />
              {/* Deadband ring */}
              <circle
                cx={0}
                cy={0}
                r={deadbandRadiusSvg}
                className="tech-reticle-deadband"
              />
              {/* Crosshairs */}
              <line x1={-90} y1={0} x2={90} y2={0} className="tech-reticle-axis" />
              <line x1={0} y1={-90} x2={0} y2={90} className="tech-reticle-axis" />

              {/* Origin dot */}
              <circle cx={0} cy={0} r={2.5} fill="#64748b" />

              {/* FAR vector */}
              {farPt && (
                <g>
                  <line
                    x1={0}
                    y1={0}
                    x2={farPt.x}
                    y2={farPt.y}
                    stroke="#fbbf24"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                  <circle
                    cx={farPt.x}
                    cy={farPt.y}
                    r={6}
                    fill="#fbbf24"
                    stroke="#05070a"
                    strokeWidth={2}
                  />
                </g>
              )}

              {/* NEAR vector */}
              {nearPt && (
                <g>
                  <line
                    x1={0}
                    y1={0}
                    x2={nearPt.x}
                    y2={nearPt.y}
                    stroke="#22d3ee"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                  <circle
                    cx={nearPt.x}
                    cy={nearPt.y}
                    r={6}
                    fill="#22d3ee"
                    stroke="#05070a"
                    strokeWidth={2}
                  />
                </g>
              )}
            </svg>

            <div className="tech-reticle-readout">
              <div className="tech-reticle-row">
                <span className="tech-dot tech-dot--near" aria-hidden="true" />
                <span className="tech-text-near">NEAR</span>
                <code>
                  {nearMeas
                    ? `(${formatSigned(nearMeas.dx, 2)}, ${formatSigned(nearMeas.dy, 2)})`
                    : '(—, —)'}
                </code>
                {nearMeas && (
                  <span className="tech-mono-muted">IoU {nearMeas.iou.toFixed(2)}</span>
                )}
              </div>
              <div className="tech-reticle-row">
                <span className="tech-dot tech-dot--far" aria-hidden="true" />
                <span className="tech-text-far">FAR</span>
                <code>
                  {farMeas
                    ? `(${formatSigned(farMeas.dx, 2)}, ${formatSigned(farMeas.dy, 2)})`
                    : '(—, —)'}
                </code>
                {farMeas && (
                  <span className="tech-mono-muted">IoU {farMeas.iou.toFixed(2)}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
