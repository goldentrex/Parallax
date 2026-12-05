import React, { useEffect, useRef, useState } from 'react';
import type {
  CompareResponse,
  CompareSuccessResponse,
  LandmarkCorrespondence,
  SamplePairInfo,
} from '../shared/types';
import { evaluateQualitativeGeometry } from '../shared/geometry';
import type { CalibratedAxialResult } from '../shared/calibration';
import {
  preparePhotoForComparison,
  type PreparedPhoto,
} from './lib/normalizeUpload';
import {
  createVoiceCuePlayer,
  type VoicePlayerState,
} from './lib/voicePlayer';
import type { CapturedStill } from './lib/liveCamera';
import {
  PhotoStage,
  type LandmarkOverlayItem,
} from './components/PhotoStage';
import { WipeCompare } from './components/WipeCompare';
import { VoiceControls } from './components/VoiceControls';
import { LiveCameraView } from './components/LiveCameraView';
import { CalibratedPanel } from './components/CalibratedPanel';
import { AnchorEditorModal } from './components/AnchorEditorModal';

type FlowStep = 'start' | 'handoff' | 'live-lock' | 'live-trial' | 'result';
type CompareStatus = 'idle' | 'comparing' | 'done' | 'error';

interface TrialAttempt {
  id: number;
  label: string;
  photo: PreparedPhoto;
  result: CompareSuccessResponse | null;
}

function capturedStillToPrepared(still: CapturedStill, name: string): PreparedPhoto {
  const file = new File([still.blob], name, { type: 'image/jpeg' });
  return {
    originalFile: file,
    normalizedBlob: still.blob,
    previewUrl: still.previewUrl,
    width: still.width,
    height: still.height,
    name,
  };
}

