/**
 * Generates & caches the audio tracks for the Parallax submission video:
 *  - 1x Lyria (`lyria-002`) instrumental background track (cached & reused)
 *  - 5x Gemini 3.8 TTS scene narrations with a male narrator (`Puck`)
 *  - 1x Expressive casual Singlish voice sample (`Fenrir`) spliced into `04-gemini-flow`
 *
 * All files are cached in `video/output/audio/` so re-runs spend 0 credits unless `--force` is passed.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || 'gdp-event-agj4xm';
const AUDIO_DIR = path.resolve(process.cwd(), 'video', 'output', 'audio');
const FORCE = process.argv.includes('--force');
const FORCE_VOICE = process.argv.includes('--force-voice') || FORCE;

const NARRATOR_VOICE = 'Puck'; // crisp, natural male voice

const NARRATIONS: Array<{ sceneId: string; text: string }> = [
  {
    sceneId: '01-hook',
    text: 'Meet Parallax, a real-time perspective coach. When you stand in the wrong spot, zooming in never matches the background. Parallax guides both your feet and your lens.',
  },
  {
    sceneId: '01b-demo-intro',
    text: "Let's see a live demo, recorded on our native iOS app.",
  },
  {
    sceneId: '02b-math-drop',
    text: "It's grounded in real MIT projective geometry. But actually, we're not going to bore you with the math. Let's just see how it works.",
  },
  {
    sceneId: '03-physics',
    text: 'Zooming scales foreground and background together. Only stepping forward or back shifts their depth ratio, until your camera glides right into the target spot.',
  },
  {
    sceneId: '04-gemini-flow-part1',
    text: 'Gemini 4 Hydrogen locks onto rigid near and far landmarks while ignoring moving people. Then Gemini 3.8 Flash-Lite TTS coaches you hands-free, even in Singlish.',
  },
  {
    sceneId: '04a-webapp-static',
    text: 'On our Cloud Run web app, you can also compare static photos. Gemini 4 Hydrogen locks onto the foreground signpost and background tree to guide your exact adjustment.',
  },
  {
    sceneId: '04b-use-cases',
    text: "Whether you're on a trip trying to nail the exact photo your girlfriend actually wants, or capturing repeat shots for business, real estate, and science, Parallax makes every perspective effortless.",
  },
  {
    sceneId: '05-outro',
    text: 'Parallax. Stand in the right spot, and nail the shot. Available as a native iOS app and live on Google Cloud Run.',
  },
];

function getAccessToken(): string {
  return execFileSync('gcloud', ['auth', 'print-access-token'], {
    encoding: 'utf8',
  }).trim();
}

async function generateLyriaBgm(token: string, outPath: string): Promise<void> {
  if (!FORCE && fs.existsSync(outPath)) {
    console.log(`Cached Lyria BGM: ${outPath}`);
    return;
  }

  const tmpLyria = '/tmp/test_lyria.json';
  if (!FORCE && fs.existsSync(tmpLyria)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(tmpLyria, 'utf8'));
      const b64 = parsed?.predictions?.[0]?.bytesBase64Encoded;
      if (typeof b64 === 'string' && b64.length > 1000) {
        fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
        console.log(`Extracted cached Lyria BGM -> ${outPath}`);
        return;
      }
    } catch {
      // Fall through to live API call
    }
  }

  console.log('Generating Lyria background music via Vertex AI...');
  const url = `https://us-central1-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/us-central1/publishers/google/models/lyria-002:predict`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      instances: [
        {
          prompt:
            'Bright happy major-key upbeat feel-good pop funk instrumental, 124 BPM, cheerful funky bassline, crisp handclaps and tight energetic drums, sunny bright synth stabs and happy marimba hooks, joyful celebration tech reveal vibe, strictly major key and uplifting, never sad, instrumental only, no vocals',
        },
      ],
      parameters: { sample_count: 1 },
    }),
  });

  if (!res.ok) {
    throw new Error(`Lyria HTTP ${res.status}: ${await res.text()}`);
  }
  const json = (await res.json()) as {
    predictions?: Array<{ bytesBase64Encoded?: string }>;
  };
  const b64 = json.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) {
    throw new Error('Lyria returned no audio bytes.');
  }
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  console.log(`Saved Lyria BGM -> ${outPath}`);
}

async function synthesizeTts(
  token: string,
  opts: {
    model: string;
    voiceName: string;
    text: string;
    languageCode?: string;
    outPath: string;
    label: string;
  }
): Promise<void> {
  if (!FORCE_VOICE && fs.existsSync(opts.outPath)) {
    console.log(`Cached TTS [${opts.label}]: ${opts.outPath}`);
    return;
  }

  console.log(
    `Synthesizing [${opts.label}] (${opts.model}, voice=${opts.voiceName}${opts.languageCode ? `, lang=${opts.languageCode}` : ''})...`
  );
  const url = `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/google/models/${opts.model}:generateContent`;

  const speechConfig: Record<string, unknown> = {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: opts.voiceName,
      },
    },
  };
  if (opts.languageCode) {
    speechConfig.languageCode = opts.languageCode;
  }

  let res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: opts.text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig,
      },
    }),
  });

  // Fallback without languageCode if endpoint rejects en-SG
  if (!res.ok && opts.languageCode) {
    delete speechConfig.languageCode;
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: opts.text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig,
        },
      }),
    });
  }

  if (!res.ok) {
    throw new Error(`TTS HTTP ${res.status} for ${opts.label}: ${await res.text()}`);
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ inlineData?: { data?: string } }> };
    }>;
  };
  const b64 = json.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!b64) {
    throw new Error(`TTS returned no audio for ${opts.label}`);
  }
  fs.writeFileSync(opts.outPath, Buffer.from(b64, 'base64'));
  console.log(`Saved [${opts.label}] -> ${opts.outPath}`);
}

async function main(): Promise<void> {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const token = getAccessToken();

  await generateLyriaBgm(token, path.join(AUDIO_DIR, 'lyria-bgm.wav'));

  // 1. Male narrator tracks (fast & cheap gemini-3.8-flash-lite-tts)
  for (const item of NARRATIONS) {
    await synthesizeTts(token, {
      model: 'gemini-3.8-flash-lite-tts',
      voiceName: NARRATOR_VOICE,
      text: item.text,
      outPath: path.join(AUDIO_DIR, `${item.sceneId}.wav`),
      label: item.sceneId,
    });
  }

  // 2. Casual Singlish voice sample — STRICT verbatim transcript (Gemini 3.8 TTS reads `text` verbatim!)
  const singlishPath = path.join(AUDIO_DIR, '04-singlish-sample.wav');
  await synthesizeTts(token, {
    model: 'gemini-3.8-flash-tts',
    voiceName: 'Fenrir',
    languageCode: 'en-SG',
    text: 'Eh, no bro, you need to go a bit to the right lah!',
    outPath: singlishPath,
    label: '04-singlish-sample',
  });

  // 3. Combine narrator part 1 + short 0.25s pause + Singlish sample into 04-gemini-flow.wav
  const part1Path = path.join(AUDIO_DIR, '04-gemini-flow-part1.wav');
  const combinedPath = path.join(AUDIO_DIR, '04-gemini-flow.wav');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      part1Path,
      '-i',
      singlishPath,
      '-filter_complex',
      '[0:a]aresample=48000,aformat=channel_layouts=mono[a0];[1:a]aresample=48000,aformat=channel_layouts=mono,adelay=220|220[a1];[a0][a1]concat=n=2:v=0:a=1[out]',
      '-map',
      '[out]',
      '-ar',
      '48000',
      '-ac',
      '1',
      combinedPath,
    ],
    { stdio: 'pipe' }
  );
  console.log(`Combined narrator + Singlish cue -> ${combinedPath}`);
}

main().catch((err) => {
  console.error('\nAudio generation failed:', err);
  process.exit(1);
});
