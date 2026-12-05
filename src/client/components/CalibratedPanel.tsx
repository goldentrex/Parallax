import React, { useEffect, useMemo, useState } from 'react';
import {
  predictPinholeScale,
  solveCalibratedAxialMotion,
  type CalibratedAxialResult,
} from '../../shared/calibration';
import type { ImageDimensions, LandmarkCorrespondence } from '../../shared/types';

interface CalibratedPanelProps {
  referenceImage: ImageDimensions | null;
  trialImage: ImageDimensions | null;
  nearLandmark: LandmarkCorrespondence | null;
  farLandmark: LandmarkCorrespondence | null;
  onCalibratedResultChange?: (result: CalibratedAxialResult | null) => void;
}

export const CalibratedPanel: React.FC<CalibratedPanelProps> = ({
  referenceImage,
  trialImage,
  nearLandmark,
  farLandmark,
  onCalibratedResultChange,
}) => {
  const [open, setOpen] = useState(false);
  const [zNearInput, setZNearInput] = useState('');
  const [zFarInput, setZFarInput] = useState('');
  const [actualTapedInput, setActualTapedInput] = useState('');
  const [syntheticMode, setSyntheticMode] = useState(false);

  const zNearVal = Number(zNearInput);
  const zFarVal = Number(zFarInput);
  const hasDepthInputs = zNearInput.trim() !== '' && zFarInput.trim() !== '';
  const depthOrderInvalid =
    !syntheticMode &&
    hasDepthInputs &&
    Number.isFinite(zNearVal) &&
    Number.isFinite(zFarVal) &&
    zNearVal > 0 &&
    zFarVal > 0 &&
    zNearVal >= zFarVal;
  const missingLandmarksForCalibration =
    !syntheticMode &&
    hasDepthInputs &&
    !depthOrderInvalid &&
    (!nearLandmark || !farLandmark || !referenceImage || !trialImage);

  const calibratedResult = useMemo(() => {
    if (syntheticMode) {
      const sNear = predictPinholeScale(0.6, -0.3, 1.5);
      const sFar = predictPinholeScale(1.2, -0.3, 1.5);
      return solveCalibratedAxialMotion([
        { label: 'Synthetic Near Prop', referenceDepthMeters: 0.6, scale: sNear },
        { label: 'Synthetic Far Landmark', referenceDepthMeters: 1.2, scale: sFar },
      ]);
    }

    if (
      !hasDepthInputs ||
      !Number.isFinite(zNearVal) ||
      !Number.isFinite(zFarVal) ||
      zNearVal <= 0 ||
      zFarVal <= 0 ||
      zNearVal >= zFarVal
    ) {
      return null;
    }
    if (!nearLandmark || !farLandmark || !referenceImage || !trialImage) {
      return null;
    }

    return solveCalibratedAxialMotion(
      [
        {
          label: nearLandmark.label,
          referenceDepthMeters: zNearVal,
          referenceBox: nearLandmark.referenceBox,
          trialBox: nearLandmark.trialBox,
        },
        {
          label: farLandmark.label,
          referenceDepthMeters: zFarVal,
          referenceBox: farLandmark.referenceBox,
          trialBox: farLandmark.trialBox,
        },
      ],
      { referenceImage, trialImage }
    );
  }, [syntheticMode, hasDepthInputs, zNearVal, zFarVal, nearLandmark, farLandmark, referenceImage, trialImage]);

  useEffect(() => {
    if (!open || syntheticMode) {
      onCalibratedResultChange?.(null);
    } else {
      onCalibratedResultChange?.(calibratedResult);
    }
  }, [open, syntheticMode, calibratedResult, onCalibratedResultChange]);

  const tapedActual = Number(actualTapedInput);
  const hasActualTaped =
    actualTapedInput.trim() !== '' && Number.isFinite(tapedActual);
  const measuredError =
    hasActualTaped &&
    calibratedResult?.stable &&
    calibratedResult.forwardCorrectionMeters !== null
      ? Math.abs(calibratedResult.forwardCorrectionMeters - tapedActual)
      : null;

  return (
    <section className="calibrated-card">
      <button
        type="button"
        className="disclosure-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="disclosure-title-group">
          <span className="disclosure-title">Calibrated Pinhole Mode</span>
          <span className="disclosure-subtitle">
            Optional taped distances for exact move &amp; zoom recovery
          </span>
        </span>
        <span className={`disclosure-chevron ${open ? 'is-open' : ''}`} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open && (
        <div className="calibrated-body">
          <p className="privacy-disclosure">
            For controlled scenes only. Enter physically measured reference distances from the camera
            to the near and far landmark planes (metres). Gemini never estimates depth; the app runs
            the pinhole axial solver and checks noise sensitivity.
          </p>

          <div className="calibrated-inputs">
            <label className="field-label">
              <span>Near landmark depth Z_near (m)</span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                placeholder="e.g. 0.60"
                value={zNearInput}
                onChange={(e) => {
                  setSyntheticMode(false);
                  setZNearInput(e.target.value);
                }}
                className="text-input"
              />
            </label>

            <label className="field-label">
              <span>Far landmark depth Z_far (m)</span>
              <input
                type="number"
                step="0.05"
                min="0.2"
                placeholder="e.g. 1.20"
                value={zFarInput}
                onChange={(e) => {
                  setSyntheticMode(false);
                  setZFarInput(e.target.value);
                }}
                className="text-input"
              />
            </label>

            <label className="field-label">
              <span>Taped actual move (m, optional check)</span>
              <input
                type="number"
                step="0.01"
                placeholder="Leave blank until measured"
                value={actualTapedInput}
                onChange={(e) => setActualTapedInput(e.target.value)}
                className="text-input"
              />
            </label>
          </div>

          <div className="calibrated-actions">
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                setSyntheticMode((v) => !v);
              }}
            >
              {syntheticMode
                ? 'Exit synthetic fixture'
                : 'Verify synthetic fixture (0.60 m / 1.20 m)'}
            </button>
          </div>

          {depthOrderInvalid && (
            <p className="inline-error" role="alert">
              Far landmark depth (Z_far) must be greater than Near landmark depth (Z_near).
            </p>
          )}

          {missingLandmarksForCalibration && (
            <p className="privacy-disclosure" role="status">
              Confirm or match both Near and Far static landmarks first to compute calibrated distance.
            </p>
          )}

          {calibratedResult && (
            <div
              className={`status-banner ${
                calibratedResult.stable
                  ? 'status-banner--matched'
                  : 'status-banner--unmatched'
              }`}
            >
              <div className="matched-header">
                <strong>
                  {syntheticMode ? '[Synthetic Check] ' : ''}
                  {calibratedResult.headline}
                </strong>
                <span className="model-chip">
                  {calibratedResult.stable ? 'STABLE' : 'FALLBACK TO QUALITATIVE'}
                </span>
              </div>
              <p className="matched-explanation">{calibratedResult.explanation}</p>

              {calibratedResult.stable && (
                <div className="calibrated-metrics">
                  <div>
                    <span className="anchor-role">Estimated Move</span>
                    <strong>
                      {calibratedResult.forwardCorrectionMeters !== null
                        ? `${calibratedResult.forwardCorrectionMeters >= 0 ? '+' : ''}${calibratedResult.forwardCorrectionMeters.toFixed(2)} m`
                        : '—'}
                      {calibratedResult.sensitivity.dHalfWidth !== null
                        ? ` (±${calibratedResult.sensitivity.dHalfWidth.toFixed(2)} m)`
                        : ''}
                    </strong>
                  </div>
                  <div>
                    <span className="anchor-role">Effective Framing Restore (1/q)</span>
                    <strong>
                      {calibratedResult.restoreEffectiveZoomFactor !== null
                        ? `${calibratedResult.restoreEffectiveZoomFactor.toFixed(2)}× of trial`
                        : '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="anchor-role">Taped vs. Estimated Error</span>
                    <strong>
                      {measuredError !== null
                        ? `${measuredError.toFixed(2)} m (actual ${tapedActual.toFixed(2)} m)`
                        : 'Not measured yet'}
                    </strong>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
