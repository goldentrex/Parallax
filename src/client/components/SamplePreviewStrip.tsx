import React from 'react';

export type DemoScenarioId = 'stepped-back' | 'too-close' | 'aligned';

interface Box01k {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

interface ScenarioVisualConfig {
  id: DemoScenarioId;
  tabLabel: string;
  trialFocal: string;
  cueLabel: string;
  cueTone: 'adjust' | 'aligned';
  arrowPath: string;
  nearBox: Box01k;
  farBox: Box01k;
}

const REF_NEAR: Box01k = { xmin: 668, ymin: 338, xmax: 975, ymax: 612 };
const REF_FAR: Box01k = { xmin: 552, ymin: 184, xmax: 605, ymax: 215 };

const SCENARIOS: Record<DemoScenarioId, ScenarioVisualConfig> = {
  'stepped-back': {
    id: 'stepped-back',
    tabLabel: 'Stepped back',
    trialFocal: '31mm',
    cueLabel: 'Move closer · widen',
    cueTone: 'adjust',
    arrowPath: 'M12 19V5m0 0-5 5m5-5 5 5',
    nearBox: { xmin: 576, ymin: 316, xmax: 878, ymax: 600 },
    farBox: { xmin: 490, ymin: 134, xmax: 545, ymax: 165 },
  },
  'too-close': {
    id: 'too-close',
    tabLabel: 'Too close',
    trialFocal: '31mm',
    cueLabel: 'Step back',
    cueTone: 'adjust',
    arrowPath: 'M12 5v14m0 0-5-5m5 5 5-5',
    nearBox: { xmin: 715, ymin: 288, xmax: 992, ymax: 652 },
    farBox: { xmin: 625, ymin: 95, xmax: 686, ymax: 130 },
  },
  aligned: {
    id: 'aligned',
    tabLabel: 'Aligned',
    trialFocal: '24mm',
    cueLabel: 'Hold there',
    cueTone: 'aligned',
    arrowPath: 'M5 13l4 4L19 7',
    nearBox: { xmin: 635, ymin: 325, xmax: 938, ymax: 615 },
    farBox: { xmin: 572, ymin: 169, xmax: 622, ymax: 198 },
  },
};

function cornerBracketsPath(box: Box01k): string {
  const w = box.xmax - box.xmin;
  const h = box.ymax - box.ymin;
  const arm = Math.max(24, Math.min(58, Math.min(w, h) * 0.28));
  return [
    `M ${box.xmin} ${box.ymin + arm} L ${box.xmin} ${box.ymin} L ${box.xmin + arm} ${box.ymin}`,
    `M ${box.xmax - arm} ${box.ymin} L ${box.xmax} ${box.ymin} L ${box.xmax} ${box.ymin + arm}`,
    `M ${box.xmin} ${box.ymax - arm} L ${box.xmin} ${box.ymax} L ${box.xmin + arm} ${box.ymax}`,
    `M ${box.xmax - arm} ${box.ymax} L ${box.xmax} ${box.ymax} L ${box.xmax} ${box.ymax - arm}`,
  ].join(' ');
}

function OpticalAnchorSvg({
  near,
  far,
}: {
  near: Box01k;
  far: Box01k;
}) {
  const nx = (near.xmin + near.xmax) / 2;
  const ny = (near.ymin + near.ymax) / 2;
  const fx = (far.xmin + far.xmax) / 2;
  const fy = (far.ymin + far.ymax) / 2;
  const mx = (nx + fx) / 2;
  const my = (ny + fy) / 2;
  const nearPath = cornerBracketsPath(near);
  const farPath = cornerBracketsPath(far);

  return (
    <svg
      className="sample-preview-svg"
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {/* Dashed parallax baseline */}
      <line
        x1={nx}
        y1={ny}
        x2={fx}
        y2={fy}
        stroke="rgba(0,0,0,0.55)"
        strokeWidth={4}
        strokeDasharray="10 8"
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={nx}
        y1={ny}
        x2={fx}
        y2={fy}
        stroke="rgba(255,255,255,0.92)"
        strokeWidth={1.75}
        strokeDasharray="10 8"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={mx}
        cy={my}
        r={5}
        fill="#1d1d1f"
        stroke="#ffffff"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />

      {/* Near anchor (cyan) */}
      <rect
        x={near.xmin}
        y={near.ymin}
        width={near.xmax - near.xmin}
        height={near.ymax - near.ymin}
        fill="rgba(90, 200, 250, 0.12)"
        rx={12}
      />
      <path
        d={nearPath}
        fill="none"
        stroke="rgba(0,0,0,0.6)"
        strokeWidth={5.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={nearPath}
        fill="none"
        stroke="#5AC8FA"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={nx}
        cy={ny}
        r={4.5}
        fill="#5AC8FA"
        stroke="rgba(0,0,0,0.65)"
        strokeWidth={1.75}
        vectorEffect="non-scaling-stroke"
      />

      {/* Far anchor (amber) */}
      <rect
        x={far.xmin}
        y={far.ymin}
        width={far.xmax - far.xmin}
        height={far.ymax - far.ymin}
        fill="rgba(255, 214, 10, 0.16)"
        rx={10}
      />
      <path
        d={farPath}
        fill="none"
        stroke="rgba(0,0,0,0.6)"
        strokeWidth={5.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={farPath}
        fill="none"
        stroke="#FFD60A"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={fx}
        cy={fy}
        r={4.5}
        fill="#FFD60A"
        stroke="rgba(0,0,0,0.65)"
        strokeWidth={1.75}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

interface SamplePreviewStripProps {
  scenario: DemoScenarioId;
  disabled: boolean;
  loading: boolean;
  onSelectScenario: (id: DemoScenarioId) => void;
  onRunSample: (id: DemoScenarioId) => void;
}

export const SamplePreviewStrip: React.FC<SamplePreviewStripProps> = ({
  scenario,
  disabled,
  loading,
  onSelectScenario,
  onRunSample,
}) => {
  const active = SCENARIOS[scenario];

  return (
    <div className="sample-visual-card">
      <div className="sample-visual-top">
        <div
          className="segmented-control"
          role="radiogroup"
          aria-label="Real demo pair"
        >
          {(['stepped-back', 'too-close', 'aligned'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={scenario === id}
              className={`segmented-item ${scenario === id ? 'is-selected' : ''}`}
              disabled={disabled}
              onClick={() => onSelectScenario(id)}
            >
              {SCENARIOS[id].tabLabel}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="chip-btn chip-btn--primary"
          disabled={disabled}
          onClick={() => onRunSample(scenario)}
        >
          {loading ? 'Running…' : 'Compare'}
        </button>
      </div>

      <button
        type="button"
        className="sample-visual-pair"
        disabled={disabled}
        onClick={() => onRunSample(scenario)}
        aria-label={`Compare real photo pair: ${active.tabLabel}`}
      >
        <div className="sample-thumb-frame">
          <img
            src="/api/sample/reference"
            alt="Reference 24mm"
            className="sample-thumb-img"
            loading="eager"
            draggable={false}
          />
          <OpticalAnchorSvg near={REF_NEAR} far={REF_FAR} />
          <span className="sample-hud-pill sample-hud-pill--tl">
            REF · 24mm
          </span>
          <span className="sample-hud-legend">
            <i className="hud-dot hud-dot--near" />
            <i className="hud-dot hud-dot--far" />
          </span>
        </div>

        <div className="sample-thumb-frame">
          <img
            src={`/api/sample/trial?scenario=${encodeURIComponent(scenario)}`}
            alt={`Trial ${active.tabLabel}`}
            className="sample-thumb-img"
            loading="eager"
            draggable={false}
          />
          <OpticalAnchorSvg near={active.nearBox} far={active.farBox} />
          <span className="sample-hud-pill sample-hud-pill--tl">
            TRIAL · {active.trialFocal}
          </span>
          <span
            className={`sample-hud-cue sample-hud-cue--${active.cueTone}`}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={active.arrowPath} />
            </svg>
            {active.cueLabel}
          </span>
        </div>
      </button>
    </div>
  );
};
