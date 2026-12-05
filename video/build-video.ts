/**
 * Builds the 1080p30 Parallax submission video (<= 3:00) using sharp + ffmpeg.
 * Zero Gemini/GCP credits used.
 *
 * Usage:
 *   npx tsx video/build-video.ts
 *   npx tsx video/build-video.ts --demo /path/to/your-live-demo.mov
 *   npx tsx video/build-video.ts --skip-coded   (re-stitch only if coded scenes already rendered)
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  FPS,
  HEIGHT,
  WIDTH,
  buildLiveDemoStageScene,
  buildWebAppStaticScene,
  scene1Hook,
  scene1bDemoIntro,
  scene2LiveDemoPlaceholder,
  scene2bMathDrop,
  scene3Physics,
  scene4GeminiFlow,
  scene4bUseCases,
  scene5Outro,
  type SceneSpec,
} from './scenes.js';

const VIDEO_DIR = path.resolve(process.cwd(), 'video');
const INPUT_DIR = path.join(VIDEO_DIR, 'input');
const AUDIO_DIR = path.join(VIDEO_DIR, 'output', 'audio');
const SEGMENTS_DIR = path.join(VIDEO_DIR, 'output', 'segments');
const PREVIEWS_DIR = path.join(VIDEO_DIR, 'output', 'previews');
const FINAL_MP4 = path.join(VIDEO_DIR, 'output', 'parallax-submission.mp4');

const MAX_SUBMISSION_SECONDS = 180; // JustBuildLah hard cap: 3 minutes

function ensureDirs(): void {
  fs.mkdirSync(INPUT_DIR, { recursive: true });
  fs.mkdirSync(SEGMENTS_DIR, { recursive: true });
  fs.mkdirSync(PREVIEWS_DIR, { recursive: true });
}

function findDemoClip(cliDemoPath?: string): string | null {
  if (cliDemoPath) {
    const abs = path.resolve(cliDemoPath);
    if (!fs.existsSync(abs)) {
      throw new Error(`--demo file not found: ${abs}`);
    }
    return abs;
  }

  const candidates = [
    'live-demo.mp4',
    'live-demo.mov',
    'live-demo.m4v',
    'live-demo.webm',
  ];
  for (const name of candidates) {
    const full = path.join(INPUT_DIR, name);
    if (fs.existsSync(full)) {
      return full;
    }
  }
  return null;
}

function probeDurationSec(filePath: string): number {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ],
    { encoding: 'utf8' }
  ).trim();
  return Number(out) || 0;
}

function hasAudioStream(filePath: string): boolean {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      filePath,
    ],
    { encoding: 'utf8' }
  ).trim();
  return out.length > 0;
}

async function renderCodedScene(scene: SceneSpec, outMp4: string): Promise<void> {
  const totalFrames = Math.round(scene.durationSec * FPS);
  console.log(`Rendering scene [${scene.id}] "${scene.title}" (${scene.durationSec}s, ${totalFrames} frames)...`);

  // Save a preview PNG at 75% through the scene for quick visual inspection
  const previewT = scene.durationSec * 0.78;
  const previewSvg = scene.renderFrame(previewT, scene.durationSec);
  await sharp(Buffer.from(previewSvg))
    .png({ compressionLevel: 6 })
    .toFile(path.join(PREVIEWS_DIR, `${scene.id}.png`));

  // Spawn ffmpeg taking raw RGBA frames on stdin + silent stereo AAC audio so concat is seamless
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${WIDTH}x${HEIGHT}`,
      '-r',
      String(FPS),
      '-i',
      '-',
      '-f',
      'lavfi',
      '-i',
      `anullsrc=channel_layout=stereo:sample_rate=48000`,
      '-t',
      String(scene.durationSec),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      outMp4,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );

  let stderr = '';
  ffmpeg.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const BATCH_SIZE = 8;
  for (let start = 0; start < totalFrames; start += BATCH_SIZE) {
    const end = Math.min(totalFrames, start + BATCH_SIZE);
    const batchPromises: Promise<Buffer>[] = [];
    for (let f = start; f < end; f++) {
      const t = f / FPS;
      const svg = scene.renderFrame(t, scene.durationSec);
      batchPromises.push(
        sharp(Buffer.from(svg))
          .ensureAlpha()
          .raw()
          .toBuffer()
      );
    }
    const frames = await Promise.all(batchPromises);
    for (const buf of frames) {
      if (!ffmpeg.stdin.write(buf)) {
        await new Promise<void>((resolve) => ffmpeg.stdin.once('drain', resolve));
      }
    }
  }

  ffmpeg.stdin.end();

  await new Promise<void>((resolve, reject) => {
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code} for ${scene.id}:\n${stderr.slice(-800)}`));
    });
  });
}

async function compositeUserDemoClip(inputPath: string, outMp4: string): Promise<void> {
  console.log(`Compositing vertical live demo clip onto animated iPhone stage: ${inputPath}`);
  const demoDur = probeDurationSec(inputPath);
  const withAudio = hasAudioStream(inputPath);

  // 1. Render animated white iPhone stage + synced right-side callouts
  const stageMp4 = path.join(SEGMENTS_DIR, '02-live-demo-stage-bg.mp4');
  const stageScene = buildLiveDemoStageScene(demoDur);
  await renderCodedScene(stageScene, stageMp4);

  // 2. Generate crisp anti-aliased rounded-corner alpha mask (422x918, rx=42) for the iPhone screen
  const phoneW = 422;
  const phoneH = 918;
  const maskPng = path.join(SEGMENTS_DIR, 'iphone-screen-mask.png');
  await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${phoneW}" height="${phoneH}"><rect width="${phoneW}" height="${phoneH}" fill="#000000"/><rect x="0" y="0" width="${phoneW}" height="${phoneH}" rx="42" ry="42" fill="#ffffff"/></svg>`
    )
  )
    .png()
    .toFile(maskPng);

  // 3. Composite scaled 30fps phone screen with rounded corners at (175, 81) + keep real phone audio!
  const filterComplex = [
    `[1:v]fps=${FPS},scale=${phoneW}:${phoneH}:force_original_aspect_ratio=increase,crop=${phoneW}:${phoneH},format=rgba[phone_raw]`,
    `[2:v]format=gray[mask]`,
    `[phone_raw][mask]alphamerge[phone_round]`,
    `[0:v][phone_round]overlay=x=175:y=81:shortest=1,format=yuv420p[vout]`,
  ].join(';');

  const args = withAudio
    ? [
        '-y',
        '-i',
        stageMp4,
        '-i',
        inputPath,
        '-loop',
        '1',
        '-i',
        maskPng,
        '-filter_complex',
        `${filterComplex};[1:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-15:TP=-1.5:LRA=11[aout]`,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-shortest',
        '-movflags',
        '+faststart',
        outMp4,
      ]
    : [
        '-y',
        '-i',
        stageMp4,
        '-i',
        inputPath,
        '-loop',
        '1',
        '-i',
        maskPng,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-filter_complex',
        filterComplex,
        '-map',
        '[vout]',
        '-map',
        '3:a:0',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-shortest',
        '-movflags',
        '+faststart',
        outMp4,
      ];

  execFileSync('ffmpeg', args, { stdio: 'pipe' });

  // Save a composite preview frame right around t=23.5s (green "Steady lah — locked on!" moment)
  const sampleT = Math.min(Math.max(1, demoDur * 0.74), Math.max(1, demoDur - 1));
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      sampleT.toFixed(2),
      '-i',
      outMp4,
      '-frames:v',
      '1',
      path.join(PREVIEWS_DIR, '02-live-demo-composite.png'),
    ],
    { stdio: 'pipe' }
  );
}

/**
 * Muxes cached Gemini 3.8 TTS narration onto a coded scene MP4 (-c:v copy, <1s).
 * Background music is layered continuously in ONE seamless pass across the full stitched video.
 */
