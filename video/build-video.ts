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
  scene1Hook,
  scene2LiveDemoPlaceholder,
  scene2bMathDrop,
  scene3Physics,
  scene4GeminiFlow,
  scene5Outro,
  type SceneSpec,
} from './scenes.js';

const VIDEO_DIR = path.resolve(process.cwd(), 'video');
const INPUT_DIR = path.join(VIDEO_DIR, 'input');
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

function normalizeUserDemoClip(inputPath: string, outMp4: string): void {
  console.log(`Normalizing live demo clip: ${inputPath}`);
  const withAudio = hasAudioStream(inputPath);
  const vf = [
    `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`,
    `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=#ffffff`,
    `fps=${FPS}`,
    `format=yuv420p`,
  ].join(',');

  const args = withAudio
    ? [
        '-y',
        '-i',
        inputPath,
        '-vf',
        vf,
        '-af',
        'loudnorm=I=-16:TP=-1.5:LRA=11',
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
        '-movflags',
        '+faststart',
        outMp4,
      ]
    : [
        '-y',
        '-i',
        inputPath,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-vf',
        vf,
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
      ];

  execFileSync('ffmpeg', args, { stdio: 'inherit' });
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

  const codedScenes: SceneSpec[] = [
    scene1Hook,
    scene2bMathDrop,
    scene3Physics,
    scene4GeminiFlow,
    scene5Outro,
  ];

  for (const scene of codedScenes) {
    const outPath = path.join(SEGMENTS_DIR, `${scene.id}.mp4`);
    if (skipCoded && fs.existsSync(outPath)) {
      console.log(`Reusing cached segment [${scene.id}]`);
      continue;
    }
    await renderCodedScene(scene, outPath);
  }

  const userDemo = findDemoClip(cliDemoPath);
  const demoSegmentPath = path.join(SEGMENTS_DIR, '02-live-demo.mp4');
  if (userDemo) {
    normalizeUserDemoClip(userDemo, demoSegmentPath);
  } else {
    console.log('No live demo clip found in video/input/ — rendering placeholder slot.');
    await renderCodedScene(scene2LiveDemoPlaceholder, demoSegmentPath);
  }

  const orderedSegments = [
    path.join(SEGMENTS_DIR, `${scene1Hook.id}.mp4`),
    demoSegmentPath,
    path.join(SEGMENTS_DIR, `${scene2bMathDrop.id}.mp4`),
    path.join(SEGMENTS_DIR, `${scene3Physics.id}.mp4`),
    path.join(SEGMENTS_DIR, `${scene4GeminiFlow.id}.mp4`),
    path.join(SEGMENTS_DIR, `${scene5Outro.id}.mp4`),
  ];

  console.log('\nStitching final MP4...');
  concatSegments(orderedSegments, FINAL_MP4);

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
