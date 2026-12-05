import { describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import {
  GeminiTimeoutError,
  GeminiUnusableResultError,
  type GeminiService,
} from '../src/server/gemini.js';
import { ensureWavBuffer, isRiffWave } from '../src/server/wav.js';

async function makeTestJpeg(width = 400, height = 300): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 64, g: 96, b: 128 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('Parallax M1 API routes', () => {
  it('returns health metadata on GET /api/health', async () => {
    const app = createApp({ config: loadConfig({}) });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.visionModel).toBe('gemini-4-hydrogen');
    expect(res.body.ttsModel).toBe('gemini-3.8-flash-lite-tts');
  });

  it('compares two photos, returns validated landmarks, and keeps image data out of logs', async () => {
    const logs: string[] = [];
    const mockGemini: GeminiService = {
      async compareTwoPhotos(ref, trial) {
        return {
          ok: true,
          matched: true,
          explanation:
            'Matched foreground cafe sign and distant stone archway.',
          model: 'gemini-4-hydrogen',
          backend: 'enterprise',
          referenceImage: { width: ref.width, height: ref.height },
          trialImage: { width: trial.width, height: trial.height },
          nearLandmark: {
            label: 'Cafe chalkboard sign',
            referenceBox: { ymin: 420, xmin: 120, ymax: 820, xmax: 310 },
            trialBox: { ymin: 440, xmin: 130, ymax: 810, xmax: 300 },
          },
          farLandmark: {
            label: 'Stone clock tower arch',
            referenceBox: { ymin: 140, xmin: 680, ymax: 460, xmax: 890 },
            trialBox: { ymin: 110, xmin: 650, ymax: 490, xmax: 920 },
          },
        };
      },
      async runTtsSmokeCheck() {
        const pcm = Buffer.alloc(4800, 1);
        const wav = ensureWavBuffer(pcm, 'audio/L16;rate=24000');
        return {
          ok: isRiffWave(wav),
          phrase: 'Take one small step closer.',
          backend: 'enterprise',
          modelRequested: 'gemini-3.8-flash-lite-tts',
          modelUsed: 'gemini-3.8-flash-lite-tts',
          mimeType: 'audio/wav',
          byteLength: wav.byteLength,
          riffValid: true,
          latencyMs: 125,
          fallbackAttempted: false,
        };
      },
    };

    const app = createApp({
      config: loadConfig({}),
      gemini: mockGemini,
      logSink: (line) => logs.push(line),
    });

    const refBuf = await makeTestJpeg(640, 480);
    const trialBuf = await makeTestJpeg(640, 480);
    const refBase64Prefix = refBuf.toString('base64').slice(0, 24);

    const res = await request(app)
      .post('/api/compare')
      .attach('reference', refBuf, {
        filename: 'ref.jpg',
        contentType: 'image/jpeg',
      })
      .attach('trial', trialBuf, {
        filename: 'trial.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.matched).toBe(true);
    expect(res.body.nearLandmark.label).toBe('Cafe chalkboard sign');
    expect(res.body.farLandmark.label).toBe('Stone clock tower arch');

    // Verify request logs never contain image base64 payloads
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) {
      expect(line).not.toContain(refBase64Prefix);
    }

    const ttsRes = await request(app).post('/api/smoke/tts');
    expect(ttsRes.status).toBe(200);
    expect(ttsRes.body.ok).toBe(true);
    expect(ttsRes.body.riffValid).toBe(true);
  });

  it('enforces upload size limits and returns retryable error responses on timeout', async () => {
    const tinyLimitConfig = loadConfig({ MAX_UPLOAD_BYTES: '512' });
    const timeoutGemini: GeminiService = {
      async compareTwoPhotos() {
        throw new GeminiTimeoutError('Timed out waiting for Gemini.');
      },
      async runTtsSmokeCheck() {
        throw new Error('Not used');
      },
    };

    const appTooSmall = createApp({
      config: tinyLimitConfig,
      gemini: timeoutGemini,
      logSink: () => {},
    });

    const img = await makeTestJpeg(500, 500);
    const tooLargeRes = await request(appTooSmall)
      .post('/api/compare')
      .attach('reference', img, {
        filename: 'ref.jpg',
        contentType: 'image/jpeg',
      })
      .attach('trial', img, {
        filename: 'trial.jpg',
        contentType: 'image/jpeg',
      });

    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.code).toBe('FILE_TOO_LARGE');
    expect(tooLargeRes.body.retryable).toBe(true);

    const normalApp = createApp({
      config: loadConfig({}),
      gemini: timeoutGemini,
      logSink: () => {},
    });
    const timeoutRes = await request(normalApp)
      .post('/api/compare')
      .attach('reference', img, {
        filename: 'ref.jpg',
        contentType: 'image/jpeg',
      })
      .attach('trial', img, {
        filename: 'trial.jpg',
        contentType: 'image/jpeg',
      });

    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.body.code).toBe('GEMINI_TIMEOUT');
    expect(timeoutRes.body.retryable).toBe(true);
  });

  it('handles missing files, unsupported MIME, parameterized MIME, malformed JSON, and unusable Gemini responses with Cache-Control: no-store', async () => {
    const unusableGemini: GeminiService = {
      async compareTwoPhotos() {
        throw new GeminiUnusableResultError('Gemini returned malformed JSON.');
      },
      async runTtsSmokeCheck() {
        throw new Error('TTS boom');
      },
      async synthesizePhrase() {
        throw new Error('Upstream TTS down');
      },
    };

    const app = createApp({
      config: loadConfig({}),
      gemini: unusableGemini,
      logSink: () => {},
    });

    const img = await makeTestJpeg(400, 300);

    // Missing trial file -> 400
    const missingRes = await request(app)
      .post('/api/compare')
      .attach('reference', img, { filename: 'ref.jpg', contentType: 'image/jpeg' });
    expect(missingRes.status).toBe(400);
    expect(missingRes.body.code).toBe('INVALID_UPLOAD');
    expect(missingRes.headers['cache-control']).toContain('no-store');

    // Unsupported MIME -> 415
    const badMimeRes = await request(app)
      .post('/api/compare')
      .attach('reference', img, { filename: 'ref.jpg', contentType: 'image/jpeg' })
      .attach('trial', Buffer.from('hello'), { filename: 'note.txt', contentType: 'text/plain' });
    expect(badMimeRes.status).toBe(415);
    expect(badMimeRes.body.code).toBe('UNSUPPORTED_MEDIA');
    expect(badMimeRes.headers['cache-control']).toContain('no-store');

    // Parameterized MIME accepted -> reaches Gemini -> 502 UNUSABLE_RESULT
    const unusableRes = await request(app)
      .post('/api/compare')
      .attach('reference', img, { filename: 'ref.jpg', contentType: 'image/jpeg; charset=binary' })
      .attach('trial', img, { filename: 'trial.jpg', contentType: 'image/jpeg' });
    expect(unusableRes.status).toBe(502);
    expect(unusableRes.body.code).toBe('UNUSABLE_RESULT');
    expect(unusableRes.headers['cache-control']).toContain('no-store');

    // Malformed JSON to /api/voice/cue -> 400 (not 500)
    const malformedJsonRes = await request(app)
      .post('/api/voice/cue')
      .set('Content-Type', 'application/json')
      .send('{"cueId":');
    expect(malformedJsonRes.status).toBe(400);
    expect(malformedJsonRes.body.code).toBe('INVALID_UPLOAD');

    // TTS synthesis failure -> 503 without unhandled rejection
    const ttsFailRes = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'MOVE_CLOSER' });
    expect(ttsFailRes.status).toBe(503);
    expect(ttsFailRes.body.code).toBe('GEMINI_UNAVAILABLE');
    expect(ttsFailRes.headers['cache-control']).toContain('no-store');
  });

  it('rejects hallucinated HOLD_CLOSE matches via server-side visual verification when images differ', async () => {
    const makePatternJpeg = async (phase: number): Promise<Buffer> => {
      const w = 240;
      const h = 180;
      const raw = Buffer.alloc(w * h * 3);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const val = Math.max(
            0,
            Math.min(
              255,
              Math.round(
                128 +
                  70 * Math.sin((x + phase * 37) * 0.17) * Math.cos((y + phase * 23) * 0.13) +
                  40 * Math.sin(x * 0.29 - y * 0.21 + phase * 3.1)
              )
            )
          );
          const o = (y * w + x) * 3;
          raw[o] = val;
          raw[o + 1] = val;
          raw[o + 2] = val;
        }
      }
      return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
        .jpeg({ quality: 90 })
        .toBuffer();
    };

    const hallucinatingGemini: GeminiService = {
      async compareTwoPhotos(ref, trial) {
        // Simulates VLM coordinate-copying bias returning identical boxes on two unrelated photos
        return {
          ok: true,
          matched: true,
          explanation: 'Hallucinated match.',
          model: 'gemini-4-hydrogen',
          backend: 'enterprise',
          referenceImage: { width: ref.width, height: ref.height },
          trialImage: { width: trial.width, height: trial.height },
          nearLandmark: {
            label: 'Foreground table corner',
            referenceBox: { ymin: 480, xmin: 120, ymax: 820, xmax: 380 },
            trialBox: { ymin: 480, xmin: 120, ymax: 820, xmax: 380 },
          },
          farLandmark: {
            label: 'Background bookshelf',
            referenceBox: { ymin: 140, xmin: 580, ymax: 440, xmax: 860 },
            trialBox: { ymin: 140, xmin: 580, ymax: 440, xmax: 860 },
          },
        };
      },
      async runTtsSmokeCheck() {
        throw new Error('Not used');
      },
    };

    const app = createApp({
      config: loadConfig({}),
      gemini: hallucinatingGemini,
      logSink: () => {},
    });

    const refBuf = await makePatternJpeg(0);
    const differentTrialBuf = await makePatternJpeg(5);

    const res = await request(app)
      .post('/api/compare')
      .attach('reference', refBuf, { filename: 'ref.jpg', contentType: 'image/jpeg' })
      .attach('trial', differentTrialBuf, { filename: 'trial.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(false);
    expect(res.body.guidance.cueId).not.toBe('HOLD_CLOSE');
    expect(res.body.validationNotes?.length).toBeGreaterThan(0);
  });
});
