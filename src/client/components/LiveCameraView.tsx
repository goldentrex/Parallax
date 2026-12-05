import React, { useEffect, useId, useRef, useState } from 'react';
import type {
  GuidanceCueId,
  QualitativeGeometryResult,
} from '../../shared/geometry';
import type {
  CompareResponse,
  LandmarkCorrespondence,
} from '../../shared/types';
import {
  DEFAULT_GUIDANCE_LANGUAGE,
  getLocalizedGuidanceCopy,
  type GuidanceLanguage,
} from '../../shared/voiceCues';
import {
  createContinuousTrackerController,
  type ContinuousTrackerDiagnostics,
} from '../lib/continuousTracker';
import {
  createLiveCameraController,
  type CapturedStill,
  type LiveCameraState,
} from '../lib/liveCamera';
import type { PreparedPhoto } from '../lib/normalizeUpload';

interface LiveCameraViewProps {
  mode: 'lock-reference' | 'handoff-trial';
  referencePhoto: PreparedPhoto | null;
  lastAnalyzedTrialPhoto?: PreparedPhoto | null;
  nearLandmark?: LandmarkCorrespondence | null;
  farLandmark?: LandmarkCorrespondence | null;
  lastCueHeadline?: string | null;
  guidanceLanguage?: GuidanceLanguage;
  isAnalyzing: boolean;
  onCaptureForCheck: (still: CapturedStill) => void;
  onCaptureFinalSave?: (still: CapturedStill) => void;
  onLockReference?: (still: CapturedStill) => void;
  onStableVoiceCue?: (cueId: GuidanceCueId) => void;
  onTrackingLost?: () => void;
  onFallbackUpload: () => void;
  onExit: () => void;
}

type LiveGroundPhase = 'idle' | 'grounding' | 'grounded' | 'no-match' | 'error';

const LIVE_GROUND_MIN_GAP_MS = 1500;
const LIVE_GROUND_RETRY_AFTER_FALLBACK_MS = 1800;
const LIVE_GROUND_RETRY_NO_MATCH_MS = 2200;
const LIVE_GROUND_RETRY_ERROR_MS = 3500;
const CAMERA_SETTLE_DELAY_MS = 150;
const LIVE_GROUND_MAX_DIM = 640;
const LIVE_GROUND_JPEG_QUALITY = 0.72;

async function downscaleBlobForLive(
  sourceBlob: Blob,
  maxDimension = LIVE_GROUND_MAX_DIM,
  quality = LIVE_GROUND_JPEG_QUALITY
): Promise<Blob> {
  try {
    let drawSource: CanvasImageSource | null = null;
    let width = 0;
    let height = 0;
    let cleanup: (() => void) | undefined;

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(sourceBlob);
      drawSource = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      cleanup = () => bitmap.close();
    } else {
      const url = URL.createObjectURL(sourceBlob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('decode failed'));
          el.src = url;
        });
        drawSource = img;
        width = img.naturalWidth;
        height = img.naturalHeight;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    try {
      if (!drawSource || width <= 0 || height <= 0) return sourceBlob;
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      if (scale >= 0.98) return sourceBlob;
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return sourceBlob;
      ctx.drawImage(drawSource, 0, 0, targetW, targetH);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
      );
      return blob ?? sourceBlob;
    } finally {
      cleanup?.();
    }
  } catch {
    return sourceBlob;
  }
}

