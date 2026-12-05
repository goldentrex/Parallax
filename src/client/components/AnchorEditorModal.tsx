import React, { useEffect, useId, useRef, useState } from 'react';
import type { LandmarkCorrespondence, NormalizedBox } from '../../shared/types';
import {
  isAllowedStaticAnchorLabel,
  validateAndNormalizeBox2d,
} from '../../shared/boxes';

export interface AnchorEditorModalProps {
  open: boolean;
  reference: { previewUrl: string; width: number; height: number };
  trial: { previewUrl: string; width: number; height: number };
  initialNear: LandmarkCorrespondence | null;
  initialFar: LandmarkCorrespondence | null;
  onCancel: () => void;
  onConfirm: (near: LandmarkCorrespondence, far: LandmarkCorrespondence) => void;
}

type AnchorRole = 'near' | 'far';
type ImageSide = 'reference' | 'trial';

interface DragSession {
  side: ImageSide;
  role: AnchorRole;
  startX: number;
  startY: number;
  pointerId: number;
}

const DEFAULT_NEAR_BOX: NormalizedBox = {
  ymin: 480,
  xmin: 140,
  ymax: 840,
  xmax: 380,
};

const DEFAULT_FAR_BOX: NormalizedBox = {
  ymin: 140,
  xmin: 600,
  ymax: 440,
  xmax: 860,
};

const CLAMP_MIN = 10;
const CLAMP_MAX = 990;
const MIN_SPAN = 20;

function clamp10to990(val: number): number {
  return Math.max(CLAMP_MIN, Math.min(CLAMP_MAX, Math.round(val)));
}

function normalizeDrawRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): NormalizedBox {
  const cX1 = clamp10to990(x1);
  const cY1 = clamp10to990(y1);
  const cX2 = clamp10to990(x2);
  const cY2 = clamp10to990(y2);

  let xmin = Math.min(cX1, cX2);
  let xmax = Math.max(cX1, cX2);
  let ymin = Math.min(cY1, cY2);
  let ymax = Math.max(cY1, cY2);

  if (xmax - xmin < MIN_SPAN) {
    if (xmin + MIN_SPAN <= CLAMP_MAX) {
      xmax = xmin + MIN_SPAN;
    } else {
      xmax = CLAMP_MAX;
      xmin = CLAMP_MAX - MIN_SPAN;
    }
  }

  if (ymax - ymin < MIN_SPAN) {
    if (ymin + MIN_SPAN <= CLAMP_MAX) {
      ymax = ymin + MIN_SPAN;
    } else {
      ymax = CLAMP_MAX;
      ymin = CLAMP_MAX - MIN_SPAN;
    }
  }

  return { ymin, xmin, ymax, xmax };
}

function nudgeBox(
  box: NormalizedBox,
  dx: number,
  dy: number
): NormalizedBox {
  const width = Math.max(MIN_SPAN, Math.min(CLAMP_MAX - CLAMP_MIN, box.xmax - box.xmin));
  const height = Math.max(MIN_SPAN, Math.min(CLAMP_MAX - CLAMP_MIN, box.ymax - box.ymin));

  let xmin = Math.round(box.xmin + dx);
  let ymin = Math.round(box.ymin + dy);

  if (xmin < CLAMP_MIN) xmin = CLAMP_MIN;
  if (xmin + width > CLAMP_MAX) xmin = CLAMP_MAX - width;

  if (ymin < CLAMP_MIN) ymin = CLAMP_MIN;
  if (ymin + height > CLAMP_MAX) ymin = CLAMP_MAX - height;

  return {
    ymin,
    xmin,
    ymax: ymin + height,
    xmax: xmin + width,
  };
}