function muxSceneNarration(
  videoMp4: string,
  sceneId: string,
  durationSec: number,
  outMp4: string
): void {
  const voicePath = path.join(AUDIO_DIR, `${sceneId}.wav`);
  if (!fs.existsSync(voicePath)) {
    fs.copyFileSync(videoMp4, outMp4);
    return;
  }

  const vDur = probeDurationSec(voicePath);
  const maxVoiceDur = Math.max(1, durationSec - 0.35);
  const tempo = vDur > maxVoiceDur ? Math.min(1.15, vDur / maxVoiceDur) : 1.0;
  const tempoFilter = tempo > 1.005 ? `atempo=${tempo.toFixed(3)},` : '';

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      videoMp4,
      '-i',
      voicePath,
      '-filter_complex',
      `[1:a]${tempoFilter}aresample=48000,aformat=channel_layouts=stereo,adelay=180|180,volume=1.18,apad=whole_dur=${durationSec}[aout]`,
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      outMp4,
    ],
    { stdio: 'pipe' }
  );
}

/**
 * Layers ONE continuous, seamlessly crossfaded Lyria music bed across the entire stitched video
 * (including the live demo clip) so the music never stops, dips, or restarts mid-video.
 */
function layerContinuousBgm(videoWithVoiceMp4: string, outMp4: string): void {
  const bgmPath = path.join(AUDIO_DIR, 'lyria-bgm.wav');
  if (!fs.existsSync(bgmPath)) {
    fs.copyFileSync(videoWithVoiceMp4, outMp4);
    return;
  }

  const totalDur = probeDurationSec(videoWithVoiceMp4);
  const bgmDur = probeDurationSec(bgmPath);
  // Trim the natural intro/outro fade of the ~32.8s Lyria clip so every loop stays full energy
  const trimStart = Math.min(1.2, bgmDur * 0.05);
  const trimEnd = Math.max(trimStart + 10, bgmDur - 2.5);
  const segDur = trimEnd - trimStart;
  const xfade = 2.0;
  const effectiveStep = Math.max(5, segDur - xfade);
  const loopsNeeded = Math.max(2, Math.ceil((totalDur + xfade) / effectiveStep) + 1);

  // Build seamless crossfaded music chain: [b0][b1]acrossfade=d=2[m1];[m1][b2]acrossfade=d=2[m2]...
  const splitLabels = Array.from({ length: loopsNeeded }, (_, i) => `[b${i}]`).join('');
  const filters: string[] = [
    `[1:a]atrim=start=${trimStart.toFixed(2)}:end=${trimEnd.toFixed(2)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,asplit=${loopsNeeded}${splitLabels}`,
  ];

  let prev = '[b0]';
  for (let i = 1; i < loopsNeeded; i++) {
    const outLabel = i === loopsNeeded - 1 ? '[bgm_long]' : `[m${i}]`;
    filters.push(`${prev}[b${i}]acrossfade=d=${xfade}:c1=tri:c2=tri${outLabel}`);
    prev = outLabel;
  }

  const fadeOutStart = Math.max(0, totalDur - 2.0);
  filters.push(
    `[bgm_long]atrim=0:${totalDur.toFixed(2)},asetpts=PTS-STARTPTS,volume=0.22,afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=2.0[bgm]`,
    `[0:a]aresample=48000,aformat=channel_layouts=stereo[voice]`,
    `[voice][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
  );

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      videoWithVoiceMp4,
      '-i',
      bgmPath,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      outMp4,
    ],
    { stdio: 'pipe' }
  );
}

function concatSegments(segmentPaths: string[], outMp4: string): void {
  const listFile = path.join(SEGMENTS_DIR, 'concat-list.txt');
  const lines = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(listFile, lines.join('\n') + '\n', 'utf8');

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      outMp4,
    ],
    { stdio: 'inherit' }
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const skipCoded = args.includes('--skip-coded');
  const demoFlagIdx = args.indexOf('--demo');
  const cliDemoPath = demoFlagIdx >= 0 ? args[demoFlagIdx + 1] : undefined;

  ensureDirs();
  const startTime = performance.now();

  // Load real Google Singapore tree sample photos for 04a-webapp-static
  const sampleDir = path.resolve(process.cwd(), 'public', 'sample');
  const refBuf = await sharp(path.join(sampleDir, 'reference.jpg'))
    .rotate()
    .resize(510, 680, { fit: 'cover' })
    .jpeg({ quality: 88 })
    .toBuffer();
  const triBuf = await sharp(path.join(sampleDir, 'trial.jpg'))
    .rotate()
    .resize(510, 680, { fit: 'cover' })
    .jpeg({ quality: 88 })
    .toBuffer();
  const scene4aWebAppStatic = buildWebAppStaticScene(
    `data:image/jpeg;base64,${refBuf.toString('base64')}`,
    `data:image/jpeg;base64,${triBuf.toString('base64')}`
  );

  const codedScenes: SceneSpec[] = [
    scene1Hook,
    scene1bDemoIntro,
    scene2bMathDrop,
    scene3Physics,
    scene4GeminiFlow,
    scene4aWebAppStatic,
    scene4bUseCases,
    scene5Outro,
  ];

  const voicedPaths = new Map<string, string>();
  for (const scene of codedScenes) {
    const rawPath = path.join(SEGMENTS_DIR, `${scene.id}.mp4`);
    const voicedPath = path.join(SEGMENTS_DIR, `${scene.id}-voiced.mp4`);
    if (skipCoded && fs.existsSync(rawPath)) {
      console.log(`Reusing cached video [${scene.id}]`);
    } else {
      await renderCodedScene(scene, rawPath);
    }
    muxSceneNarration(rawPath, scene.id, scene.durationSec, voicedPath);
    voicedPaths.set(scene.id, voicedPath);
  }

  const userDemo = findDemoClip(cliDemoPath);
  const demoSegmentPath = path.join(SEGMENTS_DIR, '02-live-demo.mp4');
  if (userDemo) {
    if (skipCoded && fs.existsSync(demoSegmentPath)) {
      console.log(`Reusing cached live demo composite [${demoSegmentPath}]`);
    } else {
      await compositeUserDemoClip(userDemo, demoSegmentPath);
    }
  } else {
    console.log('No live demo clip found in video/input/ — rendering placeholder slot.');
    const rawPlaceholder = path.join(SEGMENTS_DIR, '02-demo-placeholder-raw.mp4');
    if (!skipCoded || !fs.existsSync(rawPlaceholder)) {
      await renderCodedScene(scene2LiveDemoPlaceholder, rawPlaceholder);
    }
    fs.copyFileSync(rawPlaceholder, demoSegmentPath);
  }

  const orderedSegments = [
    voicedPaths.get(scene1Hook.id)!,
    voicedPaths.get(scene1bDemoIntro.id)!,
    demoSegmentPath,
    voicedPaths.get(scene2bMathDrop.id)!,
    voicedPaths.get(scene3Physics.id)!,
    voicedPaths.get(scene4GeminiFlow.id)!,
    voicedPaths.get(scene4aWebAppStatic.id)!,
    voicedPaths.get(scene4bUseCases.id)!,
    voicedPaths.get(scene5Outro.id)!,
  ];

  console.log('\nStitching segments + layering continuous crossfaded Lyria soundtrack...');
  const stitchedNoBgm = path.join(SEGMENTS_DIR, 'stitched-voice-only.mp4');
  concatSegments(orderedSegments, stitchedNoBgm);
  layerContinuousBgm(stitchedNoBgm, FINAL_MP4);

  const totalDur = probeDurationSec(FINAL_MP4);
  const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
  const sizeMb = (fs.statSync(FINAL_MP4).size / (1024 * 1024)).toFixed(2);

  console.log(`\n=== Parallax Submission Video Built in ${elapsed}s ===`);
  console.log(`- Output:   ${FINAL_MP4}`);
  console.log(`- Size:     ${sizeMb} MB (1920x1080 @ ${FPS}fps, H.264 + AAC)`);
  console.log(`- Duration: ${totalDur.toFixed(1)}s / ${MAX_SUBMISSION_SECONDS}s limit`);
  console.log(`- Previews: ${PREVIEWS_DIR}`);
  console.log(`- Live clip: ${userDemo ?? '(placeholder — drop video/input/live-demo.mov and re-run with --skip-coded)'}`);

  const codedSec = codedScenes.reduce((sum, s) => sum + s.durationSec, 0);
  if (totalDur > MAX_SUBMISSION_SECONDS) {
    console.warn(
      `\nWARNING: Video is ${(totalDur - MAX_SUBMISSION_SECONDS).toFixed(1)}s over the 3:00 (180s) JustBuildLah cap! Trim your live-demo clip to <= ${Math.floor(MAX_SUBMISSION_SECONDS - codedSec)}s.`
    );
  } else {
    const remainingBudget = Math.floor(MAX_SUBMISSION_SECONDS - codedSec);
    console.log(
      `- Budget:   Coded scenes total ${codedSec}s -> you have up to ${remainingBudget}s (${Math.floor(remainingBudget / 60)}m ${String(remainingBudget % 60).padStart(2, '0')}s) for your live demo clip!`
    );
  }
}

main().catch((err) => {
  console.error('\nVideo build failed:', err);
  process.exit(1);
});