function downloadOriginalPhoto(photo: PreparedPhoto) {
  const url = URL.createObjectURL(photo.originalFile);
  const a = document.createElement('a');
  a.href = url;
  a.download = photo.name || 'parallax-photo.jpg';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const App: React.FC = () => {
  const [step, setStep] = useState<FlowStep>('start');
  const [referencePhoto, setReferencePhoto] = useState<PreparedPhoto | null>(null);
  const [attempts, setAttempts] = useState<TrialAttempt[]>([]);
  const [activeAttemptIdx, setActiveAttemptIdx] = useState<number>(0);

  const [status, setStatus] = useState<CompareStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'wipe' | 'anchors'>('wipe');
  const [showWipeAnchors, setShowWipeAnchors] = useState(true);
  const [whyOpen, setWhyOpen] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [anchorEditorOpen, setAnchorEditorOpen] = useState(false);
  const [calibratedOverride, setCalibratedOverride] =
    useState<CalibratedAxialResult | null>(null);

  const [voiceState, setVoiceState] = useState<VoicePlayerState>({
    enabled: false,
    muted: false,
    volume: 1.0,
    status: 'idle',
    lastCueId: null,
    lastPhrase: null,
    lastModel: null,
    lastLatencyMs: null,
    errorMessage: null,
  });

  const abortRef = useRef<AbortController | null>(null);
  const voicePlayerRef = useRef<ReturnType<typeof createVoiceCuePlayer> | null>(null);
  const attemptIdRef = useRef(0);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const refCameraInputRef = useRef<HTMLInputElement | null>(null);
  const trialCameraInputRef = useRef<HTMLInputElement | null>(null);
  const trialUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const player = createVoiceCuePlayer({ onStateChange: setVoiceState });
    voicePlayerRef.current = player;
    return () => {
      abortRef.current?.abort();
      player.cancelForNewShot(true);
    };
  }, []);

  const activeAttempt = attempts[activeAttemptIdx] ?? null;
  const activeResult = activeAttempt?.result ?? null;
  const latestResult =
    attempts.length > 0 ? attempts[attempts.length - 1].result : null;

  const analyzePair = async (
    refPhoto: PreparedPhoto,
    trialPhoto: PreparedPhoto,
    attemptLabel?: string
  ) => {
    abortRef.current?.abort();
    voicePlayerRef.current?.cancelForNewShot(false);

    const controller = new AbortController();
    abortRef.current = controller;

    setStatus('comparing');
    setErrorMessage(null);

    const formData = new FormData();
    formData.append('reference', refPhoto.normalizedBlob, 'reference-upright.jpg');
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
            : `Comparison failed (HTTP ${response.status}). Your previous comparison was kept—tap Retry.`;
        setStatus('error');
        setErrorMessage(message);
        return;
      }

      attemptIdRef.current += 1;
      const num = attemptIdRef.current;
      const newAttempt: TrialAttempt = {
        id: num,
        label: attemptLabel ?? (num === 1 ? 'Trial shot' : `Retake #${num}`),
        photo: trialPhoto,
        result: payload,
      };

      setAttempts((prev) => {
        const next = [...prev, newAttempt];
        setActiveAttemptIdx(next.length - 1);
        return next;
      });
      setStatus('done');
      setStep('result');

      if (payload.guidance?.cueId) {
        void voicePlayerRef.current?.speakCue(payload.guidance.cueId);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatus('idle');
        return;
      }
      setStatus('error');
      setErrorMessage(
        'Network error while reaching the Parallax server. Your last valid comparison was preserved.'
      );
    }
  };

  const handleLockReferenceFile = async (file: File) => {
    setErrorMessage(null);
    try {
      const prepared = await preparePhotoForComparison(file);
      voicePlayerRef.current?.cancelForNewShot(true);
      setReferencePhoto(prepared);
      setAttempts([]);
      setActiveAttemptIdx(0);
      setStatus('idle');
      setStep('handoff');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not read that photo.'
      );
    }
  };

  const handleSelectTrialFile = async (file: File) => {
    if (!referencePhoto) return;
    setErrorMessage(null);
    try {
      const prepared = await preparePhotoForComparison(file);
      await analyzePair(referencePhoto, prepared);
    } catch (err) {
      // Preserve last valid comparison if replacement upload fails
      setStatus('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not read that replacement photo. Your previous comparison is still available.'
      );
    }
  };

  const handleTrySample = async () => {
    setErrorMessage(null);
    setLoadingSample(true);
    voicePlayerRef.current?.cancelForNewShot(true);
    try {
      const infoRes = await fetch('/api/sample');
      if (!infoRes.ok) throw new Error('Could not load sample metadata.');
      const info = (await infoRes.json()) as SamplePairInfo;

      const [refRes, trialRes] = await Promise.all([
        fetch(info.referenceUrl),
        fetch(info.trialUrl),
      ]);
      if (!refRes.ok || !trialRes.ok) {
        throw new Error('Could not download sample images.');
      }
      const [refBlob, trialBlob] = await Promise.all([
        refRes.blob(),
        trialRes.blob(),
      ]);

      const refFile = new File([refBlob], 'sample-reference.jpg', {
        type: 'image/jpeg',
      });
      const trialFile = new File([trialBlob], 'sample-trial.jpg', {
        type: 'image/jpeg',
      });

      const [refPrepared, trialPrepared] = await Promise.all([
        preparePhotoForComparison(refFile),
        preparePhotoForComparison(trialFile),
      ]);

      setReferencePhoto(refPrepared);
      setAttempts([]);
      setActiveAttemptIdx(0);
      attemptIdRef.current = 0;
      await analyzePair(refPrepared, trialPrepared, 'Sample trial');
    } catch (err) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not run sample comparison.'
      );
    } finally {
      setLoadingSample(false);
    }
  };

  const handleResetReference = () => {
    abortRef.current?.abort();
    voicePlayerRef.current?.cancelForNewShot(true);
    setReferencePhoto(null);
    setAttempts([]);
    setActiveAttemptIdx(0);
    attemptIdRef.current = 0;
    setStatus('idle');
    setErrorMessage(null);
    setWhyOpen(false);
    setAnchorEditorOpen(false);
    setCalibratedOverride(null);
    setStep('start');
  };

  const handleConfirmManualAnchors = (
    near: LandmarkCorrespondence,
    far: LandmarkCorrespondence
  ) => {
    if (!activeAttempt || !activeResult) {
      setAnchorEditorOpen(false);
      return;
    }

    const updatedGuidance = evaluateQualitativeGeometry({
      referenceImage: activeResult.referenceImage,
      trialImage: activeResult.trialImage,
      nearLandmark: { ...near, manuallyConfirmed: true },
      farLandmark: { ...far, manuallyConfirmed: true },
    });

    const updatedResult: CompareSuccessResponse = {
      ...activeResult,
      matched: true,
      nearLandmark: near,
      farLandmark: far,
      guidance: updatedGuidance,
    };

    setAttempts((prev) =>
      prev.map((a, idx) =>
        idx === activeAttemptIdx ? { ...a, result: updatedResult } : a
      )
    );
    setAnchorEditorOpen(false);

    if (updatedGuidance.cueId) {
      void voicePlayerRef.current?.speakCue(updatedGuidance.cueId);
    }
  };

  const handleCancelCompare = () => {
    abortRef.current?.abort();
    voicePlayerRef.current?.cancelForNewShot(false);
    setStatus('idle');
  };

  // Hidden file inputs shared across steps
  const hiddenInputs = (
    <>
      <input
        ref={refCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLockReferenceFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={refInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        className="sr-only-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLockReferenceFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={trialCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleSelectTrialFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={trialUploadInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        className="sr-only-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleSelectTrialFile(f);
          e.target.value = '';
        }}
      />
    </>
  );

  const referenceOverlays: LandmarkOverlayItem[] = [];
  const trialOverlays: LandmarkOverlayItem[] = [];
  if (activeResult?.matched && activeResult.nearLandmark && activeResult.farLandmark) {
    referenceOverlays.push(
      {
        role: 'near',
        label: activeResult.nearLandmark.label,
        box: activeResult.nearLandmark.referenceBox,
      },
      {
        role: 'far',
        label: activeResult.farLandmark.label,
        box: activeResult.farLandmark.referenceBox,
      }
    );
    trialOverlays.push(
      {
        role: 'near',
        label: activeResult.nearLandmark.label,
        box: activeResult.nearLandmark.trialBox,
      },
      {
        role: 'far',
        label: activeResult.farLandmark.label,
        box: activeResult.farLandmark.trialBox,
      }
    );
  }

  return (
    <div className="app-shell">
      {hiddenInputs}

      <header className="top-bar">
        <div className="top-bar-row">
          <div className="brand-lockup">
            <span className="brand-dot" aria-hidden="true" />
            <h1 className="brand-title">Parallax</h1>
            <span className="brand-tag">Photo Handoff</span>
          </div>

          {referencePhoto && (
            <button
              type="button"
              className="chip-btn"
              onClick={handleResetReference}
            >
              Reset reference
            </button>
          )}
        </div>
        <p className="brand-lead">
          Set up the shot, hand over your phone, and let Parallax guide the other
          person back to your exact framing.
        </p>
      </header>

      <main className="main-content">
        {/* Global analyzing indicator */}
        {status === 'comparing' && (
          <div className="status-banner status-banner--matched" role="status">
            <div className="matched-header">
              <strong>Analyzing static near &amp; far landmarks with Gemini…</strong>
              <button
                type="button"
                className="chip-btn"
                onClick={handleCancelCompare}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Global error banner (preserves previous comparison) */}
        {errorMessage && (
          <div className="status-banner status-banner--error" role="alert">
            <div className="status-banner-body">
              <strong>Action could not complete</strong>
              <p>{errorMessage}</p>
            </div>
            {referencePhoto && activeAttempt && (
              <button
                type="button"
                className="retry-btn"
                onClick={() => void analyzePair(referencePhoto, activeAttempt.photo, activeAttempt.label)}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* STEP 1: START / LOCK REFERENCE */}
        {step === 'start' && (
          <section className="hero-card">
            <span className="step-badge">STEP 1 · SET UP YOUR SHOT</span>
            <h2 className="hero-title">
              “I set up this photo. Now I want to be in it.”
            </h2>
            <p className="hero-copy">
              Include one rigid foreground object near the subject and one visible
              background landmark. Parallax ignores people and pose changes.
            </p>

            <div className="hero-actions">
              <button
                type="button"
                className="compare-btn"
                onClick={() => setStep('live-lock')}
              >
                Lock this framing (Camera)
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => refCameraInputRef.current?.click()}
              >
                Native camera still
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => refInputRef.current?.click()}
              >
                Choose a reference
              </button>
            </div>

            <div className="sample-strip">
              <div>
                <strong>Want to see it work immediately?</strong>
                <p className="photo-card-subtitle">
                  Runs a real two-depth parallax pair through Gemini 4 Hydrogen + deterministic geometry.
                </p>
              </div>
              <button
                type="button"
                className="retry-btn"
                disabled={loadingSample || status === 'comparing'}
                onClick={handleTrySample}
              >
                {loadingSample ? 'Loading sample…' : 'Try a sample'}
              </button>
            </div>

            <p className="privacy-disclosure">
              <strong>Privacy notice:</strong> Selected stills are sent to Google
              Gemini in memory for landmark comparison and are never stored on the
              Parallax server.
            </p>
          </section>
        )}

        {/* LIVE CAMERA: LOCK REFERENCE */}
        {step === 'live-lock' && (
          <LiveCameraView
            mode="lock-reference"
            referencePhoto={null}
            isAnalyzing={false}
            onCaptureForCheck={() => {}}
            onLockReference={(still) => {
              const prepared = capturedStillToPrepared(still, 'reference-locked.jpg');
              setReferencePhoto(prepared);
              setAttempts([]);
              setActiveAttemptIdx(0);
              setStep('handoff');
            }}
            onFallbackUpload={() => refInputRef.current?.click()}
            onExit={() => setStep('start')}
          />
        )}

        {/* STEP 2: DISTINCT HAND OFF PHONE SCREEN */}
        {step === 'handoff' && referencePhoto && (
          <section className="handoff-card">
            <span className="step-badge">STEP 2 · HAND OFF PHONE</span>
            <h2 className="hero-title">Hand your phone to the photographer</h2>
            <p className="hero-copy">
              Your reference framing is locked below. Ask them to stand where they
              think the shot was taken and take a trial photo.
            </p>

            <div className="handoff-preview-row">
              <div className="handoff-thumb-wrap">
                <img
                  src={referencePhoto.previewUrl}
                  alt="Locked reference thumbnail"
                  className="handoff-thumb"
                />
                <span className="handoff-thumb-badge">LOCKED REFERENCE</span>
              </div>

              <div className="handoff-actions">
                <button
                  type="button"
                  className="compare-btn"
                  disabled={status === 'comparing'}
                  onClick={() => trialCameraInputRef.current?.click()}
                >
                  Take a trial shot
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={status === 'comparing'}
                  onClick={() => setStep('live-trial')}
                >
                  Live overlay camera
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={status === 'comparing'}
                  onClick={() => trialUploadInputRef.current?.click()}
                >
                  Upload trial photo
                </button>
              </div>
            </div>

            <VoiceControls
              state={voiceState}
              onToggleEnabled={() =>
                voicePlayerRef.current?.setEnabled(!voiceState.enabled)
              }
              onToggleMuted={() =>
                voicePlayerRef.current?.setMuted(!voiceState.muted)
              }
              onVolumeChange={(v) => voicePlayerRef.current?.setVolume(v)}
              onReplay={() => void voicePlayerRef.current?.replayLastCue()}
            />
          </section>
        )}

        {/* LIVE CAMERA: HANDOFF OVERLAY */}
        {step === 'live-trial' && referencePhoto && (
          <LiveCameraView
            mode="handoff-trial"
            referencePhoto={referencePhoto}
            nearLandmark={latestResult?.nearLandmark}
            farLandmark={latestResult?.farLandmark}
            lastCueHeadline={latestResult?.guidance?.headline ?? null}
            isAnalyzing={status === 'comparing'}
            onCaptureForCheck={(still) => {
              const prepared = capturedStillToPrepared(still, 'live-check.jpg');
              void analyzePair(referencePhoto, prepared, 'Live framing check');
            }}
            onCaptureFinalSave={(still) => {
              const prepared = capturedStillToPrepared(still, 'parallax-final.jpg');
              downloadOriginalPhoto(prepared);
            }}
            onFallbackUpload={() => trialUploadInputRef.current?.click()}
            onExit={() => setStep(attempts.length > 0 ? 'result' : 'handoff')}
          />
        )}

        {/* STEP 3: RESULT SCREEN */}
        {step === 'result' && referencePhoto && activeAttempt && (
          <div className="result-stack">
            {/* Primary Deterministic Cue Banner + Voice */}
            {activeResult?.guidance && (
              <section
                className={`cue-hero cue-hero--${activeResult.guidance.severity}`}
                aria-live="polite"
              >
                <div className="cue-hero-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="step-badge">
                      {calibratedOverride?.stable && !calibratedOverride.fallbackToQualitative
                        ? 'CALIBRATED METRIC CUE'
                        : activeResult.guidance.severity === 'ready'
                          ? 'FRAMING READY'
                          : activeResult.guidance.severity === 'adjust'
                            ? 'CAMERA CORRECTION'
                            : 'NEEDS CLEARER ANCHORS'}
                    </span>
                    {activeResult.guidance.manuallyConfirmed && (
                      <span className="model-chip" style={{ color: '#34d399', borderColor: 'rgba(52, 211, 153, 0.45)' }}>
                        ✓ Anchors Manually Confirmed
                      </span>
                    )}
                  </div>
                  <span className="model-chip">{activeResult.model}</span>
                </div>
                <h2 className="cue-headline">
                  {calibratedOverride?.stable && !calibratedOverride.fallbackToQualitative
                    ? calibratedOverride.headline
                    : activeResult.guidance.headline}
                </h2>
                {calibratedOverride?.stable && !calibratedOverride.fallbackToQualitative ? (
                  <p className="cue-followup">{activeResult.guidance.headline}</p>
                ) : (
                  activeResult.guidance.followUp && (
                    <p className="cue-followup">{activeResult.guidance.followUp}</p>
                  )
                )}

                {/* Visual Near vs Far Scale Badges right next to the cue (Prompt 3) */}
                {(activeResult.guidance.measurements.sNear !== null ||
                  activeResult.guidance.measurements.sFar !== null ||
                  activeResult.guidance.needsManualConfirmation ||
                  activeResult.guidance.severity === 'unclear') && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      marginTop: '6px',
                      marginBottom: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {activeResult.guidance.measurements.sNear !== null && (
                        <span
                          className="model-chip"
                          style={{
                            borderColor: 'rgba(34, 211, 238, 0.5)',
                            color: '#22d3ee',
                            fontSize: '0.78rem',
                          }}
                        >
                          Near scale: {activeResult.guidance.measurements.sNear.toFixed(2)}×
                        </span>
                      )}
                      {activeResult.guidance.measurements.sFar !== null && (
                        <span
                          className="model-chip"
                          style={{
                            borderColor: 'rgba(251, 191, 36, 0.5)',
                            color: '#fbbf24',
                            fontSize: '0.78rem',
                          }}
                        >
                          Far scale: {activeResult.guidance.measurements.sFar.toFixed(2)}×
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className={
                        activeResult.guidance.needsManualConfirmation ||
                        activeResult.guidance.severity === 'unclear'
                          ? 'retry-btn'
                          : 'chip-btn'
                      }
                      onClick={() => setAnchorEditorOpen(true)}
                    >
                      {activeResult.guidance.needsManualConfirmation ||
                      activeResult.guidance.severity === 'unclear'
                        ? 'Confirm / Adjust Anchors'
                        : 'Adjust anchors'}
                    </button>
                  </div>
                )}

                <VoiceControls
                  state={voiceState}
                  onToggleEnabled={() =>
                    voicePlayerRef.current?.setEnabled(!voiceState.enabled)
                  }
                  onToggleMuted={() =>
                    voicePlayerRef.current?.setMuted(!voiceState.muted)
                  }
                  onVolumeChange={(v) => voicePlayerRef.current?.setVolume(v)}
                  onReplay={() => void voicePlayerRef.current?.replayLastCue()}
                />
              </section>
            )}

            {/* Retake Action Bar (keeps reference locked!) */}
            <div className="retake-bar">
              <button
                type="button"
                className="compare-btn"
                disabled={status === 'comparing'}
                onClick={() => trialCameraInputRef.current?.click()}
              >
                Retake trial shot
              </button>
              <button
                type="button"
                className="secondary-btn"
                disabled={status === 'comparing'}
                onClick={() => setStep('live-trial')}
              >
                Live overlay
              </button>
              <button
                type="button"
                className="secondary-btn"
                disabled={status === 'comparing'}
                onClick={() => trialUploadInputRef.current?.click()}
              >
                Upload retake
              </button>
            </div>

            {/* Attempt Switcher (Earlier vs Corrected) + View Mode Tabs */}
            <div className="view-controls-row">
              {attempts.length > 1 && (
                <div className="pill-group" role="tablist" aria-label="Trial attempts">
                  {attempts.map((a, idx) => (
                    <button
                      key={a.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === activeAttemptIdx}
                      className={`chip-btn ${idx === activeAttemptIdx ? 'chip-btn--primary' : ''}`}
                      onClick={() => setActiveAttemptIdx(idx)}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="pill-group" role="tablist" aria-label="Comparison view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'wipe'}
                  className={`chip-btn ${viewMode === 'wipe' ? 'chip-btn--primary' : ''}`}
                  onClick={() => setViewMode('wipe')}
                >
                  Wipe compare
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'anchors'}
                  className={`chip-btn ${viewMode === 'anchors' ? 'chip-btn--primary' : ''}`}
                  onClick={() => setViewMode('anchors')}
                >
                  Side-by-side anchors
                </button>
              </div>
            </div>

            {/* Main Visual Comparison */}
            {viewMode === 'wipe' ? (
              <WipeCompare
                reference={referencePhoto}
                trial={activeAttempt.photo}
                trialLabel={activeAttempt.label}
                nearLandmark={activeResult?.nearLandmark}
                farLandmark={activeResult?.farLandmark}
                sNear={activeResult?.guidance?.measurements.sNear}
                sFar={activeResult?.guidance?.measurements.sFar}
                showAnchors={showWipeAnchors}
                onToggleAnchors={() => setShowWipeAnchors((v) => !v)}
                onSaveTrial={() => downloadOriginalPhoto(activeAttempt.photo)}
              />
            ) : (
              <div className="stages-grid">
                <PhotoStage
                  stepBadge="IMAGE 1 · REFERENCE"
                  title="Locked Reference"
                  subtitle="Target framing"
                  photo={referencePhoto}
                  disabled={status === 'comparing'}
                  overlays={referenceOverlays}
                  onSelectFile={(f) => void handleLockReferenceFile(f)}
                />
                <PhotoStage
                  stepBadge={`IMAGE 2 · ${activeAttempt.label.toUpperCase()}`}
                  title={activeAttempt.label}
                  subtitle="Compared against locked reference"
                  photo={activeAttempt.photo}
                  disabled={status === 'comparing'}
                  overlays={trialOverlays}
                  onSelectFile={(f) => void handleSelectTrialFile(f)}
                />
              </div>
            )}

            {/* Collapsible "Why this cue" measurements panel */}
            {activeResult && (
              <section className="why-card">
                <button
                  type="button"
                  className="disclosure-trigger"
                  onClick={() => setWhyOpen((v) => !v)}
                  aria-expanded={whyOpen}
                >
                  <span>
                    <strong>Why this cue</strong> · Scale ratios &amp; static anchors
                  </span>
                  <span>{whyOpen ? 'Hide' : 'Show'}</span>
                </button>

                {whyOpen && (
                  <div className="why-body">
                    {activeResult.guidance && (
                      <p className="matched-explanation">
                        {activeResult.guidance.why}
                      </p>
                    )}
                    <p className="privacy-disclosure">{activeResult.explanation}</p>

                    {activeResult.matched &&
                      activeResult.nearLandmark &&
                      activeResult.farLandmark && (
                        <div className="anchor-legend">
                          <div className="anchor-item anchor-item--near">
                            <span className="anchor-swatch anchor-swatch--near" />
                            <div>
                              <div className="anchor-role">
                                Near Anchor · S_near ={' '}
                                {activeResult.guidance?.measurements.sNear?.toFixed(2) ?? '—'}×
                              </div>
                              <div className="anchor-name">
                                {activeResult.nearLandmark.label}
                              </div>
                            </div>
                          </div>

                          <div className="anchor-item anchor-item--far">
                            <span className="anchor-swatch anchor-swatch--far" />
                            <div>
                              <div className="anchor-role">
                                Far Anchor · S_far ={' '}
                                {activeResult.guidance?.measurements.sFar?.toFixed(2) ?? '—'}×
                              </div>
                              <div className="anchor-name">
                                {activeResult.farLandmark.label}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </section>
            )}

            {/* Optional Calibrated Mode (Prompt 3) */}
            <CalibratedPanel
              referenceImage={activeResult?.referenceImage ?? null}
              trialImage={activeResult?.trialImage ?? null}
              nearLandmark={activeResult?.nearLandmark ?? null}
              farLandmark={activeResult?.farLandmark ?? null}
              onCalibratedResultChange={setCalibratedOverride}
            />

            {/* Manual Anchor Confirmation & Interactive Adjustment Modal (Prompt 2 & 3) */}
            <AnchorEditorModal
              open={anchorEditorOpen}
              reference={referencePhoto}
              trial={activeAttempt.photo}
              initialNear={activeResult?.nearLandmark ?? null}
              initialFar={activeResult?.farLandmark ?? null}
              onCancel={() => setAnchorEditorOpen(false)}
              onConfirm={handleConfirmManualAnchors}
            />
          </div>
        )}
      </main>
    </div>
  );
};