function resizeBoxFromCenter(
  box: NormalizedBox,
  deltaSpanX: number,
  deltaSpanY: number
): NormalizedBox {
  const cx = (box.xmin + box.xmax) / 2;
  const cy = (box.ymin + box.ymax) / 2;

  // Keep total area safely below MAX_BOX_AREA_RATIO (0.85) as well
  const maxSpan = 880;
  const nextWidth = Math.max(
    MIN_SPAN,
    Math.min(maxSpan, box.xmax - box.xmin + deltaSpanX)
  );
  const nextHeight = Math.max(
    MIN_SPAN,
    Math.min(maxSpan, box.ymax - box.ymin + deltaSpanY)
  );

  let xmin = Math.round(cx - nextWidth / 2);
  let xmax = Math.round(xmin + nextWidth);
  if (xmin < CLAMP_MIN) {
    xmin = CLAMP_MIN;
    xmax = xmin + Math.round(nextWidth);
  }
  if (xmax > CLAMP_MAX) {
    xmax = CLAMP_MAX;
    xmin = xmax - Math.round(nextWidth);
  }

  let ymin = Math.round(cy - nextHeight / 2);
  let ymax = Math.round(ymin + nextHeight);
  if (ymin < CLAMP_MIN) {
    ymin = CLAMP_MIN;
    ymax = ymin + Math.round(nextHeight);
  }
  if (ymax > CLAMP_MAX) {
    ymax = CLAMP_MAX;
    ymin = ymax - Math.round(nextHeight);
  }

  return { ymin, xmin, ymax, xmax };
}

function coerceInitialBox(
  candidate: NormalizedBox | undefined | null,
  fallback: NormalizedBox
): NormalizedBox {
  if (!candidate) return { ...fallback };
  const checked = validateAndNormalizeBox2d(
    [candidate.ymin, candidate.xmin, candidate.ymax, candidate.xmax],
    'Initial anchor'
  );
  if (checked.valid && checked.box) {
    return { ...checked.box };
  }
  return { ...fallback };
}

