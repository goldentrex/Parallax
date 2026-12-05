/**
 * Headless Prompt 4 Safari-safe Rear Camera Controller.
 *
 * Designed for physical iPhone Safari:
 * - Started ONLY from a deliberate user tap.
 * - Prefers rear camera (facingMode: { ideal: 'environment' }).
 * - Stops all MediaStreamTracks on exit, pagehide, or tab backgrounding (visibilitychange)
 *   and surfaces clean resume/fallback states.
 * - Captures stills using the EXACT same aspect-crop transform as an object-fit: cover preview
 *   so displayed video, translucent reference overlay, captured pixels, and Gemini boxes align 1:1.
 */

export type LiveCameraStatus =
  | 'idle'
  | 'starting'
  | 'active'
  | 'suspended'
  | 'permission-denied'
  | 'unavailable'
  | 'error';

export type CameraFacingMode = 'environment' | 'user';

export interface CameraZoomCapabilities {
  min: number;
  max: number;
  step: number;
  current: number;
}

export interface LiveCameraState {
  status: LiveCameraStatus;
  errorMessage: string | null;
  videoWidth: number;
  videoHeight: number;
  facingMode: CameraFacingMode;
  zoom: CameraZoomCapabilities | null;
}

export interface CapturedStill {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
}

/**
 * Computes the centered crop rectangle inside a source video frame (srcW x srcH)
 * to match a target display aspect ratio (identical to CSS `object-fit: cover`).
 */
export function computeCoverCropRect(
  srcWidth: number,
  srcHeight: number,
  targetAspectRatio: number
): { sx: number; sy: number; sw: number; sh: number } {
  const srcAspect = srcWidth / srcHeight;
  if (!Number.isFinite(targetAspectRatio) || targetAspectRatio <= 0 || Math.abs(srcAspect - targetAspectRatio) < 0.005) {
    return { sx: 0, sy: 0, sw: srcWidth, sh: srcHeight };
  }

  if (srcAspect > targetAspectRatio) {
    // Source is wider than target -> crop left & right evenly
    const sw = srcHeight * targetAspectRatio;
    const sx = (srcWidth - sw) / 2;
    return { sx, sy: 0, sw, sh: srcHeight };
  }

  // Source is taller than target -> crop top & bottom evenly
  const sh = srcWidth / targetAspectRatio;
  const sy = (srcHeight - sh) / 2;
  return { sx: 0, sy, sw: srcWidth, sh };
}

