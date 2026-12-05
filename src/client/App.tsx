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
  DEFAULT_GUIDANCE_LANGUAGE,
  GUIDANCE_LANGUAGES,
  getLocalizedCalibratedHeadline,
  getLocalizedGuidanceCopy,
  isSupportedGuidanceLanguage,
  type GuidanceLanguage,
} from '../shared/voiceCues';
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
import { TechnicalView } from './components/TechnicalView';
import { SamplePreviewStrip } from './components/SamplePreviewStrip';
import { LiveTalkbackBar } from './components/LiveTalkbackBar';
import { PoseMatchCard } from './components/PoseMatchCard';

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

const GUIDANCE_LANG_STORAGE_KEY = 'parallax.guidanceLanguage';

function loadInitialLanguage(): GuidanceLanguage {
  try {
    const saved = window.localStorage.getItem(GUIDANCE_LANG_STORAGE_KEY);
    if (isSupportedGuidanceLanguage(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_GUIDANCE_LANGUAGE;
}

export const App: React.FC = () => {
  const [guidanceLanguage, setGuidanceLanguage] = useState<GuidanceLanguage>(
    loadInitialLanguage
  );
  const [step, setStep] = useState<FlowStep>('start');
  const [referencePhoto, setReferencePhoto] = useState<PreparedPhoto | null>(null);
  const [attempts, setAttempts] = useState<TrialAttempt[]>([]);
  const [activeAttemptIdx, setActiveAttemptIdx] = useState<number>(0);

  const [status, setStatus] = useState<CompareStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'wipe' | 'anchors' | 'tech'>('wipe');
  const lastStandardViewRef = useRef<'wipe' | 'anchors'>('wipe');
  const [showWipeAnchors, setShowWipeAnchors] = useState(true);
  const [whyOpen, setWhyOpen] = useState(false);
  const [showStartGrid, setShowStartGrid] = useState(true);
  const [loadingSample, setLoadingSample] = useState(false);
  const [sampleScenario, setSampleScenario] = useState<
    'stepped-back' | 'too-close' | 'aligned'
  >('stepped-back');
  const [compareElapsedMs, setCompareElapsedMs] = useState(0);
  const [anchorEditorOpen, setAnchorEditorOpen] = useState(false);
  const [calibratedOverride, setCalibratedOverride] =
    useState<CalibratedAxialResult | null>(null);

  const [voiceState, setVoiceState] = useState<VoicePlayerState>(() => ({
    enabled: false,
    muted: false,
    volume: 1.0,
    language: loadInitialLanguage(),
    status: 'idle',
    lastCueId: null,
    lastPhrase: null,
    lastModel: null,
    lastLatencyMs: null,
    errorMessage: null,
  }));

  const abortRef = useRef<AbortController | null>(null);
  const voicePlayerRef = useRef<ReturnType<typeof createVoiceCuePlayer> | null>(null);
  const attemptIdRef = useRef(0);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const refCameraInputRef = useRef<HTMLInputElement | null>(null);
  const trialCameraInputRef = useRef<HTMLInputElement | null>(null);
  const trialUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const player = createVoiceCuePlayer({
      initialLanguage: guidanceLanguage,
      onStateChange: setVoiceState,
    });
    voicePlayerRef.current = player;
    return () => {
      abortRef.current?.abort();
      player.cancelForNewShot(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLanguageChange = (nextLang: GuidanceLanguage) => {
    setGuidanceLanguage(nextLang);
    try {
      window.localStorage.setItem(GUIDANCE_LANG_STORAGE_KEY, nextLang);
    } catch {
      // ignore storage errors
    }
    voicePlayerRef.current?.setLanguage(nextLang);
  };

  const isAnalyzing = status === 'comparing' || loadingSample;

  useEffect(() => {
    if (!isAnalyzing) {
      setCompareElapsedMs(0);
      return;
    }
    const startedAt = performance.now();
    setCompareElapsedMs(0);
    const id = window.setInterval(() => {
      setCompareElapsedMs(performance.now() - startedAt);
    }, 200);
    return () => window.clearInterval(id);
  }, [isAnalyzing]);

  useEffect(() => {
    if (step !== 'result' || anchorEditorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setViewMode((prev) =>
          prev === 'tech' ? lastStandardViewRef.current : 'tech'
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step, anchorEditorOpen]);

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

  const handleTrySample = async (
    scenarioOverride?: 'stepped-back' | 'too-close' | 'aligned'
  ) => {
    const scenario = scenarioOverride ?? sampleScenario;
    abortRef.current?.abort();
    const sampleController = new AbortController();
    abortRef.current = sampleController;

    setErrorMessage(null);
    setLoadingSample(true);
    voicePlayerRef.current?.cancelForNewShot(true);
    try {
      const infoRes = await fetch(
        `/api/sample?scenario=${encodeURIComponent(scenario)}`,
        { signal: sampleController.signal }
      );
      if (!infoRes.ok) throw new Error('Could not load sample metadata.');
      const info = (await infoRes.json()) as SamplePairInfo;

      const [refRes, trialRes] = await Promise.all([
        fetch(info.referenceUrl, { signal: sampleController.signal }),
        fetch(info.trialUrl, { signal: sampleController.signal }),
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

      if (sampleController.signal.aborted) {
        return;
      }

      setReferencePhoto(refPrepared);
      setAttempts([]);
      setActiveAttemptIdx(0);
      attemptIdRef.current = 0;
      const scenarioLabel =
        scenario === 'too-close'
          ? 'Sample · Too close'
          : scenario === 'aligned'
            ? 'Sample · Aligned'
            : 'Sample · Stepped back';
      await analyzePair(refPrepared, trialPrepared, scenarioLabel);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStatus('idle');
        return;
      }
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
    setLoadingSample(false);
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
    setLoadingSample(false);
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

      <header className="nav-bar">
        <div className="nav-bar-inner">
          <div className="brand-lockup">
            <span className="brand-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="11.5" fill="#06b6d4" fillOpacity="0.18" />
                <circle cx="12" cy="12" r="6.9" fill="#06b6d4" />
              </svg>
            </span>
            <h1 className="brand-title">Parallax</h1>
          </div>

          <div className="stage-stepper" aria-label="Handoff progress">
            <span className={`stepper-dot ${step === 'start' || step === 'live-lock' ? 'is-active' : 'is-done'}`}>
              Lock
            </span>
            <span className="stepper-sep" aria-hidden="true">›</span>
            <span className={`stepper-dot ${step === 'handoff' || step === 'live-trial' ? 'is-active' : step === 'result' ? 'is-done' : ''}`}>
              Handoff
            </span>
            <span className="stepper-sep" aria-hidden="true">›</span>
            <span className={`stepper-dot ${step === 'result' ? 'is-active' : ''}`}>
              Compare
            </span>
          </div>

          <div className="nav-actions">
            <select
              className="lang-select lang-select--nav"
              value={guidanceLanguage}
              onChange={(e) =>
                handleLanguageChange(e.target.value as GuidanceLanguage)
              }
              aria-label="Guidance language"
              title="Guidance language"
            >
              {GUIDANCE_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.nativeLabel}
                </option>
              ))}
            </select>
            {referencePhoto && (
              <button
                type="button"
                className="chip-btn"
                onClick={handleResetReference}
              >
                New
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="main-content">
        {/* Global analyzing indicator */}
        {isAnalyzing && (
          <div className="status-banner status-banner--analyzing" role="status">
            <div className="analyzing-row">
              <span className="apple-spinner" aria-hidden="true" />
              <span>
                {loadingSample && status !== 'comparing'
                  ? 'Loading example photos…'
                  : compareElapsedMs < 1400
                    ? 'Normalizing photos…'
                    : compareElapsedMs < 6500
                      ? 'Matching depth anchors with Gemini…'
                      : 'Solving framing geometry…'}
              </span>
              <span className="analyzing-elapsed">
                {(compareElapsedMs / 1000).toFixed(1)}s
              </span>
            </div>
            <button
              type="button"
              className="chip-btn"
              onClick={handleCancelCompare}
            >
              Cancel
            </button>
          </div>
        )}

        {/* Global error banner (preserves previous comparison) */}
        {errorMessage && (
          <div className="status-banner status-banner--error" role="alert">
            <div className="status-banner-body">
              <strong>Could not complete</strong>
              <p>{errorMessage}</p>
            </div>
            {referencePhoto && activeAttempt ? (
              <button
                type="button"
                className="retry-btn"
                onClick={() => void analyzePair(referencePhoto, activeAttempt.photo, activeAttempt.label)}
              >
                Retry
              </button>
            ) : (
              <button
                type="button"
                className="retry-btn"
                disabled={loadingSample || status === 'comparing'}
                onClick={() => void handleTrySample()}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* STEP 1: iOS CAMERA-FIRST VIEWFINDER STAGE (mirrors RootHandoffView.swift) */}
        {step === 'start' && !isAnalyzing && (
          <section className="ios-stage-shell">
            <div
              className="ios-viewfinder-card"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file && file.type.startsWith('image/')) {
                  void handleLockReferenceFile(file);
                }
              }}
            >
              {/* Subtle rule-of-thirds viewfinder grid */}
              {showStartGrid && (
                <div className="vf-grid" aria-hidden="true">
                  <span className="vf-line vf-line--v1" />
                  <span className="vf-line vf-line--v2" />
                  <span className="vf-line vf-line--h1" />
                  <span className="vf-line vf-line--h2" />
                </div>
              )}

              {/* Corner reticle brackets */}
              <span className="vf-bracket vf-bracket--tl" aria-hidden="true" />
              <span className="vf-bracket vf-bracket--tr" aria-hidden="true" />
              <span className="vf-bracket vf-bracket--bl" aria-hidden="true" />
              <span className="vf-bracket vf-bracket--br" aria-hidden="true" />

              {/* Top minimal viewfinder bar */}
              <div className="vf-top-bar">
                <span className="vf-status-pill">
                  <span className="vf-status-dot" aria-hidden="true" />
                  Ready to Lock
                </span>
                <button
                  type="button"
                  className={`vf-icon-btn ${showStartGrid ? 'is-on' : ''}`}
                  onClick={() => setShowStartGrid((v) => !v)}
                  aria-label="Toggle viewfinder grid"
                  title="Toggle grid"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
                  </svg>
                </button>
              </div>

              {/* Center optical reticle + minimal cue */}
              <button
                type="button"
                className="vf-center vf-center-trigger"
                onClick={() => setStep('live-lock')}
              >
                <div className="vf-reticle" aria-hidden="true">
                  <span className="vf-reticle-ring" />
                  <span className="vf-reticle-cross-h" />
                  <span className="vf-reticle-cross-v" />
                </div>
                <p className="vf-cue-title">Frame your shot, then lock</p>
                <p className="vf-cue-sub">Open camera or drop a photo here</p>
              </button>

              {/* Apple Camera Shutter Dock (exact iOS RootHandoffView layout) */}
              <div className="vf-shutter-dock">
                <button
                  type="button"
                  className="vf-dock-side-btn"
                  onClick={() => refInputRef.current?.click()}
                  aria-label="Choose reference photo from library"
                >
                  <span className="vf-dock-tile">
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <path d="m21 15-5-5L5 21" />
                    </svg>
                  </span>
                  <span className="vf-dock-label">Library</span>
                </button>

                <button
                  type="button"
                  className="vf-shutter-btn"
                  onClick={() => setStep('live-lock')}
                  aria-label="Open camera to lock framing"
                >
                  <span className="vf-shutter-inner">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M18 10h-1V7a5 5 0 0 0-10 0v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2ZM9 7a3 3 0 0 1 6 0v3H9V7Z" />
                    </svg>
                  </span>
                </button>

                <button
                  type="button"
                  className="vf-dock-side-btn"
                  onClick={() => refCameraInputRef.current?.click()}
                  aria-label="Capture reference still with native camera"
                >
                  <span className="vf-dock-tile">
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                      <circle cx="12" cy="13" r="3" />
                    </svg>
                  </span>
                  <span className="vf-dock-label">Still</span>
                </button>
              </div>
            </div>

            {/* Visual-first real photo demo pair with on-image optical overlays */}
            <SamplePreviewStrip
              scenario={sampleScenario}
              disabled={isAnalyzing}
              loading={loadingSample}
              onSelectScenario={setSampleScenario}
              onRunSample={(id) => void handleTrySample(id)}
            />

            <p className="privacy-footnote">
              Photos are analyzed in memory by Gemini and never stored.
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

        {/* STEP 2: HANDOFF CARD (mirrors HandoffCardView.swift) */}
        {step === 'handoff' && referencePhoto && (
          <section className="handoff-card">
            <div className="handoff-photo-frame">
              <img
                src={referencePhoto.previewUrl}
                alt="Locked reference thumbnail"
                className="handoff-thumb"
              />
              <span className="handoff-thumb-badge">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M18 10h-1V7a5 5 0 0 0-10 0v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2ZM9 7a3 3 0 0 1 6 0v3H9V7Z" />
                </svg>
                Locked
              </span>
            </div>

            <div className="handoff-copy-block">
              <h2 className="handoff-title">Hand to your photographer</h2>
              <p className="handoff-subtitle">
                Step into the frame. Parallax guides them back to your exact spot.
              </p>
            </div>

            <div className="voice-card-standalone">
              <VoiceControls
                state={voiceState}
                onToggleEnabled={() =>
                  voicePlayerRef.current?.setEnabled(!voiceState.enabled)
                }
                onToggleMuted={() =>
                  voicePlayerRef.current?.setMuted(!voiceState.muted)
                }
                onVolumeChange={(v) => voicePlayerRef.current?.setVolume(v)}
                onLanguageChange={handleLanguageChange}
                onReplay={() => void voicePlayerRef.current?.replayLastCue()}
              />
            </div>

            <div className="handoff-actions-stack">
              <button
                type="button"
                className="compare-btn"
                disabled={status === 'comparing'}
                onClick={() => setStep('live-trial')}
              >
                Start Guidance
              </button>
              <div className="handoff-actions-row">
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={status === 'comparing'}
                  onClick={() => trialCameraInputRef.current?.click()}
                >
                  Take Still
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={status === 'comparing'}
                  onClick={() => trialUploadInputRef.current?.click()}
                >
                  Choose Photo
                </button>
              </div>
            </div>
          </section>
        )}

        {/* LIVE CAMERA: HANDOFF OVERLAY */}
        {step === 'live-trial' && referencePhoto && (
          <LiveCameraView
            mode="handoff-trial"
            referencePhoto={referencePhoto}
            lastAnalyzedTrialPhoto={activeAttempt?.photo ?? null}
            nearLandmark={latestResult?.nearLandmark}
            farLandmark={latestResult?.farLandmark}
            lastCueHeadline={
              latestResult?.guidance
                ? getLocalizedGuidanceCopy(
                    latestResult.guidance.cueId,
                    guidanceLanguage
                  ).headline
                : null
            }
            guidanceLanguage={guidanceLanguage}
            isAnalyzing={status === 'comparing'}
            onCaptureForCheck={(still) => {
              const prepared = capturedStillToPrepared(still, 'live-check.jpg');
              void analyzePair(referencePhoto, prepared, 'Live framing check');
            }}
            onCaptureFinalSave={(still) => {
              const prepared = capturedStillToPrepared(still, 'parallax-final.jpg');
              downloadOriginalPhoto(prepared);
            }}
            onStableVoiceCue={(cueId) => {
              void voicePlayerRef.current?.queueCue(cueId);
            }}
            onTrackingLost={() => {
              voicePlayerRef.current?.cancelForNewShot(false);
            }}
            onFallbackUpload={() => trialUploadInputRef.current?.click()}
            onExit={() => setStep(attempts.length > 0 ? 'result' : 'handoff')}
          />
        )}

        {/* STEP 3: PHOTO-FIRST RESULT SCREEN (mirrors ResultWipeView.swift) */}
        {step === 'result' && referencePhoto && activeAttempt && (
          <div className="result-stack">
            {/* Compact iOS Top Toolbar: Attempts + Segmented View Switcher */}
            <div className="result-toolbar">
              <div className="result-toolbar-left">
                <button
                  type="button"
                  className="chip-btn"
                  disabled={status === 'comparing'}
                  onClick={() => setStep('live-trial')}
                >
                  ‹ Live
                </button>
                {attempts.length > 1 && (
                  <div className="segmented-control" role="tablist" aria-label="Trial attempts">
                    {attempts.map((a, idx) => (
                      <button
                        key={a.id}
                        type="button"
                        role="tab"
                        aria-selected={idx === activeAttemptIdx}
                        className={`segmented-item ${idx === activeAttemptIdx ? 'is-selected' : ''}`}
                        onClick={() => setActiveAttemptIdx(idx)}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="segmented-control" role="tablist" aria-label="Comparison view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'wipe'}
                  className={`segmented-item ${viewMode === 'wipe' ? 'is-selected' : ''}`}
                  onClick={() => {
                    lastStandardViewRef.current = 'wipe';
                    setViewMode('wipe');
                  }}
                >
                  Wipe
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'anchors'}
                  className={`segmented-item ${viewMode === 'anchors' ? 'is-selected' : ''}`}
                  onClick={() => {
                    lastStandardViewRef.current = 'anchors';
                    setViewMode('anchors');
                  }}
                >
                  Split
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'tech'}
                  className={`segmented-item ${viewMode === 'tech' ? 'is-selected' : ''}`}
                  onClick={() =>
                    setViewMode((prev) =>
                      prev === 'tech' ? lastStandardViewRef.current : 'tech'
                    )
                  }
                  title="Toggle Inspector (T)"
                >
                  Inspector <kbd className="kbd-hint">T</kbd>
                </button>
              </div>
            </div>

            {/* Hero Visual Comparison — immediately above the fold */}
            {viewMode === 'tech' ? (
              <TechnicalView
                referencePhoto={referencePhoto}
                trialPhoto={activeAttempt.photo}
                trialLabel={activeAttempt.label}
                result={activeResult}
                voiceState={voiceState}
                calibratedResult={calibratedOverride}
              />
            ) : viewMode === 'wipe' ? (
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
                  stepBadge="Reference"
                  title="Locked Reference"
                  subtitle="Target framing"
                  photo={referencePhoto}
                  disabled={status === 'comparing'}
                  overlays={referenceOverlays}
                  onSelectFile={(f) => void handleLockReferenceFile(f)}
                />
                <PhotoStage
                  stepBadge={activeAttempt.label}
                  title={activeAttempt.label}
                  subtitle="Compared against reference"
                  photo={activeAttempt.photo}
                  disabled={status === 'comparing'}
                  overlays={trialOverlays}
                  onSelectFile={(f) => void handleSelectTrialFile(f)}
                />
              </div>
            )}

            {/* Compact iOS Bottom Cue & Action Dock (mirrors ResultWipeView bottomBar) */}
            {activeResult?.guidance && (
              <section
                className={`cue-dock cue-dock--${activeResult.guidance.severity}`}
                aria-live="polite"
              >
                <div className="cue-dock-main">
                  <div className="cue-dock-copy">
                    <div className="cue-status-group">
                      <span
                        className={`status-dot status-dot--${activeResult.guidance.severity}`}
                        aria-hidden="true"
                      />
                      <h2 className="cue-headline">
                        {calibratedOverride?.stable && !calibratedOverride.fallbackToQualitative
                          ? getLocalizedCalibratedHeadline(
                              calibratedOverride,
                              guidanceLanguage
                            )
                          : getLocalizedGuidanceCopy(
                              activeResult.guidance.cueId,
                              guidanceLanguage
                            ).headline}
                      </h2>
                      {activeResult.guidance.manuallyConfirmed && (
                        <span className="model-chip model-chip--confirmed">✓ Verified</span>
                      )}
                    </div>
                    {(() => {
                      const localizedCue = getLocalizedGuidanceCopy(
                        activeResult.guidance.cueId,
                        guidanceLanguage
                      );
                      const followUpText =
                        calibratedOverride?.stable && !calibratedOverride.fallbackToQualitative
                          ? localizedCue.headline
                          : localizedCue.followUp ??
                            (guidanceLanguage === 'en-US'
                              ? activeResult.guidance.followUp
                              : undefined);
                      return followUpText ? (
                        <p className="cue-followup">{followUpText}</p>
                      ) : null;
                    })()}
                  </div>

                  <div className="cue-dock-pills">
                    {activeResult.guidance.measurements.sNear !== null && (
                      <span className="scale-pill">
                        <span className="scale-dot scale-dot--near" aria-hidden="true" />
                        {activeResult.guidance.measurements.sNear.toFixed(2)}×
                      </span>
                    )}
                    {activeResult.guidance.measurements.sFar !== null && (
                      <span className="scale-pill">
                        <span className="scale-dot scale-dot--far" aria-hidden="true" />
                        {activeResult.guidance.measurements.sFar.toFixed(2)}×
                      </span>
                    )}
                    <button
                      type="button"
                      className={
                        activeResult.guidance.needsManualConfirmation ||
                        activeResult.guidance.severity === 'unclear'
                          ? 'chip-btn chip-btn--tinted'
                          : 'chip-btn'
                      }
                      onClick={() => setAnchorEditorOpen(true)}
                    >
                      Anchors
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
                  onLanguageChange={handleLanguageChange}
                  onReplay={() => void voicePlayerRef.current?.replayLastCue()}
                />

                <LiveTalkbackBar
                  context={{
                    cueId: activeResult.guidance.cueId,
                    headline: activeResult.guidance.headline,
                    followUp: activeResult.guidance.followUp,
                    why: activeResult.guidance.why,
                    nearLabel: activeResult.nearLandmark?.label ?? null,
                    farLabel: activeResult.farLandmark?.label ?? null,
                    sNear: activeResult.guidance.measurements.sNear,
                    sFar: activeResult.guidance.measurements.sFar,
                    parallaxRatio:
                      activeResult.guidance.measurements.parallaxRatio,
                    calibratedHeadline:
                      calibratedOverride?.stable &&
                      !calibratedOverride.fallbackToQualitative
                        ? calibratedOverride.headline
                        : null,
                  }}
                  contextKey={`${activeAttempt.id}-${activeResult.guidance.cueId}-${activeResult.guidance.manuallyConfirmed ? 'm' : 'a'}`}
                  muted={voiceState.muted}
                  volume={voiceState.volume}
                  onStopOtherAudio={() =>
                    voicePlayerRef.current?.cancelForNewShot(false)
                  }
                />

                <div className="result-primary-actions">
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={status === 'comparing'}
                    onClick={() => trialCameraInputRef.current?.click()}
                  >
                    Retake
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={status === 'comparing'}
                    onClick={() => trialUploadInputRef.current?.click()}
                  >
                    Upload
                  </button>
                  <button
                    type="button"
                    className="compare-btn"
                    onClick={() => downloadOriginalPhoto(activeAttempt.photo)}
                  >
                    Save Photo
                  </button>
                </div>
              </section>
            )}

            {/* Compact Collapsible Details & Calibrated Mode */}
            <div className="details-group">
              {activeResult && (
                <section className="why-card">
                  <button
                    type="button"
                    className="disclosure-trigger"
                    onClick={() => setWhyOpen((v) => !v)}
                    aria-expanded={whyOpen}
                  >
                    <span className="disclosure-title-group">
                      <span className="disclosure-title">Framing Details</span>
                      <span className="disclosure-subtitle">
                        {activeResult.model} · Scale ratios &amp; anchors
                      </span>
                    </span>
                    <span className={`disclosure-chevron ${whyOpen ? 'is-open' : ''}`} aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </span>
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
                                  Near · {activeResult.guidance?.measurements.sNear?.toFixed(2) ?? '—'}×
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
                                  Far · {activeResult.guidance?.measurements.sFar?.toFixed(2) ?? '—'}×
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

              <CalibratedPanel
                referenceImage={activeResult?.referenceImage ?? null}
                trialImage={activeResult?.trialImage ?? null}
                nearLandmark={activeResult?.nearLandmark ?? null}
                farLandmark={activeResult?.farLandmark ?? null}
                onCalibratedResultChange={setCalibratedOverride}
              />

              <PoseMatchCard
                referenceUrl={referencePhoto.previewUrl}
                trialUrl={activeAttempt.photo.previewUrl}
                referenceImage={activeResult?.referenceImage ?? null}
                trialImage={activeResult?.trialImage ?? null}
                cameraCueId={activeResult?.guidance?.cueId ?? null}
                onSkipPose={() => downloadOriginalPhoto(activeAttempt.photo)}
              />
            </div>

            {/* Manual Anchor Confirmation & Interactive Adjustment Modal */}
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
