import React, { useEffect, useId, useRef, useState } from 'react';
import type { LandmarkCorrespondence } from '../../shared/types';
import {
  createLiveCameraController,
  type CapturedStill,
  type LiveCameraState,
} from '../lib/liveCamera';
import type { PreparedPhoto } from '../lib/normalizeUpload';

interface LiveCameraViewProps {
  mode: 'lock-reference' | 'handoff-trial';
  referencePhoto: PreparedPhoto | null;
  nearLandmark?: LandmarkCorrespondence | null;
  farLandmark?: LandmarkCorrespondence | null;
  lastCueHeadline?: string | null;
  isAnalyzing: boolean;
  onCaptureForCheck: (still: CapturedStill) => void;
  onCaptureFinalSave?: (still: CapturedStill) => void;
  onLockReference?: (still: CapturedStill) => void;
  onFallbackUpload: () => void;
  onExit: () => void;
}

export const LiveCameraView: React.FC<LiveCameraViewProps> = ({
  mode,
  referencePhoto,
  nearLandmark,
  farLandmark,
  lastCueHeadline,
  isAnalyzing,
  onCaptureForCheck,
  onCaptureFinalSave,
  onLockReference,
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
  const [overlayOpacity, setOverlayOpacity] = useState(0.38);
  const [isPeekingReference, setIsPeekingReference] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  useEffect(() => {
    const controller = createLiveCameraController(setCamState);
    controllerRef.current = controller;
    return () => {
      controller.stop();
      controllerRef.current = null;
    };
  }, []);

  const handleStart = async () => {
    setCaptureError(null);
    if (!videoRef.current || !controllerRef.current) return;
    await controllerRef.current.start(videoRef.current);
  };

  const handleStopAndExit = () => {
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

  const aspectNum = targetAspect ?? 3 / 4;
  const aspectStyle = (
    targetAspect && referencePhoto
      ? {
          aspectRatio: `${referencePhoto.width} / ${referencePhoto.height}`,
          '--stage-aspect': String(aspectNum),
        }
      : {
          aspectRatio: '3 / 4',
          '--stage-aspect': String(aspectNum),
        }
  ) as React.CSSProperties;

  return (
    <section className="live-camera-card" aria-label="Live camera framing overlay">
      <div className="live-camera-header">
        <div>
          <span className="step-badge">
            {mode === 'lock-reference' ? 'LIVE CAMERA · LOCK REFERENCE' : 'LIVE CAMERA · HANDOFF OVERLAY'}
          </span>
          <h2 className="photo-card-title">
            {mode === 'lock-reference'
              ? 'Frame your reference shot'
              : 'Align live view with translucent reference'}
          </h2>
        </div>
        <button type="button" className="chip-btn" onClick={handleStopAndExit}>
          Exit camera
        </button>
      </div>

      {lastCueHeadline && mode === 'handoff-trial' && (
        <div className="live-cue-pin" role="status">
          <span className="live-cue-tag">From last analyzed frame</span>
          <strong>{lastCueHeadline}</strong>
        </div>
      )}

      <div className="viewfinder-well live-well">
        <div className="aspect-stage live-stage" style={aspectStyle}>
          <video
            ref={videoRef}
            className="live-video"
            playsInline
            muted
            autoPlay
          />

          {/* Translucent reference overlay (same object-fit: cover basis) */}
          {mode === 'handoff-trial' && referencePhoto && camState.status === 'active' && (
            <img
              src={referencePhoto.previewUrl}
              alt="Translucent reference guide"
              className="live-ref-overlay"
              style={{ opacity: isPeekingReference ? 1 : overlayOpacity }}
              draggable={false}
            />
          )}

          {/* Center reticle + optional rule-of-thirds grid + near/far reference anchor guides */}
          {camState.status === 'active' && (
            <svg
              className="bbox-overlay"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {showGrid && (
                <>
                  <line x1="333.3" y1="0" x2="333.3" y2="1000" stroke="rgba(255,255,255,0.28)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <line x1="666.7" y1="0" x2="666.7" y2="1000" stroke="rgba(255,255,255,0.28)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <line x1="0" y1="333.3" x2="1000" y2="333.3" stroke="rgba(255,255,255,0.28)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <line x1="0" y1="666.7" x2="1000" y2="666.7" stroke="rgba(255,255,255,0.28)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                </>
              )}
              <line x1="470" y1="500" x2="530" y2="500" stroke="rgba(255,255,255,0.75)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              <line x1="500" y1="470" x2="500" y2="530" stroke="rgba(255,255,255,0.75)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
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
            </svg>
          )}

          {camState.status !== 'active' && (
            <div className="live-overlay-prompt">
              {camState.status === 'idle' && (
                <>
                  <p>Tap below to open the rear camera with your framing overlay.</p>
                  <button type="button" className="compare-btn" onClick={handleStart}>
                    Start rear camera
                  </button>
                </>
              )}
              {camState.status === 'starting' && <p>Opening rear camera…</p>}
              {camState.status === 'suspended' && (
                <>
                  <p>{camState.errorMessage}</p>
                  <button type="button" className="compare-btn" onClick={handleStart}>
                    Resume camera
                  </button>
                </>
              )}
              {(camState.status === 'permission-denied' ||
                camState.status === 'unavailable' ||
                camState.status === 'error') && (
                <>
                  <p>{camState.errorMessage}</p>
                  <div className="compare-controls">
                    <button type="button" className="compare-btn" onClick={onFallbackUpload}>
                      Use still capture / upload instead
                    </button>
                    <button type="button" className="secondary-btn" onClick={handleStart}>
                      Try camera again
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {camState.status === 'active' && (
        <div className="live-toolbar-row">
          <button
            type="button"
            className={`chip-btn ${showGrid ? 'chip-btn--active' : ''}`}
            aria-pressed={showGrid}
            onClick={() => setShowGrid((g) => !g)}
          >
            {showGrid ? 'Grid: On' : 'Grid: Off'}
          </button>
          <button
            type="button"
            className="chip-btn"
            onClick={() => void controllerRef.current?.switchCamera()}
          >
            {camState.facingMode === 'environment' ? 'Flip to Front' : 'Flip to Rear'}
          </button>
          {mode === 'handoff-trial' && referencePhoto && (
            <button
              type="button"
              className={`chip-btn ${isPeekingReference ? 'chip-btn--active' : ''}`}
              onPointerDown={() => setIsPeekingReference(true)}
              onPointerUp={() => setIsPeekingReference(false)}
              onPointerLeave={() => setIsPeekingReference(false)}
              onPointerCancel={() => setIsPeekingReference(false)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') setIsPeekingReference(true);
              }}
              onKeyUp={() => setIsPeekingReference(false)}
              onBlur={() => setIsPeekingReference(false)}
            >
              {isPeekingReference ? 'Peeking Reference' : 'Hold to Peek Ref'}
            </button>
          )}
        </div>
      )}

      {mode === 'handoff-trial' && camState.status === 'active' && (
        <div className="wipe-slider-row">
          <label htmlFor={opacitySliderId} className="wipe-slider-label">
            Reference overlay ({Math.round((isPeekingReference ? 1 : overlayOpacity) * 100)}%)
          </label>
          <input
            id={opacitySliderId}
            type="range"
            min={0}
            max={85}
            value={Math.round(overlayOpacity * 100)}
            onChange={(e) => setOverlayOpacity(Number(e.target.value) / 100)}
            className="range-input"
          />
        </div>
      )}

      {camState.status === 'active' && camState.zoom && (
        <div className="wipe-slider-row">
          <label htmlFor={zoomSliderId} className="wipe-slider-label">
            Camera zoom ({camState.zoom.current.toFixed(1)}×)
          </label>
          <input
            id={zoomSliderId}
            type="range"
            min={camState.zoom.min}
            max={camState.zoom.max}
            step={camState.zoom.step}
            value={camState.zoom.current}
            onChange={(e) => void controllerRef.current?.setZoom(Number(e.target.value))}
            className="range-input"
          />
        </div>
      )}

      {captureError && (
        <p className="inline-error" role="alert">
          {captureError}
        </p>
      )}

      {camState.status === 'active' && (
        <div className="compare-controls">
          {mode === 'lock-reference' ? (
            <button
              type="button"
              className="compare-btn"
              disabled={isCapturing}
              onClick={() => void captureCurrent('lock')}
            >
              {isCapturing ? 'Capturing…' : 'Lock this framing'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="compare-btn"
                disabled={isAnalyzing || isCapturing}
                onClick={() => void captureCurrent('check')}
              >
                {isAnalyzing ? 'Analyzing frame…' : isCapturing ? 'Capturing…' : 'Check framing'}
              </button>
              <button
                type="button"
                className="secondary-btn"
                disabled={isCapturing}
                onClick={() => void captureCurrent('save')}
              >
                {isCapturing ? 'Saving…' : 'Take photo'}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
};
