import React, { useEffect, useRef, useState } from 'react';
import type {
  CompareResponse,
  CompareSuccessResponse,
} from '../shared/types';
import {
  preparePhotoForComparison,
  type PreparedPhoto,
} from './lib/normalizeUpload';
import {
  PhotoStage,
  type LandmarkOverlayItem,
} from './components/PhotoStage';

type CompareStatus = 'idle' | 'comparing' | 'done' | 'error';

export const App: React.FC = () => {
  const [referencePhoto, setReferencePhoto] = useState<PreparedPhoto | null>(
    null
  );
  const [trialPhoto, setTrialPhoto] = useState<PreparedPhoto | null>(null);
  const [status, setStatus] = useState<CompareStatus>('idle');
  const [result, setResult] = useState<CompareSuccessResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Revoke object URLs on unmount
  const refUrlTracker = useRef<string | null>(null);
  const trialUrlTracker = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (refUrlTracker.current) URL.revokeObjectURL(refUrlTracker.current);
      if (trialUrlTracker.current) URL.revokeObjectURL(trialUrlTracker.current);
      abortRef.current?.abort();
    };
  }, []);

  const handleSelectPhoto = async (
    slot: 'reference' | 'trial',
    file: File
  ) => {
    setErrorMessage(null);
    try {
      const prepared = await preparePhotoForComparison(file);
      if (slot === 'reference') {
        if (refUrlTracker.current) URL.revokeObjectURL(refUrlTracker.current);
        refUrlTracker.current = prepared.previewUrl;
        setReferencePhoto(prepared);
      } else {
        if (trialUrlTracker.current) URL.revokeObjectURL(trialUrlTracker.current);
        trialUrlTracker.current = prepared.previewUrl;
        setTrialPhoto(prepared);
      }
      // Clear stale boxes when either photo is replaced
      setResult(null);
      setStatus('idle');
    } catch (err) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not read that photo. Please try another JPEG, PNG, or WebP image.'
      );
    }
  };

  const runComparison = async () => {
    if (!referencePhoto || !trialPhoto) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus('comparing');
    setErrorMessage(null);

    const formData = new FormData();
    formData.append(
      'reference',
      referencePhoto.normalizedBlob,
      'reference-upright.jpg'
    );
    formData.append('trial', trialPhoto.normalizedBlob, 'trial-upright.jpg');

    try {
      const response = await fetch('/api/compare', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      let payload: CompareResponse | null = null;
      try {
        payload = (await response.json()) as CompareResponse;
      } catch {
        payload = null;
      }

      if (!response.ok || !payload || !payload.ok) {
        const message =
          payload && !payload.ok
            ? payload.message
            : `Comparison failed (HTTP ${response.status}). Please tap Retry.`;
        setResult(null);
        setStatus('error');
        setErrorMessage(message);
        return;
      }

      setResult(payload);
      setStatus('done');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatus('idle');
        return;
      }
      setResult(null);
      setStatus('error');
      setErrorMessage(
        'Network error while reaching the Parallax server. Check your connection and tap Retry.'
      );
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    setStatus('idle');
  };

  const referenceOverlays: LandmarkOverlayItem[] = [];
  const trialOverlays: LandmarkOverlayItem[] = [];

  if (result?.matched && result.nearLandmark && result.farLandmark) {
    referenceOverlays.push(
      {
        role: 'near',
        label: result.nearLandmark.label,
        box: result.nearLandmark.referenceBox,
      },
      {
        role: 'far',
        label: result.farLandmark.label,
        box: result.farLandmark.referenceBox,
      }
    );
    trialOverlays.push(
      {
        role: 'near',
        label: result.nearLandmark.label,
        box: result.nearLandmark.trialBox,
      },
      {
        role: 'far',
        label: result.farLandmark.label,
        box: result.farLandmark.trialBox,
      }
    );
  }

  const canCompare =
    Boolean(referencePhoto && trialPhoto) && status !== 'comparing';

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-lockup">
          <span className="brand-dot" aria-hidden="true" />
          <h1 className="brand-title">Parallax</h1>
          <span className="brand-tag">Photo Handoff</span>
        </div>
        <p className="brand-lead">
          Frame your shot, hand over your phone, and match static near &amp; far
          anchors to recover your viewpoint.
        </p>
      </header>

      <main className="main-content">
        <div className="stages-grid">
          <PhotoStage
            stepBadge="IMAGE 1 · REFERENCE"
            title="Reference Photo"
            subtitle="Your intended framing before handing off the phone"
            photo={referencePhoto}
            disabled={status === 'comparing'}
            overlays={referenceOverlays}
            onSelectFile={(f) => handleSelectPhoto('reference', f)}
          />

          <PhotoStage
            stepBadge="IMAGE 2 · TRIAL"
            title="Trial Photo"
            subtitle="Shot taken after handing over the phone (or repeat product shot)"
            photo={trialPhoto}
            disabled={status === 'comparing'}
            overlays={trialOverlays}
            onSelectFile={(f) => handleSelectPhoto('trial', f)}
          />
        </div>

        <section className="action-dock" aria-live="polite">
          <p className="privacy-disclosure">
            <strong>Privacy notice:</strong> Your selected Reference and Trial
            stills are sent to Google Gemini in a single request to locate
            static landmarks and are never stored on the Parallax server.
          </p>

          <div className="compare-controls">
            <button
              type="button"
              className="compare-btn"
              disabled={!canCompare}
              onClick={runComparison}
            >
              {status === 'comparing'
                ? 'Analyzing Static Landmarks with Gemini…'
                : 'Compare Photos'}
            </button>

            {status === 'comparing' && (
              <button
                type="button"
                className="secondary-btn"
                onClick={handleCancel}
              >
                Cancel
              </button>
            )}
          </div>

          {status === 'error' && errorMessage && (
            <div className="status-banner status-banner--error" role="alert">
              <div className="status-banner-body">
                <strong>Comparison could not complete</strong>
                <p>{errorMessage}</p>
              </div>
              {referencePhoto && trialPhoto && (
                <button
                  type="button"
                  className="retry-btn"
                  onClick={runComparison}
                >
                  Retry Now
                </button>
              )}
            </div>
          )}

          {status === 'done' && result && !result.matched && (
            <div className="status-banner status-banner--unmatched" role="status">
              <div className="status-banner-body">
                <strong>Static depth anchors could not be matched</strong>
                <p>{result.explanation}</p>
                <p className="status-hint">
                  Include one rigid foreground object and one visible background
                  landmark away from the frame edges, or retry.
                </p>
              </div>
              <button
                type="button"
                className="retry-btn"
                onClick={runComparison}
              >
                Retry
              </button>
            </div>
          )}

          {status === 'done' &&
            result?.matched &&
            result.nearLandmark &&
            result.farLandmark && (
              <div className="status-banner status-banner--matched" role="status">
                <div className="matched-header">
                  <strong>2 Static Depth Anchors Matched</strong>
                  <span className="model-chip">{result.model}</span>
                </div>
                <p className="matched-explanation">{result.explanation}</p>

                <div className="anchor-legend">
                  <div className="anchor-item anchor-item--near">
                    <span className="anchor-swatch anchor-swatch--near" />
                    <div>
                      <div className="anchor-role">Foreground (Near) Anchor</div>
                      <div className="anchor-name">
                        {result.nearLandmark.label}
                      </div>
                    </div>
                  </div>

                  <div className="anchor-item anchor-item--far">
                    <span className="anchor-swatch anchor-swatch--far" />
                    <div>
                      <div className="anchor-role">Background (Far) Anchor</div>
                      <div className="anchor-name">
                        {result.farLandmark.label}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
        </section>
      </main>
    </div>
  );
};
