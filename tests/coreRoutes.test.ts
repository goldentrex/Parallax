import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import type { GeminiService } from '../src/server/gemini.js';
import { ensureWavBuffer } from '../src/server/wav.js';

async function makeJpeg(width = 800, height = 600): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 80, g: 110, b: 140 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('Parallax M2/M4A core API routes (guidance, voice cues, sample pair)', () => {
  it('attaches deterministic qualitative guidance to POST /api/compare responses', async () => {
    const mockGemini: GeminiService = {
      async compareTwoPhotos(ref, trial) {
        return {
          ok: true,
          matched: true,
          explanation: 'Matched foreground sign and distant clock tower.',
          model: 'gemini-4-hydrogen',
          backend: 'enterprise',
          referenceImage: { width: ref.width, height: ref.height },
          trialImage: { width: trial.width, height: trial.height },
          // Stepped back and zoomed in: S_near = 1.00, S_far = 1.20 => MOVE_CLOSER_AND_WIDEN
          nearLandmark: {
            label: 'Cafe chalkboard sign',
            referenceBox: { ymin: 500, xmin: 180, ymax: 740, xmax: 340 },
            trialBox: { ymin: 500, xmin: 180, ymax: 740, xmax: 340 },
          },
          farLandmark: {
            label: 'Stone clock tower',
            referenceBox: { ymin: 180, xmin: 600, ymax: 380, xmax: 800 },
            trialBox: { ymin: 160, xmin: 580, ymax: 400, xmax: 820 },
          },
        };
      },
      async runTtsSmokeCheck() {
        throw new Error('Not used');
      },
    };

    const app = createApp({
      config: loadConfig({}),
      gemini: mockGemini,
      logSink: () => {},
    });

    const img = await makeJpeg();
    const res = await request(app)
      .post('/api/compare')
      .attach('reference', img, { filename: 'ref.jpg', contentType: 'image/jpeg' })
      .attach('trial', img, { filename: 'trial.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(200);
    expect(res.body.guidance).toBeDefined();
    expect(res.body.guidance.cueId).toBe('MOVE_CLOSER_AND_WIDEN');
    expect(res.body.guidance.measurements.sNear).toBeCloseTo(1.0, 2);
    expect(res.body.guidance.measurements.sFar).toBeCloseTo(1.2, 2);
  });

  it('serves cached RIFF/WAVE audio on POST /api/voice/cue and rejects arbitrary text', async () => {
    const synthMock = vi.fn(async (_phrase: string) => ({
      wavBuffer: ensureWavBuffer(Buffer.alloc(4800, 1), 'audio/L16;rate=24000'),
      modelUsed: 'gemini-3.8-flash-lite-tts',
    }));

    const mockGemini: GeminiService = {
      async compareTwoPhotos() {
        throw new Error('Not used');
      },
      async runTtsSmokeCheck() {
        throw new Error('Not used');
      },
      synthesizePhrase: synthMock,
    };

    const app = createApp({
      config: loadConfig({}),
      gemini: mockGemini,
      logSink: () => {},
    });

    // Reject unknown/freeform cue
    const badRes = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'Move 5 meters arbitrarily' });
    expect(badRes.status).toBe(400);
    expect(synthMock).not.toHaveBeenCalled();

    // First call synthesizes via Gemini TTS (MISS)
    const first = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'MOVE_CLOSER' });
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('audio/wav');
    expect(first.headers['x-parallax-cue-id']).toBe('MOVE_CLOSER');
    expect(first.headers['x-parallax-cue-phrase']).toBe('Take one small step closer.');
    expect(first.headers['x-parallax-tts-model']).toBe('gemini-3.8-flash-lite-tts');
    expect(first.headers['x-parallax-tts-cache']).toBe('MISS');
    expect(synthMock).toHaveBeenCalledTimes(1);

    // Second call returns cached WAV (HIT) without another Gemini call
    const second = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'MOVE_CLOSER' });
    expect(second.status).toBe(200);
    expect(second.headers['x-parallax-tts-cache']).toBe('HIT');
    expect(second.headers['x-parallax-cue-language']).toBe('en-US');
    expect(synthMock).toHaveBeenCalledTimes(1);

    // Non-ASCII language (Chinese) succeeds with percent-encoded header
    const zhRes = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'MOVE_CLOSER', language: 'zh-CN' });
    expect(zhRes.status).toBe(200);
    expect(zhRes.headers['x-parallax-cue-language']).toBe('zh-CN');
    expect(decodeURIComponent(zhRes.headers['x-parallax-cue-phrase'])).toBe(
      '往前走一小步。'
    );
    expect(synthMock).toHaveBeenCalledTimes(2);

    // Singlish succeeds with ASCII header
    const sgRes = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'HOLD_CLOSE', language: 'en-SG' });
    expect(sgRes.status).toBe(200);
    expect(sgRes.headers['x-parallax-cue-language']).toBe('en-SG');
    expect(sgRes.headers['x-parallax-cue-phrase']).toBe('Steady lah, hold there!');

    // Unsupported language rejected with 400
    const badLang = await request(app)
      .post('/api/voice/cue')
      .send({ cueId: 'MOVE_CLOSER', language: 'xx-XX' });
    expect(badLang.status).toBe(400);
  });

  it('serves sample pair metadata and valid JPEG images on GET /api/sample', async () => {
    const app = createApp({ config: loadConfig({}), logSink: () => {} });

    const infoRes = await request(app).get('/api/sample');
    expect(infoRes.status).toBe(200);
    expect(infoRes.body.ok).toBe(true);
    expect(infoRes.body.referenceUrl).toBe('/api/sample/reference');
    expect(infoRes.body.trialUrl).toBe('/api/sample/trial');

    const refRes = await request(app).get('/api/sample/reference');
    expect(refRes.status).toBe(200);
    expect(refRes.headers['content-type']).toContain('image/jpeg');
    expect(refRes.body.length).toBeGreaterThan(5000);

    const trialRes = await request(app).get('/api/sample/trial');
    expect(trialRes.status).toBe(200);
    expect(trialRes.headers['content-type']).toContain('image/jpeg');

    const invalidSlot = await request(app).get('/api/sample/unknown');
    expect(invalidSlot.status).toBe(404);

    // Multi-scenario sample support
    expect(Array.isArray(infoRes.body.scenarios)).toBe(true);
    expect(infoRes.body.scenarios).toHaveLength(3);

    const tooCloseInfo = await request(app).get('/api/sample?scenario=too-close');
    expect(tooCloseInfo.status).toBe(200);
    expect(tooCloseInfo.body.scenarioId).toBe('too-close');
    expect(tooCloseInfo.body.trialUrl).toBe('/api/sample/trial?scenario=too-close');

    const alignedTrial = await request(app).get('/api/sample/trial?scenario=aligned');
    expect(alignedTrial.status).toBe(200);
    expect(alignedTrial.headers['content-type']).toContain('image/jpeg');
    expect(alignedTrial.body.length).toBeGreaterThan(5000);
  });
});
