import React, { useEffect, useId, useRef, useState } from 'react';
import type { GuidanceCueId } from '../../shared/geometry';
import type { LandmarkCorrespondence } from '../../shared/types';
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

export const LiveCameraView: React.FC<LiveCameraViewProps> = ({
  mode,
  referencePhoto,
  lastAnalyzedTrialPhoto,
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
  const trackerRef = useRef<ReturnType<typeof createContinuousTrackerController> | null>(null);
  const voiceCbRef = useRef({ onStableVoiceCue, onTrackingLost });
  voiceCbRef.current = { onStableVoiceCue, onTrackingLost };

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

  useEffect(() => {
    const controller = createLiveCameraController(setCamState);
    controllerRef.current = controller;
    const tracker = createContinuousTrackerController({
      onStateChange: setTrackDiag,
      onStableVoiceCue: (cueId) => voiceCbRef.current.onStableVoiceCue?.(cueId),
      onTrackingLost: () => voiceCbRef.current.onTrackingLost?.(),
    });
    trackerRef.current = tracker;
    // Auto-start rear camera immediately when entering full-screen camera view
    if (videoRef.current) {
      void controller.start(videoRef.current);
    }
    return () => {
      tracker.stop();
      trackerRef.current = null;
      controller.stop();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (camState.status !== 'active' || isAnalyzing) {
      trackerRef.current?.stop();
    }
  }, [camState.status, isAnalyzing]);

  const effectiveNearLandmark: LandmarkCorrespondence | null =
    nearLandmark ??
    (referencePhoto
      ? {
          label: 'Foreground',
          referenceBox: { xmin: 240, ymin: 540, xmax: 760, ymax: 880 },
          trialBox: { xmin: 240, ymin: 540, xmax: 760, ymax: 880 },
        }
      : null);

  const effectiveFarLandmark: LandmarkCorrespondence | null =
    farLandmark ??
    (referencePhoto
      ? {
          label: 'Background',
          referenceBox: { xmin: 200, ymin: 100, xmax: 800, ymax: 440 },
          trialBox: { xmin: 200, ymin: 100, xmax: 800, ymax: 440 },
        }
      : null);

  const handleStartLocalTracking = async () => {
    setCaptureError(null);
    setTrackingPausedByUser(false);
    if (
      !videoRef.current ||
      !trackerRef.current ||
      !referencePhoto ||
      !effectiveNearLandmark ||
      !effectiveFarLandmark
    ) {
      return;
    }

    const seedUrl =
      nearLandmark && farLandmark && lastAnalyzedTrialPhoto?.previewUrl
        ? lastAnalyzedTrialPhoto.previewUrl
        : referencePhoto.previewUrl;

    let seedImg: HTMLImageElement | null = null;
    if (seedUrl) {
      try {
        seedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Seed load failed'));
          el.src = seedUrl;
        });
      } catch {
        seedImg = null;
      }
    }

    const res = trackerRef.current.start({
      videoElement: videoRef.current,
      seedSource: seedImg,
      referenceImage: {
        width: referencePhoto.width,
        height: referencePhoto.height,
      },
      nearLandmark: effectiveNearLandmark,
      farLandmark: effectiveFarLandmark,
    });
    if (!res.ok && res.reason) {
      setCaptureError(res.reason);
    }
  };

  // Auto-start real-time local live guidance as soon as the handoff camera is active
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
    if (trackDiag.state === 'idle') {
      void handleStartLocalTracking();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    camState.status,
    isAnalyzing,
    trackingPausedByUser,
    referencePhoto?.previewUrl,
    nearLandmark?.label,
    farLandmark?.label,
  ]);

  const handleStart = async () => {
    setCaptureError(null);
    if (!videoRef.current || !controllerRef.current) return;
    await controllerRef.current.start(videoRef.current);
  };

  const handleStopAndExit = () => {
    trackerRef.current?.stop();
    controllerRef.current?.stop();
    onExit();
  };

  const targetAspect =
    mode === 'handoff-trial' &&
    referencePhoto &&
    referencePhoto.width > 0 &&
    referencePhoto.height > 0
      ? referencePhoto.width / referencePhoto.height
      : undefined;

  const captureCurrent = async (action: 'lock' | 'check' | 'save') => {
    if (isCapturing) return;
    setCaptureError(null);
    if (!controllerRef.current) return;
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
          {mode === 'handoff-trial' && nearLandmark && (
            <rect
              x={nearLandmark.referenceBox.xmin}
              y={nearLandmark.referenceBox.ymin}
              width={nearLandmark.referenceBox.xmax - nearLandmark.referenceBox.xmin}
              height={nearLandmark.referenceBox.ymax - nearLandmark.referenceBox.ymin}
              fill="none"
              stroke="#5AC8FA"
              strokeWidth={2}
              strokeDasharray="6 5"
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
          {mode === 'handoff-trial' && farLandmark && (
            <rect
              x={farLandmark.referenceBox.xmin}
              y={farLandmark.referenceBox.ymin}
              width={farLandmark.referenceBox.xmax - farLandmark.referenceBox.xmin}
              height={farLandmark.referenceBox.ymax - farLandmark.referenceBox.ymin}
              fill="none"
              stroke="#FFD60A"
              strokeWidth={2}
              strokeDasharray="6 5"
              vectorEffect="non-scaling-stroke"
              rx={10}
            />
          )}
          {mode === 'handoff-trial' &&
            trackDiag.state === 'tracking' &&
            trackDiag.trackedNearBox && (
              <rect
                x={trackDiag.trackedNearBox.xmin}
                y={trackDiag.trackedNearBox.ymin}
                width={trackDiag.trackedNearBox.xmax - trackDiag.trackedNearBox.xmin}
                height={trackDiag.trackedNearBox.ymax - trackDiag.trackedNearBox.ymin}
                fill="rgba(90, 200, 250, 0.14)"
                stroke="#5AC8FA"
                strokeWidth={2.8}
                vectorEffect="non-scaling-stroke"
                rx={10}
              />
            )}
          {mode === 'handoff-trial' &&
            trackDiag.state === 'tracking' &&
            trackDiag.trackedFarBox && (
              <rect
                x={trackDiag.trackedFarBox.xmin}
                y={trackDiag.trackedFarBox.ymin}
                width={trackDiag.trackedFarBox.xmax - trackDiag.trackedFarBox.xmin}
                height={trackDiag.trackedFarBox.ymax - trackDiag.trackedFarBox.ymin}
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
            <span className="ios-cam-cue-dot" aria-hidden="true" style={{ background: '#34c759' }} />
            <span>
              {getLocalizedGuidanceCopy(trackDiag.guidance.cueId, guidanceLanguage).headline}{' '}
              <em style={{ opacity: 0.72, fontStyle: 'normal', fontSize: '0.78em' }}>
                · Live {trackDiag.fps.toFixed(0)}Hz
              </em>
            </span>
          </div>
        ) : trackDiag.state === 'lost' ? (
          <div className="ios-cam-cue-pill" role="status">
            <span className="ios-cam-cue-dot" aria-hidden="true" style={{ background: '#ff9500' }} />
            <span>Tracking lost — tap shutter to re-analyze</span>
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
              trackDiag.state === 'tracking' ? (
                <button
                  type="button"
                  className="ios-glass-pill-btn"
                  onClick={() => {
                    setTrackingPausedByUser(true);
                    trackerRef.current?.stop();
                  }}
                >
                  Live · {trackDiag.fps > 0 ? `${trackDiag.fps.toFixed(0)} fps` : 'On'}
                </button>
              ) : trackDiag.state === 'lost' ? (
                <button
                  type="button"
                  className="ios-white-pill-btn"
                  disabled={isAnalyzing || isCapturing}
                  onClick={() => void handleStartLocalTracking()}
                >
                  Re-lock Live
                </button>
              ) : (
                <button
                  type="button"
                  className="ios-glass-pill-btn"
                  disabled={isAnalyzing || isCapturing}
                  onClick={() => void handleStartLocalTracking()}
                >
                  Start Live
                </button>
              )
            )}
          </div>

          <p className="ios-cam-hint">
            {mode === 'lock-reference'
              ? 'Frame your shot, then lock'
              : isAnalyzing
                ? 'Analyzing framing…'
                : 'Align ghost overlay, then tap shutter'}
          </p>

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
