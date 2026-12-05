import sharp from 'sharp';
import type {
  CompareResponse,
  TtsSmokeResponse,
} from '../src/shared/types.js';

function buildPlazaSceneSvg(variant: 'reference' | 'trial'): string {
  // Reference: normal viewpoint.
  // Trial: photographer stepped back and zoomed in (background clock tower scales up relative to foreground sign),
  // AND the person changes pose so we verify people are excluded from static anchors.
  const isTrial = variant === 'trial';

  // Foreground rigid static landmark: ornate cast-iron street post + A-frame wooden cafe board ("CAFE LUNA")
  const signTransform = isTrial
    ? 'translate(155, 445) scale(0.95)'
    : 'translate(140, 430) scale(1.0)';

  // Farther rigid static landmark: stone clock tower archway on distant plaza building
  const towerTransform = isTrial
    ? 'translate(665, 95) scale(1.18)'
    : 'translate(715, 135) scale(1.0)';

  // Person in center changing pose between shots (must NOT be chosen as anchor)
  const personArmPath = isTrial
    ? 'M 555 520 L 515 610 M 605 520 L 645 610'
    : 'M 555 520 L 495 435 M 605 520 L 650 605';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#cbe4f9"/>
        <stop offset="100%" stop-color="#eef6fc"/>
      </linearGradient>
      <linearGradient id="plaza" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#c9bfae"/>
        <stop offset="100%" stop-color="#9e927f"/>
      </linearGradient>
    </defs>

    <!-- Sky & Horizon -->
    <rect x="0" y="0" width="1200" height="500" fill="url(#sky)"/>
    <!-- Distant low wall -->
    <rect x="0" y="475" width="1200" height="30" fill="#8b8172"/>
    <!-- Paved Stone Plaza -->
    <rect x="0" y="500" width="1200" height="400" fill="url(#plaza)"/>
    <line x1="0" y1="590" x2="1200" y2="590" stroke="#8a7f6d" stroke-width="2"/>
    <line x1="0" y1="700" x2="1200" y2="700" stroke="#8a7f6d" stroke-width="2"/>
    <line x1="0" y1="820" x2="1200" y2="820" stroke="#8a7f6d" stroke-width="2"/>

    <!-- FAR STATIC LANDMARK: Stone Clock Tower Archway in Background -->
    <g transform="${towerTransform}">
      <rect x="0" y="0" width="220" height="340" rx="6" fill="#d8cbb8" stroke="#5c5346" stroke-width="4"/>
      <polygon points="-12,0 110,-65 232,0" fill="#8c3b2b" stroke="#4a2018" stroke-width="4"/>
      <!-- Clock face -->
      <circle cx="110" cy="85" r="46" fill="#fffdf7" stroke="#3a332a" stroke-width="6"/>
      <circle cx="110" cy="85" r="5" fill="#222"/>
      <line x1="110" y1="85" x2="110" y2="52" stroke="#222" stroke-width="5" stroke-linecap="round"/>
      <line x1="110" y1="85" x2="138" y2="85" stroke="#222" stroke-width="5" stroke-linecap="round"/>
      <!-- Archway opening -->
      <path d="M 55 340 L 55 215 A 55 55 0 0 1 165 215 L 165 340 Z" fill="#3b352e" stroke="#5c5346" stroke-width="4"/>
      <rect x="30" y="150" width="160" height="24" fill="#6b5e4c"/>
      <text x="110" y="167" font-family="Georgia, serif" font-size="14" font-weight="bold" fill="#f7f2e7" text-anchor="middle">OLD TOWN HALL</text>
    </g>

    <!-- MOVING PERSON SUBJECT (pose changes between Reference and Trial; must be ignored) -->
    <g>
      <circle cx="580" cy="455" r="34" fill="#e0ac8b" stroke="#333" stroke-width="3"/>
      <rect x="545" y="492" width="70" height="135" rx="16" fill="#2b6cb0" stroke="#1a365d" stroke-width="3"/>
      <path d="${personArmPath}" stroke="#2b6cb0" stroke-width="18" stroke-linecap="round"/>
      <line x1="562" y1="627" x2="552" y2="760" stroke="#2d3748" stroke-width="20" stroke-linecap="round"/>
      <line x1="598" y1="627" x2="608" y2="760" stroke="#2d3748" stroke-width="20" stroke-linecap="round"/>
    </g>

    <!-- NEAR STATIC LANDMARK: Heavy Wooden A-Frame Cafe Signboard Bolted on Foreground Left -->
    <g transform="${signTransform}">
      <!-- Frame legs -->
      <line x1="25" y1="15" x2="5" y2="365" stroke="#4a2e16" stroke-width="14" stroke-linecap="round"/>
      <line x1="195" y1="15" x2="215" y2="365" stroke="#4a2e16" stroke-width="14" stroke-linecap="round"/>
      <!-- Signboard panel -->
      <rect x="18" y="28" width="184" height="275" rx="8" fill="#1e293b" stroke="#7c4a21" stroke-width="10"/>
      <rect x="34" y="46" width="152" height="52" rx="4" fill="#dc2626"/>
      <text x="110" y="80" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle">CAFE LUNA</text>
      <text x="110" y="138" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="#fde68a" text-anchor="middle">ESPRESSO</text>
      <text x="110" y="172" font-family="Arial, sans-serif" font-size="18" fill="#e2e8f0" text-anchor="middle">PASTRIES</text>
      <!-- Coffee cup emblem -->
      <path d="M 75 205 L 145 205 L 136 258 L 84 258 Z" fill="#f8fafc"/>
      <path d="M 145 215 A 14 14 0 0 1 145 245" fill="none" stroke="#f8fafc" stroke-width="6"/>
      <rect x="68" y="262" width="84" height="8" rx="4" fill="#cbd5e1"/>
    </g>
  </svg>`;
}

async function main() {
  const baseUrl = (process.argv[2] || 'http://localhost:8080').replace(
    /\/+$/,
    ''
  );
  console.log(`\n=== Parallax M1 Smoke Test against ${baseUrl} ===\n`);

  // 1. Health check
  const healthRes = await fetch(`${baseUrl}/api/health`);
  const healthJson = await healthRes.json();
  console.log('[1/3] GET /api/health:', healthRes.status, healthJson);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with HTTP ${healthRes.status}`);
  }

  // 2. Sample pair endpoint check (Prompt 2)
  const sampleInfoRes = await fetch(`${baseUrl}/api/sample`);
  const sampleInfo = (await sampleInfoRes.json()) as {
    ok: boolean;
    source: string;
    referenceUrl: string;
    trialUrl: string;
  };
  console.log('[2/5] GET /api/sample:', sampleInfoRes.status, sampleInfo);
  if (!sampleInfoRes.ok || !sampleInfo.ok) {
    throw new Error(`Sample metadata failed with HTTP ${sampleInfoRes.status}`);
  }
  const [sampleRefRes, sampleTrialRes] = await Promise.all([
    fetch(`${baseUrl}${sampleInfo.referenceUrl}`),
    fetch(`${baseUrl}${sampleInfo.trialUrl}`),
  ]);
  if (!sampleRefRes.ok || !sampleTrialRes.ok) {
    throw new Error(
      `Sample image fetch failed: ref=${sampleRefRes.status}, trial=${sampleTrialRes.status}`
    );
  }

  // 3. Two-image Gemini comparison smoke test (with EXIF Orientation=6 on Reference!)
  // Rotate reference 270 deg CW (90 deg CCW -> 900x1200 raw) and tag Orientation=6 (90 deg CW -> upright 1200x900)
  const refSvgBuffer = Buffer.from(buildPlazaSceneSvg('reference'));
  const refExifJpeg = await sharp(refSvgBuffer)
    .rotate(270)
    .jpeg({ quality: 92 })
    .withMetadata({ orientation: 6 })
    .toBuffer();

  const trialSvgBuffer = Buffer.from(buildPlazaSceneSvg('trial'));
  const trialJpeg = await sharp(trialSvgBuffer).jpeg({ quality: 92 }).toBuffer();

  const form = new FormData();
  form.append(
    'reference',
    new Blob([new Uint8Array(refExifJpeg)], { type: 'image/jpeg' }),
    'smoke-ref-exif6.jpg'
  );
  form.append(
    'trial',
    new Blob([new Uint8Array(trialJpeg)], { type: 'image/jpeg' }),
    'smoke-trial.jpg'
  );

  const compareStart = performance.now();
  const compareRes = await fetch(`${baseUrl}/api/compare`, {
    method: 'POST',
    body: form,
  });
  const compareLatencyMs = Math.round(performance.now() - compareStart);
  const comparePayload = (await compareRes.json()) as CompareResponse;

  console.log(
    `[3/5] POST /api/compare (HTTP ${compareRes.status} in ${compareLatencyMs}ms):`,
    JSON.stringify(comparePayload, null, 2)
  );

  if (!compareRes.ok || !comparePayload.ok) {
    throw new Error(
      `Two-image Gemini smoke test failed (HTTP ${compareRes.status}): ${JSON.stringify(
        comparePayload
      )}`
    );
  }

  if (
    comparePayload.referenceImage.width !== 1200 ||
    comparePayload.referenceImage.height !== 900
  ) {
    throw new Error(
      `EXIF orientation normalization check failed: expected 1200x900, got ${comparePayload.referenceImage.width}x${comparePayload.referenceImage.height}`
    );
  }

  if (!comparePayload.matched || !comparePayload.nearLandmark || !comparePayload.farLandmark) {
    throw new Error(
      `Expected matched=true on two-depth smoke pair, got matched=false: ${comparePayload.explanation}`
    );
  }

  if (!comparePayload.guidance) {
    throw new Error('Expected deterministic guidance object in /api/compare response.');
  }

  // 4. Prompt 4A deterministic Voice Cue endpoint check (reject freeform + MISS + cached HIT)
  const badVoiceRes = await fetch(`${baseUrl}/api/voice/cue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cueId: 'Arbitrary user text should fail' }),
  });
  if (badVoiceRes.status !== 400) {
    throw new Error(`Expected 400 on freeform cueId, got ${badVoiceRes.status}`);
  }

  const cueToSpeak = comparePayload.guidance.cueId;
  const voiceStart1 = performance.now();
  const voiceRes1 = await fetch(`${baseUrl}/api/voice/cue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cueId: cueToSpeak }),
  });
  const voiceBuf1 = Buffer.from(await voiceRes1.arrayBuffer());
  const voiceMs1 = Math.round(performance.now() - voiceStart1);
  const voiceModel = voiceRes1.headers.get('x-parallax-tts-model');
  const voiceCache1 = voiceRes1.headers.get('x-parallax-tts-cache');
  const voicePhrase = voiceRes1.headers.get('x-parallax-cue-phrase');
  console.log(
    `[4/5] POST /api/voice/cue (${cueToSpeak}) #1: HTTP ${voiceRes1.status} | cache=${voiceCache1} | model=${voiceModel} | bytes=${voiceBuf1.byteLength} | ${voiceMs1}ms | phrase="${voicePhrase}"`
  );
  if (!voiceRes1.ok || voiceBuf1.subarray(0, 4).toString('ascii') !== 'RIFF') {
    throw new Error(`Voice cue #1 failed or returned invalid WAV (HTTP ${voiceRes1.status})`);
  }

  const voiceStart2 = performance.now();
  const voiceRes2 = await fetch(`${baseUrl}/api/voice/cue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cueId: cueToSpeak }),
  });
  const voiceBuf2 = Buffer.from(await voiceRes2.arrayBuffer());
  const voiceMs2 = Math.round(performance.now() - voiceStart2);
  const voiceCache2 = voiceRes2.headers.get('x-parallax-tts-cache');
  console.log(
    `[4/5] POST /api/voice/cue (${cueToSpeak}) #2 (Replay): HTTP ${voiceRes2.status} | cache=${voiceCache2} | bytes=${voiceBuf2.byteLength} | ${voiceMs2}ms`
  );

  // 5. Single-speaker Gemini TTS smoke check (reported separately per Prompt 1)
  const ttsRes = await fetch(`${baseUrl}/api/smoke/tts`, {
    method: 'POST',
  });
  const ttsPayload = (await ttsRes.json()) as TtsSmokeResponse;
  console.log(
    `[5/5] POST /api/smoke/tts (HTTP ${ttsRes.status}):`,
    JSON.stringify(ttsPayload, null, 2)
  );

  console.log('\n=== Smoke Test Summary ===');
  console.log(`- Deployed URL: ${baseUrl}`);
  console.log(
    `- Two-Image Vision (${comparePayload.model} via ${comparePayload.backend}): PASS (${compareLatencyMs}ms)`
  );
  console.log(
    `  Near Anchor: "${comparePayload.nearLandmark.label}" | Far Anchor: "${comparePayload.farLandmark.label}"`
  );
  console.log(
    `- Deterministic Guidance: ${comparePayload.guidance.cueId} ("${comparePayload.guidance.headline}") | S_near=${comparePayload.guidance.measurements.sNear?.toFixed(2)}, S_far=${comparePayload.guidance.measurements.sFar?.toFixed(2)}`
  );
  console.log(
    `- Voice Cue API (${voiceModel}): PASS (1st=${voiceMs1}ms [${voiceCache1}], Replay=${voiceMs2}ms [${voiceCache2}], ${voiceBuf1.byteLength} WAV bytes)`
  );
  if (ttsPayload.ok) {
    console.log(
      `- Gemini Voice Access (${ttsPayload.modelUsed} via ${ttsPayload.backend}): PASS (${ttsPayload.byteLength} WAV bytes in ${ttsPayload.latencyMs}ms)`
    );
  } else {
    console.log(
      `- Gemini Voice Access (${ttsPayload.modelRequested} via ${ttsPayload.backend}): BLOCKED — ${
        ttsPayload.primaryError || ttsPayload.error
      }`
    );
  }
}

main().catch((err) => {
  console.error('\nSmoke test failed:', err);
  process.exit(1);
});