export const LiveCameraView: React.FC<LiveCameraViewProps> = ({
  mode,
  referencePhoto,
  lastAnalyzedTrialPhoto: _lastAnalyzedTrialPhoto,
  nearLandmark,
  farLandmark,
  lastCueHeadline,
  guidanceLanguage = DEFAULT_GUIDANCE_LANGUAGE,
  isAnalyzing,
  onCaptureForCheck,
  onCaptureFinalSave,
  onLockReference,
  onStableVoiceCue,
  onTrackingLost,
  onFallbackUpload,
  onExit,
}) => {
  const opacitySliderId = useId();
  const zoomSliderId = useId();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ghostImgRef = useRef<HTMLImageElement | null>(null);
  const controllerRef = useRef<ReturnType<typeof createLiveCameraController> | null>(null);
  const [camState, setCamState] = useState<LiveCameraState>({
    status: 'idle',
    errorMessage: null,
    videoWidth: 0,
    videoHeight: 0,
    facingMode: 'environment',
    zoom: null,
  });
  const [overlayOpacity, setOverlayOpacity] = useState(0.36);
  const [isPeekingReference, setIsPeekingReference] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [trackingPausedByUser, setTrackingPausedByUser] = useState(false);
  const [groundPhase, setGroundPhase] = useState<LiveGroundPhase>('idle');
  const [groundMessage, setGroundMessage] = useState<string | null>(null);
  const [groundedNear, setGroundedNear] = useState<LandmarkCorrespondence | null>(null);
  const [groundedFar, setGroundedFar] = useState<LandmarkCorrespondence | null>(null);
  const [groundedGuidance, setGroundedGuidance] =
    useState<QualitativeGeometryResult | null>(null);

  const trackerRef = useRef<ReturnType<typeof createContinuousTrackerController> | null>(null);
  const voiceCbRef = useRef({ onStableVoiceCue, onTrackingLost });
  voiceCbRef.current = { onStableVoiceCue, onTrackingLost };
  const groundAbortRef = useRef<AbortController | null>(null);
  const groundSeqRef = useRef(0);
  const regroundTimerRef = useRef<number | null>(null);
  const lastGroundAtRef = useRef(0);
  const lastGeminiSpokenCueRef = useRef<GuidanceCueId | null>(null);
  const runLiveGroundRef = useRef<() => Promise<void>>(async () => {});
  const compactRefCacheRef = useRef<{ previewUrl: string; blob: Blob } | null>(null);

  const [trackDiag, setTrackDiag] = useState<ContinuousTrackerDiagnostics>({
    state: 'idle',
    firstCueLatencyMs: null,
    fps: 0,
    inliersNear: 0,
    inliersFar: 0,
    lostReason: null,
    guidance: null,
    trackedNearBox: null,
    trackedFarBox: null,
  });

  const clearGroundedState = () => {
    setGroundedNear(null);
    setGroundedFar(null);
    setGroundedGuidance(null);
  };

  const cancelPendingGround = () => {
    groundSeqRef.current += 1;
    if (regroundTimerRef.current !== null) {
      window.clearTimeout(regroundTimerRef.current);
      regroundTimerRef.current = null;
    }
    if (groundAbortRef.current) {
      groundAbortRef.current.abort();
      groundAbortRef.current = null;
    }
  };

  const scheduleReground = (delayMs: number) => {
    if (regroundTimerRef.current !== null) {
      window.clearTimeout(regroundTimerRef.current);
      regroundTimerRef.current = null;
    }
    const elapsed = Date.now() - lastGroundAtRef.current;
    const waitMs = Math.max(delayMs, Math.max(0, LIVE_GROUND_MIN_GAP_MS - elapsed));
    regroundTimerRef.current = window.setTimeout(() => {
      regroundTimerRef.current = null;
      void runLiveGroundRef.current();
    }, waitMs);
  };

  useEffect(() => {
    const controller = createLiveCameraController(setCamState);
    controllerRef.current = controller;
    const tracker = createContinuousTrackerController({
      onStateChange: setTrackDiag,
      onStableVoiceCue: (cueId) => {
        lastGeminiSpokenCueRef.current = cueId;
        voiceCbRef.current.onStableVoiceCue?.(cueId);
      },
      onTrackingLost: () => {
        setGroundedNear(null);
        setGroundedFar(null);
        setGroundedGuidance(null);
        voiceCbRef.current.onTrackingLost?.();
      },
    });
    trackerRef.current = tracker;
    // Auto-start rear camera immediately when entering full-screen camera view
    if (videoRef.current) {
      void controller.start(videoRef.current);
    }
    return () => {
      cancelPendingGround();
      tracker.stop();
      trackerRef.current = null;
      controller.stop();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (camState.status !== 'active' || isAnalyzing) {
      cancelPendingGround();
      trackerRef.current?.stop();
    }
  }, [camState.status, isAnalyzing]);

  const targetAspect =
    mode === 'handoff-trial' &&
    referencePhoto &&
    referencePhoto.width > 0 &&
    referencePhoto.height > 0
      ? referencePhoto.width / referencePhoto.height
      : undefined;

  const runLiveGround = async () => {
    if (
      mode !== 'handoff-trial' ||
      !referencePhoto ||
      !controllerRef.current ||
      !videoRef.current ||
      !trackerRef.current ||
      isAnalyzing ||
      trackingPausedByUser ||
      videoRef.current.videoWidth <= 0 ||
      videoRef.current.videoHeight <= 0 ||
      videoRef.current.readyState < 2
    ) {
      return;
    }

    cancelPendingGround();
    trackerRef.current.stop();
    const seq = ++groundSeqRef.current;
    const abortController = new AbortController();
    groundAbortRef.current = abortController;
    lastGroundAtRef.current = Date.now();

    setCaptureError(null);
    setGroundPhase('grounding');
    setGroundMessage(null);

    let still: CapturedStill | null = null;
    try {
      const refBlobPromise =
        compactRefCacheRef.current?.previewUrl === referencePhoto.previewUrl
          ? Promise.resolve(compactRefCacheRef.current.blob)
          : downscaleBlobForLive(referencePhoto.normalizedBlob).then((blob) => {
              compactRefCacheRef.current = {
                previewUrl: referencePhoto.previewUrl,
                blob,
              };
              return blob;
            });

      const [capturedStill, compactRefBlob] = await Promise.all([
        controllerRef.current.captureStill({
          targetAspectRatio: targetAspect,
          maxDimension: LIVE_GROUND_MAX_DIM,
          quality: LIVE_GROUND_JPEG_QUALITY,
        }),
        refBlobPromise,
      ]);
      still = capturedStill;

      if (seq !== groundSeqRef.current) {
        URL.revokeObjectURL(still.previewUrl);
        return;
      }

      const formData = new FormData();
      formData.append('reference', compactRefBlob, 'reference-live.jpg');
      formData.append('trial', still.blob, 'live-ground.jpg');

      const response = await fetch('/api/compare?mode=live', {
        method: 'POST',
        body: formData,
        signal: abortController.signal,
      });

      if (seq !== groundSeqRef.current) {
        URL.revokeObjectURL(still.previewUrl);
        return;
      }

      let payload: CompareResponse | null = null;
      try {
        payload = (await response.json()) as CompareResponse;
      } catch {
        payload = null;
      }

      if (!response.ok || !payload || !payload.ok) {
        URL.revokeObjectURL(still.previewUrl);
        clearGroundedState();
        setGroundPhase('error');
        setGroundMessage('Live sync paused — tap Re-lock');
        scheduleReground(LIVE_GROUND_RETRY_ERROR_MS);
        return;
      }

      if (
        !payload.matched ||
        !payload.nearLandmark ||
        !payload.farLandmark ||
        !payload.guidance
      ) {
        URL.revokeObjectURL(still.previewUrl);
        clearGroundedState();
        setGroundPhase('no-match');
        setGroundMessage('Align with ghost overlay to lock');
        scheduleReground(LIVE_GROUND_RETRY_NO_MATCH_MS);
        return;
      }

      setGroundedNear(payload.nearLandmark);
      setGroundedFar(payload.farLandmark);
      setGroundedGuidance(payload.guidance);
      setGroundPhase('grounded');
      setGroundMessage(null);

      // Load the exact captured live frame as KLT seed so local 11Hz tracking locks immediately
      let seedImg: HTMLImageElement | null = null;
      try {
        seedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Seed load failed'));
          el.src = still!.previewUrl;
        });
      } catch {
        seedImg = null;
      } finally {
        URL.revokeObjectURL(still.previewUrl);
        still = null;
      }

      if (seq !== groundSeqRef.current || !videoRef.current || !trackerRef.current) {
        return;
      }

      const refSource =
        ghostImgRef.current &&
        ghostImgRef.current.complete &&
        ghostImgRef.current.naturalWidth > 0
          ? ghostImgRef.current
          : null;

      const res = trackerRef.current.start({
        videoElement: videoRef.current,
        seedSource: seedImg,
        referenceSource: refSource,
        referenceImage: {
          width: referencePhoto.width,
          height: referencePhoto.height,
        },
        nearLandmark: payload.nearLandmark,
        farLandmark: payload.farLandmark,
      });

      if (!res.ok) {
        // User moved during Gemini roundtrip or live visual check rejected lock:
        // never speak HOLD_CLOSE on an unverified fallback frame; auto-refresh shortly.
        const cueId = payload.guidance.cueId;
        if (
          !cueId.startsWith('UNCLEAR_') &&
          cueId !== 'HOLD_CLOSE' &&
          cueId !== lastGeminiSpokenCueRef.current
        ) {
          lastGeminiSpokenCueRef.current = cueId;
          voiceCbRef.current.onStableVoiceCue?.(cueId);
        }
        scheduleReground(LIVE_GROUND_RETRY_AFTER_FALLBACK_MS);
      }
    } catch (err) {
      if (still) {
        URL.revokeObjectURL(still.previewUrl);
      }
      if (
        seq !== groundSeqRef.current ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      clearGroundedState();
      setGroundPhase('error');
      setGroundMessage('Live sync paused — tap Re-lock');
      scheduleReground(LIVE_GROUND_RETRY_ERROR_MS);
    }
  };
  runLiveGroundRef.current = runLiveGround;

  const handleManualRelock = () => {
    setCaptureError(null);
    if (trackingPausedByUser) {
      setTrackingPausedByUser(false);
      return;
    }
    void runLiveGroundRef.current();
  };

  // Auto-start inline Gemini live grounding once the handoff camera is active & ready
  useEffect(() => {
    if (
      mode !== 'handoff-trial' ||
      camState.status !== 'active' ||
      camState.videoWidth <= 0 ||
      camState.videoHeight <= 0 ||
      isAnalyzing ||
      trackingPausedByUser ||
      !referencePhoto
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void runLiveGroundRef.current();
    }, CAMERA_SETTLE_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    camState.status,
    camState.videoWidth,
    camState.videoHeight,
    camState.facingMode,
    isAnalyzing,
    trackingPausedByUser,
    referencePhoto?.previewUrl,
  ]);

  // Seamlessly re-ground via Gemini whenever local optical flow loses lock during movement/occlusion
  useEffect(() => {
    if (
      mode !== 'handoff-trial' ||
      camState.status !== 'active' ||
      isAnalyzing ||
      trackingPausedByUser ||
      !referencePhoto
    ) {
      return;
    }
    if (
      trackDiag.state === 'lost' &&
      groundPhase === 'grounded' &&
      regroundTimerRef.current === null
    ) {
      scheduleReground(850);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackDiag.state, groundPhase, mode, camState.status, isAnalyzing, trackingPausedByUser]);

  const handleStart = async () => {
    setCaptureError(null);
    if (!videoRef.current || !controllerRef.current) return;
    await controllerRef.current.start(videoRef.current);
  };

  const handleStopAndExit = () => {
    cancelPendingGround();
    trackerRef.current?.stop();
    controllerRef.current?.stop();
    onExit();
  };

  const activeNearLandmark = groundedNear ?? nearLandmark ?? null;
  const activeFarLandmark = groundedFar ?? farLandmark ?? null;
  const liveNearBox =
    trackDiag.state === 'tracking' && trackDiag.trackedNearBox
      ? trackDiag.trackedNearBox
      : groundPhase === 'grounded' && groundedNear
        ? groundedNear.trialBox
        : null;
  const liveFarBox =
    trackDiag.state === 'tracking' && trackDiag.trackedFarBox
      ? trackDiag.trackedFarBox
      : groundPhase === 'grounded' && groundedFar
        ? groundedFar.trialBox
        : null;

  const activeGuidance =
    trackDiag.state === 'tracking' && trackDiag.guidance
      ? trackDiag.guidance
      : groundPhase === 'grounded'
        ? groundedGuidance
        : null;
  const activeCueDotColor =
    activeGuidance?.severity === 'ready'
      ? '#34c759'
      : activeGuidance?.severity === 'adjust'
        ? '#5ac8fa'
        : '#ff9500';

  const captureCurrent = async (action: 'lock' | 'check' | 'save') => {
    if (isCapturing) return;
    setCaptureError(null);
    if (!controllerRef.current) return;
    if (action === 'check') {
      cancelPendingGround();
      trackerRef.current?.stop();
    }
    setIsCapturing(true);
    try {
      const still = await controllerRef.current.captureStill({
        targetAspectRatio: targetAspect,
        maxDimension: 1280,
        quality: 0.85,
      });
      if (action === 'lock') {
        onLockReference?.(still);
      } else if (action === 'check') {
        onCaptureForCheck(still);
      } else {
        onCaptureFinalSave?.(still);
      }
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Could not capture frame from camera.'
      );
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <section className="ios-cam-fullscreen" aria-label="Live camera viewfinder">
      {/* Full-bleed edge-to-edge camera video */}
      <video
        ref={videoRef}
        className="ios-cam-video"
        playsInline
        muted
        autoPlay
      />

      {/* Translucent ghost reference overlay (full-bleed cover) */}
      {mode === 'handoff-trial' && referencePhoto && camState.status === 'active' && (
        <img
          ref={ghostImgRef}
          src={referencePhoto.previewUrl}
          alt="Translucent reference guide"
          className="ios-cam-ghost"
          style={{ opacity: isPeekingReference ? 0.92 : overlayOpacity }}
          draggable={false}
        />
      )}

      {/* Rule-of-thirds grid, center reticle & anchor guides */}
      {camState.status === 'active' && (
        <svg
          className="ios-cam-svg"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {showGrid && (
            <>
              <line x1="333.3" y1="0" x2="333.3" y2="1000" stroke="rgba(255,255,255,0.25)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="666.7" y1="0" x2="666.7" y2="1000" stroke="rgba(255,255,255,0.25)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="333.3" x2="1000" y2="333.3" stroke="rgba(255,255,255,0.25)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1="666.7" x2="1000" y2="666.7" stroke="rgba(255,255,255,0.25)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </>
          )}
          <line x1="472" y1="500" x2="528" y2="500" stroke="rgba(255,255,255,0.75)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          <line x1="500" y1="472" x2="500" y2="528" stroke="rgba(255,255,255,0.75)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          {mode === 'handoff-trial' && activeNearLandmark && (
            <rect
              x={activeNearLandmark.referenceBox.xmin}
              y={activeNearLandmark.referenceBox.ymin}
              width={activeNearLandmark.referenceBox.xmax - activeNearLandmark.referenceBox.xmin}
              height={activeNearLandmark.referenceBox.ymax - activeNearLandmark.referenceBox.ymin}
              fill="none"
              stroke="#5AC8FA"
              strokeWidth={2}
              strokeDasharray="6 5"
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
          {mode === 'handoff-trial' && activeFarLandmark && (
            <rect
              x={activeFarLandmark.referenceBox.xmin}
              y={activeFarLandmark.referenceBox.ymin}
              width={activeFarLandmark.referenceBox.xmax - activeFarLandmark.referenceBox.xmin}
              height={activeFarLandmark.referenceBox.ymax - activeFarLandmark.referenceBox.ymin}
              fill="none"
              stroke="#FFD60A"
              strokeWidth={2}
              strokeDasharray="6 5"
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
          {mode === 'handoff-trial' && liveNearBox && (
            <rect
              x={liveNearBox.xmin}
              y={liveNearBox.ymin}
              width={liveNearBox.xmax - liveNearBox.xmin}
              height={liveNearBox.ymax - liveNearBox.ymin}
              fill="rgba(90, 200, 250, 0.14)"
              stroke="#5AC8FA"
              strokeWidth={2.8}
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
          {mode === 'handoff-trial' && liveFarBox && (
            <rect
              x={liveFarBox.xmin}
              y={liveFarBox.ymin}
              width={liveFarBox.xmax - liveFarBox.xmin}
              height={liveFarBox.ymax - liveFarBox.ymin}
              fill="rgba(255, 214, 10, 0.14)"
              stroke="#FFD60A"
              strokeWidth={2.8}
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
        </svg>
      )}

      {/* Eased top & bottom scrims (matching AppTheme.swift) */}
      <div className="ios-cam-scrim-top" aria-hidden="true" />
      <div className="ios-cam-scrim-bottom" aria-hidden="true" />

      {/* Top HUD Bar */}
      <div className="ios-cam-top-hud">
        <button
          type="button"
          className="ios-glass-circle"
          onClick={handleStopAndExit}
          aria-label="Close camera"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>

        <span className="ios-glass-pill">
          {mode === 'lock-reference' ? 'Lock Reference' : 'Live Guidance'}
        </span>

        <div className="ios-cam-top-right">
          {camState.status === 'active' && (
            <>
              <button
                type="button"
                className={`ios-glass-circle ${showGrid ? 'is-active' : ''}`}
                aria-pressed={showGrid}
                onClick={() => setShowGrid((g) => !g)}
                aria-label="Toggle grid"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
                </svg>
              </button>
              <button
                type="button"
                className="ios-glass-circle"
                onClick={() => {
                  cancelPendingGround();
                  trackerRef.current?.stop();
                  void controllerRef.current?.switchCamera();
                }}
                aria-label="Switch camera"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
                  <path d="M13 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5" />
                  <circle cx="12" cy="12" r="3" />
                  <path d="m18 22-3-3 3-3" />
                  <path d="m6 2 3 3-3 3" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Floating Dynamic Island-style Cue Pill */}
      {mode === 'handoff-trial' &&
        (trackDiag.state === 'tracking' && trackDiag.guidance ? (
          <div className="ios-cam-cue-pill" role="status">
            <span
              className="ios-cam-cue-dot"
              aria-hidden="true"
              style={{ background: activeCueDotColor }}
            />
            <span>
              {getLocalizedGuidanceCopy(trackDiag.guidance.cueId, guidanceLanguage).headline}{' '}
              <em style={{ opacity: 0.72, fontStyle: 'normal', fontSize: '0.78em' }}>
                · Live {trackDiag.fps.toFixed(0)}Hz
              </em>
            </span>
          </div>
        ) : groundPhase === 'no-match' || groundPhase === 'error' ? (
          <div className="ios-cam-cue-pill" role="status">
            <span className="ios-cam-cue-dot" aria-hidden="true" style={{ background: '#ff9500' }} />
            <span>{groundMessage ?? 'Align with ghost overlay to lock'}</span>
          </div>
        ) : groundPhase === 'grounded' && activeGuidance && !trackingPausedByUser ? (
          <div className="ios-cam-cue-pill" role="status">
            <span
              className="ios-cam-cue-dot"
              aria-hidden="true"
              style={{ background: activeCueDotColor }}
            />
            <span>
              {getLocalizedGuidanceCopy(activeGuidance.cueId, guidanceLanguage).headline}{' '}
              <em style={{ opacity: 0.72, fontStyle: 'normal', fontSize: '0.78em' }}>
                · Live
              </em>
            </span>
          </div>
        ) : groundPhase === 'grounding' ? (
          <div className="ios-cam-cue-pill" role="status">
            <span className="ios-cam-cue-dot" aria-hidden="true" style={{ background: '#5ac8fa' }} />
            <span>Locking onto scene…</span>
          </div>
        ) : (
          lastCueHeadline && (
            <div className="ios-cam-cue-pill" role="status">
              <span className="ios-cam-cue-dot" aria-hidden="true" />
              <span>{lastCueHeadline}</span>
            </div>
          )
        ))}

      {/* Camera idle / permission / error overlay */}
      {camState.status !== 'active' && (
        <div className="ios-cam-fallback">
          <div className="ios-cam-fallback-card">
            {camState.status === 'idle' && (
              <>
                <p>Open the camera to frame your shot.</p>
                <button type="button" className="ios-white-pill-btn" onClick={handleStart}>
                  Open Camera
                </button>
              </>
            )}
            {camState.status === 'starting' && (
              <div className="ios-cam-starting">
                <span className="apple-spinner" aria-hidden="true" />
                <span>Opening camera…</span>
              </div>
            )}
            {camState.status === 'suspended' && (
              <>
                <p>{camState.errorMessage}</p>
                <button type="button" className="ios-white-pill-btn" onClick={handleStart}>
                  Resume Camera
                </button>
              </>
            )}
            {(camState.status === 'permission-denied' ||
              camState.status === 'unavailable' ||
              camState.status === 'error') && (
              <>
                <p>{camState.errorMessage}</p>
                <div className="ios-cam-fallback-actions">
                  <button type="button" className="ios-white-pill-btn" onClick={onFallbackUpload}>
                    Choose Photo
                  </button>
                  <button type="button" className="ios-glass-pill-btn" onClick={handleStart}>
                    Try Again
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom Camera HUD + Apple Shutter Dock */}
      {camState.status === 'active' && (
        <div className="ios-cam-bottom-hud">
          {captureError && (
            <p className="ios-cam-error" role="alert">
              {captureError}
            </p>
          )}

          {/* Compact translucent sliders for Ghost Opacity & Hardware Zoom */}
          <div className="ios-cam-sliders">
            {mode === 'handoff-trial' && referencePhoto && (
              <label htmlFor={opacitySliderId} className="ios-cam-slider-pill">
                <span>Ghost {Math.round((isPeekingReference ? 1 : overlayOpacity) * 100)}%</span>
                <input
                  id={opacitySliderId}
                  type="range"
                  min={0}
                  max={85}
                  value={Math.round(overlayOpacity * 100)}
                  onChange={(e) => setOverlayOpacity(Number(e.target.value) / 100)}
                  className="ios-cam-range"
                />
              </label>
            )}

            {camState.zoom && (
              <label htmlFor={zoomSliderId} className="ios-cam-slider-pill">
                <span>{camState.zoom.current.toFixed(1)}×</span>
                <input
                  id={zoomSliderId}
                  type="range"
                  min={camState.zoom.min}
                  max={camState.zoom.max}
                  step={camState.zoom.step}
                  value={camState.zoom.current}
                  onChange={(e) => void controllerRef.current?.setZoom(Number(e.target.value))}
                  className="ios-cam-range"
                />
              </label>
            )}

            {mode === 'handoff-trial' && referencePhoto && (
              trackingPausedByUser ? (
                <button
                  type="button"
                  className="ios-glass-pill-btn"
                  disabled={isAnalyzing || isCapturing}
                  onClick={handleManualRelock}
                >
                  Start Live
                </button>
              ) : trackDiag.state === 'tracking' ? (
                <button
                  type="button"
                  className="ios-glass-pill-btn"
                  onClick={() => {
                    setTrackingPausedByUser(true);
                    cancelPendingGround();
                    trackerRef.current?.stop();
                  }}
                >
                  Live · {trackDiag.fps > 0 ? `${trackDiag.fps.toFixed(0)} fps` : 'On'}
                </button>
              ) : groundPhase === 'grounding' ? (
                <button
                  type="button"
                  className="ios-glass-pill-btn"
                  onClick={() => {
                    setTrackingPausedByUser(true);
                    cancelPendingGround();
                    trackerRef.current?.stop();
                    setGroundPhase('idle');
                  }}
                >
                  Syncing…
                </button>
              ) : (
                <button
                  type="button"
                  className="ios-white-pill-btn"
                  disabled={isAnalyzing || isCapturing}
                  onClick={handleManualRelock}
                >
                  Re-lock Live
                </button>
              )
            )}
          </div>

          {(mode === 'lock-reference' || isAnalyzing) && (
            <p className="ios-cam-hint">
              {mode === 'lock-reference'
                ? 'Frame your shot, then lock'
                : 'Analyzing framing…'}
            </p>
          )}

          {/* Apple Camera Shutter Dock */}
          <div className="ios-cam-shutter-dock">
            {/* Left control */}
            {mode === 'lock-reference' ? (
              <button
                type="button"
                className="ios-cam-side-btn"
                onClick={onFallbackUpload}
                aria-label="Choose photo from library"
              >
                <span className="ios-cam-side-tile">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="3" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <path d="m21 15-5-5L5 21" />
                  </svg>
                </span>
                <span>Library</span>
              </button>
            ) : (
              <button
                type="button"
                className={`ios-cam-side-btn ${isPeekingReference ? 'is-active' : ''}`}
                onPointerDown={() => setIsPeekingReference(true)}
                onPointerUp={() => setIsPeekingReference(false)}
                onPointerLeave={() => setIsPeekingReference(false)}
                onPointerCancel={() => setIsPeekingReference(false)}
              >
                <span className="ios-cam-side-tile">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </span>
                <span>{isPeekingReference ? 'Peeking' : 'Peek Ref'}</span>
              </button>
            )}

            {/* Center Apple Shutter */}
            <button
              type="button"
              className="ios-cam-shutter"
              disabled={isCapturing || (mode === 'handoff-trial' && isAnalyzing)}
              onClick={() =>
                void captureCurrent(mode === 'lock-reference' ? 'lock' : 'check')
              }
              aria-label={mode === 'lock-reference' ? 'Lock reference framing' : 'Check framing'}
            >
              <span className="ios-cam-shutter-core">
                {mode === 'lock-reference' ? (
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18 10h-1V7a5 5 0 0 0-10 0v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2ZM9 7a3 3 0 0 1 6 0v3H9V7Z" />
                  </svg>
                ) : (
                  <span className="ios-cam-shutter-dot" />
                )}
              </span>
            </button>

            {/* Right control */}
            {mode === 'lock-reference' ? (
              <span className="ios-cam-side-spacer" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className="ios-cam-side-btn"
                disabled={isCapturing}
                onClick={() => void captureCurrent('save')}
                aria-label="Save photo directly"
              >
                <span className="ios-cam-side-tile">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </span>
                <span>Save</span>
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