export function createLiveCameraController(
  onStateChange?: (state: LiveCameraState) => void
) {
  let stream: MediaStream | null = null;
  let boundVideo: HTMLVideoElement | null = null;
  let lifecycleBound = false;
  let startSeq = 0;

  let state: LiveCameraState = {
    status: 'idle',
    errorMessage: null,
    videoWidth: 0,
    videoHeight: 0,
    facingMode: 'environment',
    zoom: null,
  };

  function readZoomCapabilities(mediaStream: MediaStream): CameraZoomCapabilities | null {
    const track = mediaStream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return null;
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        zoom?: { min?: number; max?: number; step?: number };
      };
      if (
        caps.zoom &&
        typeof caps.zoom.min === 'number' &&
        typeof caps.zoom.max === 'number' &&
        caps.zoom.max > caps.zoom.min
      ) {
        const settings = track.getSettings?.() as MediaTrackSettings & { zoom?: number };
        const current =
          typeof settings?.zoom === 'number'
            ? settings.zoom
            : caps.zoom.min;
        return {
          min: caps.zoom.min,
          max: caps.zoom.max,
          step: typeof caps.zoom.step === 'number' && caps.zoom.step > 0 ? caps.zoom.step : 0.1,
          current,
        };
      }
    } catch {
      // Browser does not expose zoom capabilities
    }
    return null;
  }

  function emit(patch: Partial<LiveCameraState>) {
    state = { ...state, ...patch };
    onStateChange?.(state);
  }

  function stopTracksOnly() {
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop errors
        }
      }
      stream = null;
    }
    if (boundVideo) {
      boundVideo.srcObject = null;
    }
  }

  const handleVisibilityOrHide = () => {
    if (document.visibilityState === 'hidden' && stream) {
      stopTracksOnly();
      emit({
        status: 'suspended',
        errorMessage: 'Camera paused while app was in the background. Tap Resume camera.',
      });
    }
  };

  const handlePageHide = () => {
    if (stream) {
      stopTracksOnly();
      emit({
        status: 'suspended',
        errorMessage: 'Camera paused. Tap Resume camera to continue.',
      });
    }
  };

  function bindLifecycle() {
    if (lifecycleBound || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handlePageHide);
    lifecycleBound = true;
  }

  function unbindLifecycle() {
    if (!lifecycleBound || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    document.removeEventListener('visibilitychange', handleVisibilityOrHide);
    window.removeEventListener('pagehide', handlePageHide);
    lifecycleBound = false;
  }

  return {
    getState(): LiveCameraState {
      return { ...state };
    },

    async start(
      videoElement: HTMLVideoElement,
      facingModeOverride?: CameraFacingMode
    ): Promise<boolean> {
      boundVideo = videoElement;
      const targetFacing = facingModeOverride ?? state.facingMode;

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        emit({
          status: 'unavailable',
          errorMessage:
            'Live browser camera requires HTTPS and camera support. Use still-photo capture or upload instead.',
        });
        return false;
      }

      stopTracksOnly();
      const seq = ++startSeq;
      emit({
        status: 'starting',
        errorMessage: null,
        facingMode: targetFacing,
        zoom: null,
      });

      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });

        // If stop() or another start() ran while waiting for permission, immediately release tracks.
        if (seq !== startSeq) {
          for (const track of mediaStream.getTracks()) {
            try {
              track.stop();
            } catch {
              // ignore
            }
          }
          return false;
        }

        stream = mediaStream;
        videoElement.srcObject = mediaStream;
        videoElement.muted = true;
        videoElement.setAttribute('playsinline', 'true');
        await videoElement.play();

        if (seq !== startSeq) {
          stopTracksOnly();
          return false;
        }

        const updateDims = () => {
          if (seq === startSeq && videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
            emit({
              videoWidth: videoElement.videoWidth,
              videoHeight: videoElement.videoHeight,
            });
          }
        };
        if (videoElement.videoWidth === 0 || videoElement.videoHeight === 0) {
          videoElement.addEventListener('loadedmetadata', updateDims, { once: true });
        }

        bindLifecycle();
        emit({
          status: 'active',
          errorMessage: null,
          videoWidth: videoElement.videoWidth,
          videoHeight: videoElement.videoHeight,
          facingMode: targetFacing,
          zoom: readZoomCapabilities(mediaStream),
        });
        return true;
      } catch (err) {
        if (seq !== startSeq) {
          return false;
        }
        stopTracksOnly();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          emit({
            status: 'permission-denied',
            errorMessage:
              'Camera access was denied. You can still take or upload a photo directly.',
          });
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          emit({
            status: 'unavailable',
            errorMessage: 'No camera was found on this device. Upload a photo instead.',
          });
        } else {
          emit({
            status: 'error',
            errorMessage:
              err instanceof Error
                ? err.message
                : 'Could not start the camera. Use photo upload instead.',
          });
        }
        return false;
      }
    },

    async switchCamera(): Promise<boolean> {
      if (!boundVideo) return false;
      const nextFacing: CameraFacingMode =
        state.facingMode === 'environment' ? 'user' : 'environment';
      return this.start(boundVideo, nextFacing);
    },

    async setZoom(value: number): Promise<void> {
      const track = stream?.getVideoTracks()[0];
      const z = state.zoom;
      if (!track || !z || typeof track.applyConstraints !== 'function') return;
      const clamped = Math.min(z.max, Math.max(z.min, value));
      try {
        await track.applyConstraints({
          advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
        });
        emit({ zoom: { ...z, current: clamped } });
      } catch {
        // Ignore unsupported zoom constraint failures
      }
    },

    stop() {
      startSeq += 1;
      stopTracksOnly();
      unbindLifecycle();
      emit({
        status: 'idle',
        errorMessage: null,
        videoWidth: 0,
        videoHeight: 0,
        zoom: null,
      });
    },

    /**
     * Captures a single still JPEG frame cropped identically to the reference aspect ratio
     * (`object-fit: cover` math), capped at maxDimension (default 1600px).
     */
    async captureStill(options?: {
      targetAspectRatio?: number;
      maxDimension?: number;
      quality?: number;
    }): Promise<CapturedStill> {
      if (!boundVideo || !stream || boundVideo.videoWidth === 0 || boundVideo.videoHeight === 0) {
        throw new Error('Live camera frame is not ready yet.');
      }

      const srcW = boundVideo.videoWidth;
      const srcH = boundVideo.videoHeight;
      const crop = options?.targetAspectRatio
        ? computeCoverCropRect(srcW, srcH, options.targetAspectRatio)
        : { sx: 0, sy: 0, sw: srcW, sh: srcH };

      const maxDim = options?.maxDimension ?? 1600;
      const scale = Math.min(1, maxDim / Math.max(crop.sw, crop.sh));
      const outW = Math.max(1, Math.round(crop.sw * scale));
      const outH = Math.max(1, Math.round(crop.sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context is unavailable.');
      }

      ctx.drawImage(boundVideo, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to capture camera frame.'))),
          'image/jpeg',
          options?.quality ?? 0.9
        );
      });

      return {
        blob,
        previewUrl: URL.createObjectURL(blob),
        width: outW,
        height: outH,
      };
    },
  };
}
