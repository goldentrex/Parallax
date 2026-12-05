import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, type ServerConfig } from './config.js';
import {
  createGeminiService,
  type GeminiService,
  GeminiTimeoutError,
  GeminiUnusableResultError,
} from './gemini.js';
import {
  normalizeUploadedImage,
  UnsupportedImageError,
} from './imageNormalize.js';
import { logSafe } from './logger.js';
import {
  getSampleImageBuffer,
  getSamplePairInfo,
  type SampleSlot,
} from './samplePair.js';
import {
  InvalidCueIdError,
  InvalidLanguageError,
  VoiceCueService,
} from './voiceCueService.js';
import {
  createLiveTalkbackService,
  InvalidTalkbackRequestError,
  resolveLiveModel,
  type LiveTalkbackService,
} from './liveTalkbackService.js';
import { evaluateQualitativeGeometry } from '../shared/geometry.js';
import { verifyCompareVisualMatch } from './visualVerification.js';
import type { ApiErrorResponse } from '../shared/types.js';

const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export interface AppDependencies {
  config?: ServerConfig;
  gemini?: GeminiService;
  liveTalkback?: LiveTalkbackService;
  logSink?: (line: string) => void;
}

export function createApp(deps: AppDependencies = {}): Express {
  const config = deps.config ?? loadConfig();
  const gemini = deps.gemini ?? createGeminiService(config);
  const logSink = deps.logSink ?? console.log;

  const app = express();
  app.disable('x-powered-by');
  const smallJsonParser = express.json({ limit: '4kb' });
  const talkbackJsonParser = express.json({ limit: '512kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/live/talkback') {
      talkbackJsonParser(req, res, next);
      return;
    }
    smallJsonParser(req, res, next);
  });

  const voiceCueService = new VoiceCueService(async (phrase, language) => {
    if (!gemini.synthesizePhrase) {
      throw new Error('TTS phrase synthesis is not configured on this server.');
    }
    return gemini.synthesizePhrase(phrase, language);
  });

  const liveModel = resolveLiveModel();
  const liveTalkbackService =
    deps.liveTalkback ??
    createLiveTalkbackService({
      config,
      liveModel,
      synthesizePhraseFallback: gemini.synthesizePhrase
        ? (phrase) => gemini.synthesizePhrase!(phrase)
        : undefined,
    });

  // Strict in-memory upload handling: personal photos are NEVER written to disk.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 2,
      fields: 6,
    },
  });

  // Never cache API responses containing user comparison metadata.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'parallax',
      milestone: 'M2-core',
      backend: config.backend,
      visionModel: config.visionModel,
      liveVisionModel: config.liveVisionModel,
      ttsModel: config.ttsModel,
      liveModel,
      maxUploadBytes: config.maxUploadBytes,
      capabilities: {
        qualitativeGuidance: true,
        calibratedMode: true,
        voiceCues: Boolean(gemini.synthesizePhrase),
        liveTalkback: true,
        localOpticalFlowTracking: true,
        localPoseCue: true,
        samplePair: true,
      },
    });
  });

  app.get('/api/sample', async (req: Request, res: Response) => {
    try {
      const scenario =
        typeof req.query.scenario === 'string' ? req.query.scenario : undefined;
      const info = await getSamplePairInfo(scenario);
      res.status(200).json(info);
    } catch {
      res.status(500).json({
        ok: false,
        code: 'GEMINI_UNAVAILABLE',
        message: 'Could not load sample metadata.',
        retryable: true,
      } satisfies ApiErrorResponse);
    }
  });

  app.get('/api/sample/:slot', async (req: Request, res: Response) => {
    const slot = req.params.slot;
    if (slot !== 'reference' && slot !== 'trial') {
      res.status(404).json({
        ok: false,
        code: 'INVALID_UPLOAD',
        message: 'Sample slot must be "reference" or "trial".',
        retryable: false,
      } satisfies ApiErrorResponse);
      return;
    }

    try {
      const scenario =
        typeof req.query.scenario === 'string' ? req.query.scenario : undefined;
      const jpeg = await getSampleImageBuffer(slot as SampleSlot, scenario);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', String(jpeg.byteLength));
      res.status(200).send(jpeg);
    } catch {
      res.status(500).json({
        ok: false,
        code: 'GEMINI_UNAVAILABLE',
        message: 'Could not load sample image.',
        retryable: true,
      } satisfies ApiErrorResponse);
    }
  });

  const compareFields = upload.fields([
    { name: 'reference', maxCount: 1 },
    { name: 'trial', maxCount: 1 },
  ]);

  app.post('/api/compare', (req: Request, res: Response) => {
    const start = performance.now();

    compareFields(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError) {
          const isSize = uploadErr.code === 'LIMIT_FILE_SIZE';
          const status = isSize ? 413 : 400;
          const body: ApiErrorResponse = {
            ok: false,
            code: isSize ? 'FILE_TOO_LARGE' : 'INVALID_UPLOAD',
            message: isSize
              ? `Photo exceeds the ${Math.round(
                  config.maxUploadBytes / (1024 * 1024)
                )} MB limit. Please choose a smaller photo and retry.`
              : `Upload rejected (${uploadErr.message}). Please select one reference and one trial photo.`,
            retryable: true,
          };
          logSafe(
            {
              event: 'compare_rejected',
              method: req.method,
              path: req.path,
              status,
              durationMs: performance.now() - start,
              errorCode: body.code,
            },
            logSink
          );
          res.status(status).json(body);
          return;
        }

        const body: ApiErrorResponse = {
          ok: false,
          code: 'INVALID_UPLOAD',
          message: 'Invalid multipart upload. Please retry.',
          retryable: true,
        };
        res.status(400).json(body);
        return;
      }

      const files = req.files as
        | { [fieldname: string]: Express.Multer.File[] }
        | undefined;
      const refFile = files?.reference?.[0];
      const trialFile = files?.trial?.[0];

      if (!refFile || !trialFile) {
        const body: ApiErrorResponse = {
          ok: false,
          code: 'INVALID_UPLOAD',
          message:
            'Both a Reference photo and a Trial photo are required for comparison.',
          retryable: true,
        };
        logSafe(
          {
            event: 'compare_missing_files',
            method: req.method,
            path: req.path,
            status: 400,
            durationMs: performance.now() - start,
            errorCode: body.code,
          },
          logSink
        );
        res.status(400).json(body);
        return;
      }

      const refMime = refFile.mimetype?.split(';')[0]?.trim().toLowerCase();
      const trialMime = trialFile.mimetype?.split(';')[0]?.trim().toLowerCase();
      if (
        (refMime && !ALLOWED_MIMES.has(refMime)) ||
        (trialMime && !ALLOWED_MIMES.has(trialMime))
      ) {
        const body: ApiErrorResponse = {
          ok: false,
          code: 'UNSUPPORTED_MEDIA',
          message:
            'Unsupported file type. Please upload JPEG, PNG, or WebP photos.',
          retryable: true,
        };
        logSafe(
          {
            event: 'compare_unsupported_mime',
            method: req.method,
            path: req.path,
            status: 415,
            durationMs: performance.now() - start,
            errorCode: body.code,
          },
          logSink
        );
        res.status(415).json(body);
        return;
      }

      try {
        const isLiveMode =
          req.query.mode === 'live' ||
          (typeof req.body?.mode === 'string' && req.body.mode === 'live');
        const targetDimension = isLiveMode
          ? Math.min(config.maxNormalizedDimension, 640)
          : config.maxNormalizedDimension;
        const [normalizedRef, normalizedTrial] = await Promise.all([
          normalizeUploadedImage(refFile.buffer, targetDimension),
          normalizeUploadedImage(trialFile.buffer, targetDimension),
        ]);

        let rawResult = await gemini.compareTwoPhotos(
          normalizedRef,
          normalizedTrial,
          isLiveMode ? { fast: true } : undefined
        );
        let guidance = evaluateQualitativeGeometry({
          referenceImage: rawResult.referenceImage,
          trialImage: rawResult.trialImage,
          nearLandmark: rawResult.matched ? rawResult.nearLandmark : null,
          farLandmark: rawResult.matched ? rawResult.farLandmark : null,
        });

        // Visual verification gate: reject hallucinated/coordinate-copied landmark boxes
        // and block false HOLD_CLOSE when the static background does not visually align.
        if (
          rawResult.matched &&
          rawResult.nearLandmark &&
          rawResult.farLandmark
        ) {
          const visualCheck = await verifyCompareVisualMatch(
            normalizedRef,
            normalizedTrial,
            rawResult.nearLandmark,
            rawResult.farLandmark
          );

          if (
            !visualCheck.anchorsMatch ||
            (guidance.cueId === 'HOLD_CLOSE' && !visualCheck.holdCloseAllowed)
          ) {
            const rejectNote =
              visualCheck.reason ??
              'Visual verification rejected a false landmark match.';
            rawResult = {
              ...rawResult,
              matched: false,
              nearLandmark: null,
              farLandmark: null,
              explanation:
                'Could not visually verify the same static landmarks in this view. Align closer with the reference ghost overlay and retry.',
              validationNotes: [
                ...(rawResult.validationNotes ?? []),
                rejectNote,
              ],
            };
            guidance = evaluateQualitativeGeometry({
              referenceImage: rawResult.referenceImage,
              trialImage: rawResult.trialImage,
              nearLandmark: null,
              farLandmark: null,
            });
          }
        }

        const result = {
          ...rawResult,
          guidance,
        };

        logSafe(
          {
            event: 'compare_completed',
            method: req.method,
            path: req.path,
            status: 200,
            durationMs: performance.now() - start,
            model: result.model,
            backend: result.backend,
            refBytes: refFile.size,
            trialBytes: trialFile.size,
            refSize: `${normalizedRef.width}x${normalizedRef.height}`,
            trialSize: `${normalizedTrial.width}x${normalizedTrial.height}`,
            matched: result.matched,
          },
          logSink
        );

        res.status(200).json(result);
      } catch (err) {
        if (err instanceof UnsupportedImageError) {
          const body: ApiErrorResponse = {
            ok: false,
            code: 'UNSUPPORTED_MEDIA',
            message: err.message,
            retryable: true,
          };
          logSafe(
            {
              event: 'compare_decode_failed',
              method: req.method,
              path: req.path,
              status: 415,
              durationMs: performance.now() - start,
              errorCode: body.code,
            },
            logSink
          );
          res.status(415).json(body);
          return;
        }

        if (err instanceof GeminiTimeoutError) {
          const body: ApiErrorResponse = {
            ok: false,
            code: 'GEMINI_TIMEOUT',
            message: err.message,
            retryable: true,
          };
          logSafe(
            {
              event: 'compare_timeout',
              method: req.method,
              path: req.path,
              status: 504,
              durationMs: performance.now() - start,
              model: config.visionModel,
              backend: config.backend,
              errorCode: body.code,
            },
            logSink
          );
          res.status(504).json(body);
          return;
        }

        if (err instanceof GeminiUnusableResultError) {
          const body: ApiErrorResponse = {
            ok: false,
            code: 'UNUSABLE_RESULT',
            message: err.message,
            retryable: true,
          };
          logSafe(
            {
              event: 'compare_unusable_result',
              method: req.method,
              path: req.path,
              status: 502,
              durationMs: performance.now() - start,
              model: config.visionModel,
              backend: config.backend,
              errorCode: body.code,
            },
            logSink
          );
          res.status(502).json(body);
          return;
        }

        const upstreamNote =
          err instanceof Error ? err.message : 'Unexpected upstream error';
        const body: ApiErrorResponse = {
          ok: false,
          code: 'GEMINI_UNAVAILABLE',
          message:
            'Gemini comparison is temporarily unavailable. Check your connection or service permissions and tap Retry.',
          retryable: true,
        };
        logSafe(
          {
            event: 'compare_upstream_error',
            method: req.method,
            path: req.path,
            status: 503,
            durationMs: performance.now() - start,
            model: config.visionModel,
            backend: config.backend,
            errorCode: body.code,
            note: upstreamNote,
          },
          logSink
        );
        res.status(503).json(body);
      }
    });
  });

  // Bounded, fixed-phrase TTS smoke-test endpoint (zero arbitrary user input, rate-limited).
  const ttsCallTimestamps: number[] = [];
  const TTS_SMOKE_WINDOW_MS = 60_000;
  const TTS_SMOKE_MAX_CALLS = 6;

  app.post('/api/smoke/tts', async (req: Request, res: Response) => {
    const now = Date.now();
    while (
      ttsCallTimestamps.length > 0 &&
      now - ttsCallTimestamps[0] > TTS_SMOKE_WINDOW_MS
    ) {
      ttsCallTimestamps.shift();
    }

    if (ttsCallTimestamps.length >= TTS_SMOKE_MAX_CALLS) {
      const body: ApiErrorResponse = {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'TTS smoke check rate limit exceeded. Wait a minute and retry.',
        retryable: true,
      };
      res.status(429).json(body);
      return;
    }

    ttsCallTimestamps.push(now);
    try {
      const result = await gemini.runTtsSmokeCheck();

      logSafe(
        {
          event: 'tts_smoke_check',
          method: req.method,
          path: req.path,
          status: result.ok ? 200 : 503,
          durationMs: result.latencyMs,
          model: result.modelUsed ?? result.modelRequested,
          backend: result.backend,
          note: result.ok
            ? `WAV bytes=${result.byteLength}`
            : result.error ?? result.primaryError,
        },
        logSink
      );

      res.status(result.ok ? 200 : 503).json(result);
    } catch (err) {
      logSafe(
        {
          event: 'tts_smoke_check_error',
          method: req.method,
          path: req.path,
          status: 503,
          model: config.ttsModel,
          backend: config.backend,
          errorCode: 'GEMINI_UNAVAILABLE',
          note: err instanceof Error ? err.message : 'Unexpected TTS error',
        },
        logSink
      );
      res.status(503).json({
        ok: false,
        code: 'GEMINI_UNAVAILABLE',
        message: 'TTS smoke check failed unexpectedly.',
        retryable: true,
      } satisfies ApiErrorResponse);
    }
  });

  // Prompt 4A: Deterministic fixed-phrase Gemini TTS cue endpoint (strict cueId allowlist + in-memory WAV cache)
  const voiceCueTimestamps: number[] = [];
  const VOICE_CUE_WINDOW_MS = 60_000;
  const VOICE_CUE_MAX_CALLS = 30;

  app.post('/api/voice/cue', async (req: Request, res: Response) => {
    const start = performance.now();
    const now = Date.now();
    while (
      voiceCueTimestamps.length > 0 &&
      now - voiceCueTimestamps[0] > VOICE_CUE_WINDOW_MS
    ) {
      voiceCueTimestamps.shift();
    }

    if (voiceCueTimestamps.length >= VOICE_CUE_MAX_CALLS) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Voice cue rate limit reached. Wait a moment and retry.',
        retryable: true,
      } satisfies ApiErrorResponse);
      return;
    }

    voiceCueTimestamps.push(now);

    try {
      const reqBody = req.body as
        | { cueId?: unknown; language?: unknown }
        | undefined;
      const cueId = reqBody?.cueId;
      const language = reqBody?.language;
      const audio = await voiceCueService.getCueAudio(cueId, language);

      logSafe(
        {
          event: 'voice_cue_served',
          method: req.method,
          path: req.path,
          status: 200,
          durationMs: performance.now() - start,
          model: audio.modelUsed,
          backend: config.backend,
          note: `cue=${audio.cueId} lang=${audio.language} cache=${audio.cache} bytes=${audio.wavBuffer.byteLength}`,
        },
        logSink
      );

      // HTTP headers require ASCII/ISO-8859-1; percent-encode non-ASCII phrases (e.g., zh-CN, fr-FR)
      const headerSafePhrase = /[^\x20-\x7E]/.test(audio.phrase)
        ? encodeURIComponent(audio.phrase)
        : audio.phrase;

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(audio.wavBuffer.byteLength));
      res.setHeader('X-Parallax-Cue-Id', audio.cueId);
      res.setHeader('X-Parallax-Cue-Language', audio.language);
      res.setHeader('X-Parallax-Cue-Phrase', headerSafePhrase);
      res.setHeader('X-Parallax-TTS-Model', audio.modelUsed);
      res.setHeader('X-Parallax-TTS-Cache', audio.cache);
      res.setHeader('X-Parallax-TTS-Latency-Ms', String(audio.latencyMs));
      res.status(200).send(audio.wavBuffer);
    } catch (err) {
      if (err instanceof InvalidCueIdError || err instanceof InvalidLanguageError) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_UPLOAD',
          message: err.message,
          retryable: false,
        } satisfies ApiErrorResponse);
        return;
      }

      logSafe(
        {
          event: 'voice_cue_error',
          method: req.method,
          path: req.path,
          status: 503,
          durationMs: performance.now() - start,
          model: config.ttsModel,
          backend: config.backend,
          errorCode: 'GEMINI_UNAVAILABLE',
          note: err instanceof Error ? err.message : 'TTS synthesis failed',
        },
        logSink
      );

      res.status(503).json({
        ok: false,
        code: 'GEMINI_UNAVAILABLE',
        message:
          'Gemini voice is temporarily unavailable. On-screen text guidance remains active.',
        retryable: true,
      } satisfies ApiErrorResponse);
    }
  });

  // Prompt 4B: Grounded push-to-talk Gemini Live talkback ("Repeat that" & "Why am I moving?")
  const talkbackTimestamps: number[] = [];
  const TALKBACK_WINDOW_MS = 60_000;
  const TALKBACK_MAX_CALLS = 20;

  app.post('/api/live/talkback', async (req: Request, res: Response) => {
    const start = performance.now();
    const now = Date.now();
    while (
      talkbackTimestamps.length > 0 &&
      now - talkbackTimestamps[0] > TALKBACK_WINDOW_MS
    ) {
      talkbackTimestamps.shift();
    }

    if (talkbackTimestamps.length >= TALKBACK_MAX_CALLS) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Talkback rate limit reached. Wait a moment and retry.',
        retryable: true,
      } satisfies ApiErrorResponse);
      return;
    }

    talkbackTimestamps.push(now);

    try {
      const response = await liveTalkbackService.handleTalkback(req.body);
      logSafe(
        {
          event: 'live_talkback_completed',
          method: req.method,
          path: req.path,
          status: 200,
          durationMs: performance.now() - start,
          model: response.modelUsed,
          backend: config.backend,
          note: `transport=${response.transport} intent=${response.recognizedIntent}`,
        },
        logSink
      );
      res.status(200).json(response);
    } catch (err) {
      if (err instanceof InvalidTalkbackRequestError) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_UPLOAD',
          message: err.message,
          retryable: false,
        } satisfies ApiErrorResponse);
        return;
      }

      logSafe(
        {
          event: 'live_talkback_error',
          method: req.method,
          path: req.path,
          status: 503,
          durationMs: performance.now() - start,
          model: liveModel,
          backend: config.backend,
          errorCode: 'GEMINI_UNAVAILABLE',
          note: err instanceof Error ? err.message : 'Live talkback failed',
        },
        logSink
      );
      res.status(503).json({
        ok: false,
        code: 'GEMINI_UNAVAILABLE',
        message:
          'Voice talkback is temporarily unavailable. Use Replay or Framing Details below.',
        retryable: true,
      } satisfies ApiErrorResponse);
    }
  });

  // Honest Gemini Live endpoint smoke check (no TTS fallback)
  const liveSmokeTimestamps: number[] = [];
  app.post('/api/smoke/live', async (req: Request, res: Response) => {
    const now = Date.now();
    while (
      liveSmokeTimestamps.length > 0 &&
      now - liveSmokeTimestamps[0] > 60_000
    ) {
      liveSmokeTimestamps.shift();
    }
    if (liveSmokeTimestamps.length >= 6) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Live smoke check rate limit exceeded.',
        retryable: true,
      } satisfies ApiErrorResponse);
      return;
    }
    liveSmokeTimestamps.push(now);

    const smoke = await liveTalkbackService.runLiveSmokeCheck();
    logSafe(
      {
        event: 'live_smoke_check',
        method: req.method,
        path: req.path,
        status: smoke.ok ? 200 : 503,
        durationMs: smoke.latencyMs,
        model: smoke.modelUsed ?? smoke.modelRequested,
        backend: config.backend,
        note: smoke.ok
          ? `Live WAV bytes=${smoke.byteLength}`
          : smoke.error,
      },
      logSink
    );
    res.status(smoke.ok ? 200 : 503).json(smoke);
  });

  // Serve built client assets when dist/public exists
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const publicDirCandidates = [
    path.resolve(currentDir, '../public'),
    path.resolve(process.cwd(), 'dist/public'),
  ];
  const publicDir = publicDirCandidates.find((dir) => fs.existsSync(dir));

  if (publicDir) {
    app.use(express.static(publicDir, { index: false }));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  // Catch-all error handler that never leaks stack traces or request payloads
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr?.type === 'entity.parse.failed' || bodyErr?.status === 400) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_UPLOAD',
        message: 'Malformed JSON request body.',
        retryable: false,
      } satisfies ApiErrorResponse);
      return;
    }
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      res.status(413).json({
        ok: false,
        code: 'FILE_TOO_LARGE',
        message: 'Request payload is too large.',
        retryable: false,
      } satisfies ApiErrorResponse);
      return;
    }

    logSafe(
      {
        event: 'unhandled_server_error',
        method: req.method,
        path: req.path,
        status: 500,
        errorCode: 'INTERNAL_ERROR',
        note: err instanceof Error ? err.message : 'Unknown error',
      },
      logSink
    );
    res.status(500).json({
      ok: false,
      code: 'GEMINI_UNAVAILABLE',
      message: 'Unexpected server error. Please retry.',
      retryable: true,
    } satisfies ApiErrorResponse);
  });

  return app;
}