export const AnchorEditorModal: React.FC<AnchorEditorModalProps> = ({
  open,
  reference,
  trial,
  initialNear,
  initialFar,
  onCancel,
  onConfirm,
}) => {
  const titleId = useId();
  const nearLabelId = useId();
  const farLabelId = useId();

  const [activeRole, setActiveRole] = useState<AnchorRole>('near');
  const [activeSide, setActiveSide] = useState<ImageSide>('reference');

  const [nearLabel, setNearLabel] = useState<string>('Foreground pillar');
  const [farLabel, setFarLabel] = useState<string>('Background arch');

  const [nearRefBox, setNearRefBox] = useState<NormalizedBox>(DEFAULT_NEAR_BOX);
  const [nearTrialBox, setNearTrialBox] = useState<NormalizedBox>(DEFAULT_NEAR_BOX);
  const [farRefBox, setFarRefBox] = useState<NormalizedBox>(DEFAULT_FAR_BOX);
  const [farTrialBox, setFarTrialBox] = useState<NormalizedBox>(DEFAULT_FAR_BOX);

  const refStageRef = useRef<HTMLDivElement | null>(null);
  const trialStageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  // Hydrate state whenever modal opens or initial props change while open
  useEffect(() => {
    if (!open) return;

    setNearLabel(initialNear?.label?.trim() || 'Foreground anchor');
    setFarLabel(initialFar?.label?.trim() || 'Background landmark');

    setNearRefBox(coerceInitialBox(initialNear?.referenceBox, DEFAULT_NEAR_BOX));
    setNearTrialBox(coerceInitialBox(initialNear?.trialBox, DEFAULT_NEAR_BOX));
    setFarRefBox(coerceInitialBox(initialFar?.referenceBox, DEFAULT_FAR_BOX));
    setFarTrialBox(coerceInitialBox(initialFar?.trialBox, DEFAULT_FAR_BOX));
  }, [open, initialNear, initialFar]);

  // Close on Escape and support keyboard nudging/resizing when not typing in an input
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      const step = e.shiftKey ? 5 : 15;
      const resizeStep = e.shiftKey ? 8 : 24;

      const updateActiveBox = (transform: (box: NormalizedBox) => NormalizedBox) => {
        if (activeRole === 'near') {
          if (activeSide === 'reference') setNearRefBox(transform);
          else setNearTrialBox(transform);
        } else {
          if (activeSide === 'reference') setFarRefBox(transform);
          else setFarTrialBox(transform);
        }
      };

      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          updateActiveBox((b) => nudgeBox(b, -step, 0));
          break;
        case 'ArrowRight':
          e.preventDefault();
          updateActiveBox((b) => nudgeBox(b, step, 0));
          break;
        case 'ArrowUp':
          e.preventDefault();
          updateActiveBox((b) => nudgeBox(b, 0, -step));
          break;
        case 'ArrowDown':
          e.preventDefault();
          updateActiveBox((b) => nudgeBox(b, 0, step));
          break;
        case '+':
        case '=':
          e.preventDefault();
          updateActiveBox((b) => resizeBoxFromCenter(b, resizeStep, resizeStep));
          break;
        case '-':
        case '_':
          e.preventDefault();
          updateActiveBox((b) => resizeBoxFromCenter(b, -resizeStep, -resizeStep));
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel, activeRole, activeSide]);

  if (!open) {
    return null;
  }

  const getBox = (role: AnchorRole, side: ImageSide): NormalizedBox => {
    if (role === 'near') {
      return side === 'reference' ? nearRefBox : nearTrialBox;
    }
    return side === 'reference' ? farRefBox : farTrialBox;
  };

  const setBox = (role: AnchorRole, side: ImageSide, next: NormalizedBox) => {
    if (role === 'near') {
      if (side === 'reference') setNearRefBox(next);
      else setNearTrialBox(next);
    } else {
      if (side === 'reference') setFarRefBox(next);
      else setFarTrialBox(next);
    }
  };

  const clientPointToNormalized = (
    side: ImageSide,
    clientX: number,
    clientY: number
  ): { x: number; y: number } | null => {
    const el = side === 'reference' ? refStageRef.current : trialStageRef.current;
    const rect = el?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;

    const normX = ((clientX - rect.left) / rect.width) * 1000;
    const normY = ((clientY - rect.top) / rect.height) * 1000;
    return {
      x: clamp10to990(normX),
      y: clamp10to990(normY),
    };
  };

  const handleStagePointerDown = (
    side: ImageSide,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const pt = clientPointToNormalized(side, e.clientX, e.clientY);
    if (!pt) return;

    setActiveSide(side);
    dragRef.current = {
      side,
      role: activeRole,
      startX: pt.x,
      startY: pt.y,
      pointerId: e.pointerId,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic event errors
    }

    // Initialize minimum valid box anchored at start point so single-tap or tiny drag still creates a crisp box
    const initialDrawn = normalizeDrawRect(
      pt.x,
      pt.y,
      pt.x + MIN_SPAN,
      pt.y + MIN_SPAN
    );
    setBox(activeRole, side, initialDrawn);
  };

  const handleStagePointerMove = (
    side: ImageSide,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const session = dragRef.current;
    if (!session || session.side !== side || session.pointerId !== e.pointerId) return;

    const pt = clientPointToNormalized(side, e.clientX, e.clientY);
    if (!pt) return;

    const updated = normalizeDrawRect(
      session.startX,
      session.startY,
      pt.x,
      pt.y
    );
    setBox(session.role, side, updated);
  };

  const handleStagePointerUp = (
    side: ImageSide,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const session = dragRef.current;
    if (!session || session.side !== side || session.pointerId !== e.pointerId) return;
    dragRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
  };

  const applyFineNudge = (dx: number, dy: number) => {
    const current = getBox(activeRole, activeSide);
    setBox(activeRole, activeSide, nudgeBox(current, dx, dy));
  };

  const applyFineResize = (dSpanX: number, dSpanY: number) => {
    const current = getBox(activeRole, activeSide);
    setBox(activeRole, activeSide, resizeBoxFromCenter(current, dSpanX, dSpanY));
  };

  const resetDefaults = () => {
    setNearRefBox({ ...DEFAULT_NEAR_BOX });
    setNearTrialBox({ ...DEFAULT_NEAR_BOX });
    setFarRefBox({ ...DEFAULT_FAR_BOX });
    setFarTrialBox({ ...DEFAULT_FAR_BOX });
  };

  // Run full validation across both labels and all 4 boxes via validateAndNormalizeBox2d
  const validationErrors: string[] = [];

  const nearLabelCheck = isAllowedStaticAnchorLabel(nearLabel);
  if (!nearLabelCheck.allowed) {
    validationErrors.push(`Near label: ${nearLabelCheck.reason}`);
  }

  const farLabelCheck = isAllowedStaticAnchorLabel(farLabel);
  if (!farLabelCheck.allowed) {
    validationErrors.push(`Far label: ${farLabelCheck.reason}`);
  }

  if (
    nearLabelCheck.allowed &&
    farLabelCheck.allowed &&
    nearLabel.trim().toLowerCase() === farLabel.trim().toLowerCase()
  ) {
    validationErrors.push(
      'Near and Far labels must name two distinct static landmarks at different depths.'
    );
  }

  const nearRefCheck = validateAndNormalizeBox2d(
    [nearRefBox.ymin, nearRefBox.xmin, nearRefBox.ymax, nearRefBox.xmax],
    'Near Anchor (Reference)'
  );
  if (!nearRefCheck.valid && nearRefCheck.reason) {
    validationErrors.push(nearRefCheck.reason);
  }

  const nearTrialCheck = validateAndNormalizeBox2d(
    [nearTrialBox.ymin, nearTrialBox.xmin, nearTrialBox.ymax, nearTrialBox.xmax],
    'Near Anchor (Trial)'
  );
  if (!nearTrialCheck.valid && nearTrialCheck.reason) {
    validationErrors.push(nearTrialCheck.reason);
  }

  const farRefCheck = validateAndNormalizeBox2d(
    [farRefBox.ymin, farRefBox.xmin, farRefBox.ymax, farRefBox.xmax],
    'Far Anchor (Reference)'
  );
  if (!farRefCheck.valid && farRefCheck.reason) {
    validationErrors.push(farRefCheck.reason);
  }

  const farTrialCheck = validateAndNormalizeBox2d(
    [farTrialBox.ymin, farTrialBox.xmin, farTrialBox.ymax, farTrialBox.xmax],
    'Far Anchor (Trial)'
  );
  if (!farTrialCheck.valid && farTrialCheck.reason) {
    validationErrors.push(farTrialCheck.reason);
  }

  const canConfirm =
    validationErrors.length === 0 &&
    Boolean(
      nearRefCheck.box &&
        nearTrialCheck.box &&
        farRefCheck.box &&
        farTrialCheck.box
    );

  const handleConfirm = () => {
    if (
      !canConfirm ||
      !nearRefCheck.box ||
      !nearTrialCheck.box ||
      !farRefCheck.box ||
      !farTrialCheck.box
    ) {
      return;
    }

    onConfirm(
      {
        label: nearLabel.trim(),
        referenceBox: nearRefCheck.box,
        trialBox: nearTrialCheck.box,
      },
      {
        label: farLabel.trim(),
        referenceBox: farRefCheck.box,
        trialBox: farTrialCheck.box,
      }
    );
  };

  const renderInteractiveStage = (
    side: ImageSide,
    title: string,
    photo: { previewUrl: string; width: number; height: number },
    stageRefObj: React.RefObject<HTMLDivElement | null>
  ) => {
    const isFocusedSide = activeSide === side;
    const nearBox = side === 'reference' ? nearRefBox : nearTrialBox;
    const farBox = side === 'reference' ? farRefBox : farTrialBox;
    const safeW = photo.width > 0 ? photo.width : 4;
    const safeH = photo.height > 0 ? photo.height : 3;

    const boxes: Array<{
      role: AnchorRole;
      box: NormalizedBox;
      color: string;
      fill: string;
      tag: string;
    }> = [
      {
        role: 'near',
        box: nearBox,
        color: '#22d3ee',
        fill:
          activeRole === 'near'
            ? 'rgba(34, 211, 238, 0.22)'
            : 'rgba(34, 211, 238, 0.09)',
        tag: `NEAR · ${nearLabel.trim() || 'Anchor'}`,
      },
      {
        role: 'far',
        box: farBox,
        color: '#fbbf24',
        fill:
          activeRole === 'far'
            ? 'rgba(251, 191, 36, 0.22)'
            : 'rgba(251, 191, 36, 0.09)',
        tag: `FAR · ${farLabel.trim() || 'Anchor'}`,
      },
    ];

    return (
      <div
        className={`anchor-ed-panel ${isFocusedSide ? 'is-focused' : ''}`}
        style={{
          background: '#0b0d10',
          border: isFocusedSide
            ? `1.5px solid ${activeRole === 'near' ? '#22d3ee' : '#fbbf24'}`
            : '1px solid #262f3d',
          borderRadius: '12px',
          padding: '10px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div
          className="anchor-ed-panel-header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span
            className="anchor-ed-panel-title"
            style={{
              fontSize: '0.78rem',
              fontWeight: 800,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: isFocusedSide ? '#f8fafc' : '#94a3b8',
            }}
          >
            {title}
          </span>
          <button
            type="button"
            className="anchor-ed-focus-btn"
            onClick={() => setActiveSide(side)}
            aria-pressed={isFocusedSide}
            style={{
              minHeight: '28px',
              padding: '0 10px',
              borderRadius: '999px',
              border: isFocusedSide
                ? '1px solid #f8fafc'
                : '1px solid #262f3d',
              background: isFocusedSide ? '#13171e' : 'transparent',
              color: isFocusedSide ? '#f8fafc' : '#94a3b8',
              fontSize: '0.72rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {isFocusedSide ? 'Nudging this image' : 'Select to nudge'}
          </button>
        </div>

        <div
          className="anchor-ed-well"
          style={{
            background: '#07090c',
            borderRadius: '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <div
            ref={stageRefObj}
            className={`anchor-ed-stage anchor-ed-stage--${side}`}
            role="application"
            tabIndex={0}
            aria-label={`Draw ${activeRole === 'near' ? 'Near' : 'Far'} anchor box on ${title}. Use arrow keys to nudge.`}
            onFocus={() => setActiveSide(side)}
            onPointerDown={(e) => handleStagePointerDown(side, e)}
            onPointerMove={(e) => handleStagePointerMove(side, e)}
            onPointerUp={(e) => handleStagePointerUp(side, e)}
            onPointerCancel={(e) => handleStagePointerUp(side, e)}
            style={{
              display: 'inline-block',
              maxWidth: '100%',
              margin: '0 auto',
              position: 'relative',
              overflow: 'hidden',
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              cursor: 'crosshair',
              lineHeight: 0,
            }}
          >
            <img
              src={photo.previewUrl}
              alt={`${title} anchor workspace`}
              className="anchor-ed-img"
              draggable={false}
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '42vh',
                width: 'auto',
                height: 'auto',
                aspectRatio: `${safeW} / ${safeH}`,
                pointerEvents: 'none',
              }}
            />

            <svg
              className="anchor-ed-svg"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
              }}
            >
              {boxes.map((item) => {
                const { ymin, xmin, ymax, xmax } = item.box;
                const w = xmax - xmin;
                const h = ymax - ymin;
                const isSelected = activeRole === item.role;

                return (
                  <g key={`${side}-${item.role}`}>
                    <rect
                      x={xmin}
                      y={ymin}
                      width={w}
                      height={h}
                      fill={item.fill}
                      stroke="#0b0d10"
                      strokeWidth={isSelected ? 6 : 4}
                      vectorEffect="non-scaling-stroke"
                      rx={5}
                    />
                    <rect
                      x={xmin}
                      y={ymin}
                      width={w}
                      height={h}
                      fill="none"
                      stroke={item.color}
                      strokeWidth={isSelected ? 3 : 2}
                      strokeDasharray={isSelected ? undefined : '6 4'}
                      vectorEffect="non-scaling-stroke"
                      rx={5}
                    />
                  </g>
                );
              })}
            </svg>

            {boxes.map((item) => {
              const { ymin, xmin, ymax } = item.box;
              const placeAbove = ymin >= 90;
              const topPct = placeAbove
                ? Math.max(1.5, ymin / 10)
                : Math.min(91, ymax / 10 + 1);
              const leftPct = Math.min(70, Math.max(1.5, xmin / 10));

              return (
                <div
                  key={`${side}-${item.role}-pill`}
                  className={`anchor-ed-box-tag anchor-ed-box-tag--${item.role}`}
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: `${topPct}%`,
                    left: `${leftPct}%`,
                    transform: placeAbove ? 'translateY(-106%)' : 'none',
                    padding: '2px 6px',
                    borderRadius: '5px',
                    background: 'rgba(11, 13, 16, 0.88)',
                    border: `1.5px solid ${item.color}`,
                    color: item.color,
                    fontSize: '0.66rem',
                    fontWeight: 800,
                    lineHeight: 1.2,
                    maxWidth: '78%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                  }}
                >
                  {item.tag}
                </div>
              );
            })}
          </div>
        </div>

        <div
          className="anchor-ed-coords"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: '4px 10px',
            fontSize: '0.7rem',
            color: '#94a3b8',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          <span style={{ color: '#22d3ee' }}>
            Near [{nearBox.ymin}, {nearBox.xmin}, {nearBox.ymax}, {nearBox.xmax}]
          </span>
          <span style={{ color: '#fbbf24' }}>
            Far [{farBox.ymin}, {farBox.xmin}, {farBox.ymax}, {farBox.xmax}]
          </span>
        </div>
      </div>
    );
  };

  const activeAccent = activeRole === 'near' ? '#22d3ee' : '#fbbf24';

  const padBtnStyle: React.CSSProperties = {
    minHeight: '38px',
    minWidth: '42px',
    padding: '0 10px',
    borderRadius: '8px',
    border: '1px solid #262f3d',
    background: '#13171e',
    color: '#f8fafc',
    fontSize: '0.78rem',
    fontWeight: 700,
    cursor: 'pointer',
    touchAction: 'manipulation',
  };

  return (
    <div
      className="anchor-ed-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(11, 13, 16, 0.86)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px',
        overflowY: 'auto',
      }}
    >
      <div
        className="anchor-ed-modal"
        style={{
          width: '100%',
          maxWidth: '980px',
          maxHeight: '94vh',
          overflowY: 'auto',
          background: '#13171e',
          border: '1px solid #262f3d',
          borderRadius: '18px',
          padding: '18px',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.7)',
        }}
      >
        {/* Header */}
        <div
          className="anchor-ed-header"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div>
            <span
              className="anchor-ed-kicker"
              style={{
                display: 'inline-block',
                fontSize: '0.68rem',
                fontWeight: 800,
                letterSpacing: '0.08em',
                color: '#22d3ee',
                textTransform: 'uppercase',
                marginBottom: '3px',
              }}
            >
              MANUAL ANCHOR OVERRIDE
            </span>
            <h2
              id={titleId}
              className="anchor-ed-title"
              style={{
                margin: 0,
                fontSize: '1.2rem',
                fontWeight: 750,
                letterSpacing: '-0.01em',
              }}
            >
              Confirm Near &amp; Far Static Landmarks
            </h2>
            <p
              className="anchor-ed-subtitle"
              style={{
                margin: '4px 0 0',
                fontSize: '0.83rem',
                color: '#94a3b8',
                lineHeight: 1.4,
              }}
            >
              Drag directly on either photo to draw the active anchor box, or use
              the fine nudge controls below. Choose rigid objects—never people or
              reflections.
            </p>
          </div>

          <button
            type="button"
            className="anchor-ed-close-btn"
            onClick={onCancel}
            aria-label="Close manual anchor editor"
            style={{
              minHeight: '36px',
              padding: '0 12px',
              borderRadius: '999px',
              border: '1px solid #262f3d',
              background: '#0b0d10',
              color: '#94a3b8',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>

        {/* Active Anchor Selector Tabs + Label Inputs */}
        <div
          className="anchor-ed-controls-top"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            background: '#0b0d10',
            border: '1px solid #262f3d',
            borderRadius: '12px',
            padding: '12px',
          }}
        >
          <div
            className="anchor-ed-tabs"
            role="tablist"
            aria-label="Select which anchor to edit"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeRole === 'near'}
              className={`anchor-ed-tab anchor-ed-tab--near ${
                activeRole === 'near' ? 'is-active' : ''
              }`}
              onClick={() => setActiveRole('near')}
              style={{
                minHeight: '42px',
                padding: '0 12px',
                borderRadius: '10px',
                border:
                  activeRole === 'near'
                    ? '2px solid #22d3ee'
                    : '1px solid #262f3d',
                background:
                  activeRole === 'near'
                    ? 'rgba(34, 211, 238, 0.16)'
                    : '#13171e',
                color: activeRole === 'near' ? '#f8fafc' : '#94a3b8',
                fontSize: '0.86rem',
                fontWeight: 750,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '10px',
                  height: '10px',
                  borderRadius: '3px',
                  background: '#22d3ee',
                }}
              />
              Near Anchor
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeRole === 'far'}
              className={`anchor-ed-tab anchor-ed-tab--far ${
                activeRole === 'far' ? 'is-active' : ''
              }`}
              onClick={() => setActiveRole('far')}
              style={{
                minHeight: '42px',
                padding: '0 12px',
                borderRadius: '10px',
                border:
                  activeRole === 'far'
                    ? '2px solid #fbbf24'
                    : '1px solid #262f3d',
                background:
                  activeRole === 'far'
                    ? 'rgba(251, 191, 36, 0.16)'
                    : '#13171e',
                color: activeRole === 'far' ? '#f8fafc' : '#94a3b8',
                fontSize: '0.86rem',
                fontWeight: 750,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '10px',
                  height: '10px',
                  borderRadius: '3px',
                  background: '#fbbf24',
                }}
              />
              Far Anchor
            </button>
          </div>

          <div
            className="anchor-ed-labels-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '10px',
            }}
          >
            <label
              htmlFor={nearLabelId}
              className="anchor-ed-label-field"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: '#22d3ee',
              }}
            >
              Near label
              <input
                id={nearLabelId}
                type="text"
                value={nearLabel}
                onChange={(e) => setNearLabel(e.target.value)}
                onFocus={() => setActiveRole('near')}
                placeholder="e.g., Stone bench corner"
                className="anchor-ed-input"
                style={{
                  minHeight: '38px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid #262f3d',
                  background: '#13171e',
                  color: '#f8fafc',
                  fontSize: '0.86rem',
                }}
              />
            </label>

            <label
              htmlFor={farLabelId}
              className="anchor-ed-label-field"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                fontSize: '0.76rem',
                fontWeight: 700,
                color: '#fbbf24',
              }}
            >
              Far label
              <input
                id={farLabelId}
                type="text"
                value={farLabel}
                onChange={(e) => setFarLabel(e.target.value)}
                onFocus={() => setActiveRole('far')}
                placeholder="e.g., Clock tower window"
                className="anchor-ed-input"
                style={{
                  minHeight: '38px',
                  padding: '0 10px',
                  borderRadius: '8px',
                  border: '1px solid #262f3d',
                  background: '#13171e',
                  color: '#f8fafc',
                  fontSize: '0.86rem',
                }}
              />
            </label>
          </div>
        </div>

        {/* Interactive Dual Image Canvases */}
        <div
          className="anchor-ed-stages-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))',
            gap: '12px',
          }}
        >
          {renderInteractiveStage(
            'reference',
            'Reference Photo',
            reference,
            refStageRef
          )}
          {renderInteractiveStage(
            'trial',
            'Trial Photo',
            trial,
            trialStageRef
          )}
        </div>

        {/* Thumb-Friendly Fine Nudge & Resize Dock */}
        <div
          className="anchor-ed-nudge-dock"
          style={{
            background: '#0b0d10',
            border: '1px solid #262f3d',
            borderRadius: '12px',
            padding: '12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div
            className="anchor-ed-nudge-target"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              fontSize: '0.8rem',
              color: '#94a3b8',
            }}
          >
            <span>Fine-tuning:</span>
            <strong style={{ color: activeAccent }}>
              {activeRole === 'near' ? 'Near Anchor' : 'Far Anchor'}
            </strong>
            <span>on</span>
            <div
              className="anchor-ed-side-pills"
              style={{ display: 'inline-flex', gap: '4px' }}
            >
              <button
                type="button"
                onClick={() => setActiveSide('reference')}
                aria-pressed={activeSide === 'reference'}
                style={{
                  ...padBtnStyle,
                  minHeight: '32px',
                  borderColor:
                    activeSide === 'reference' ? activeAccent : '#262f3d',
                }}
              >
                Reference
              </button>
              <button
                type="button"
                onClick={() => setActiveSide('trial')}
                aria-pressed={activeSide === 'trial'}
                style={{
                  ...padBtnStyle,
                  minHeight: '32px',
                  borderColor:
                    activeSide === 'trial' ? activeAccent : '#262f3d',
                }}
              >
                Trial
              </button>
            </div>
          </div>

          <div
            className="anchor-ed-nudge-buttons"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineNudge(-15, 0)}
              aria-label="Nudge box left"
            >
              ← Left
            </button>
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineNudge(15, 0)}
              aria-label="Nudge box right"
            >
              Right →
            </button>
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineNudge(0, -15)}
              aria-label="Nudge box up"
            >
              ↑ Up
            </button>
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineNudge(0, 15)}
              aria-label="Nudge box down"
            >
              ↓ Down
            </button>
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineResize(24, 24)}
              aria-label="Expand box size"
            >
              + Larger
            </button>
            <button
              type="button"
              style={padBtnStyle}
              onClick={() => applyFineResize(-24, -24)}
              aria-label="Shrink box size"
            >
              − Smaller
            </button>
            <button
              type="button"
              style={{ ...padBtnStyle, color: '#94a3b8' }}
              onClick={resetDefaults}
            >
              Reset Boxes
            </button>
          </div>
        </div>

        {/* Validation Status */}
        {validationErrors.length > 0 && (
          <div
            className="anchor-ed-validation"
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              background: 'rgba(248, 113, 113, 0.12)',
              border: '1px solid rgba(248, 113, 113, 0.45)',
              color: '#fecaca',
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            <strong style={{ display: 'block', marginBottom: '4px' }}>
              Please fix before confirming:
            </strong>
            <ul style={{ margin: 0, paddingLeft: '18px' }}>
              {validationErrors.map((err, idx) => (
                <li key={idx}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Footer Actions */}
        <div
          className="anchor-ed-footer"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '10px',
            paddingTop: '4px',
          }}
        >
          <button
            type="button"
            className="anchor-ed-cancel-btn"
            onClick={onCancel}
            style={{
              minHeight: '46px',
              padding: '0 18px',
              borderRadius: '10px',
              border: '1px solid #262f3d',
              background: '#0b0d10',
              color: '#f8fafc',
              fontSize: '0.9rem',
              fontWeight: 650,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>

          <button
            type="button"
            className="anchor-ed-confirm-btn"
            disabled={!canConfirm}
            onClick={handleConfirm}
            style={{
              minHeight: '46px',
              padding: '0 22px',
              borderRadius: '10px',
              border: 'none',
              background: canConfirm
                ? 'linear-gradient(180deg, #22d3ee 0%, #0284c7 100%)'
                : '#262f3d',
              color: canConfirm ? '#0b0d10' : '#94a3b8',
              fontSize: '0.94rem',
              fontWeight: 800,
              cursor: canConfirm ? 'pointer' : 'not-allowed',
              opacity: canConfirm ? 1 : 0.65,
            }}
          >
            Confirm Manual Anchors
          </button>
        </div>
      </div>
    </div>
  );
};
