import { spawn } from 'child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// Instagram Reels must be video, so a 9:16 still becomes a short clip with a slow push-in.
// 1080x1920 H.264 + silent AAC (Reels spec), ~8 seconds.
const FFMPEG = process.env.FFMPEG_PATH || '/opt/homebrew/bin/ffmpeg';
const SECONDS = 8;
const FPS = 30;
const ZOOM_END = 1.08;
const TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Turn a still image into a 9:16 Reel MP4.
 * @param {Buffer} image - JPEG/PNG
 * @returns {Promise<Buffer>}
 */
export async function stillToReel(image) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reel-'));
  const input = path.join(dir, `${crypto.randomUUID()}.jpg`);
  const output = path.join(dir, 'reel.mp4');
  try {
    await fs.writeFile(input, image);
    const frames = SECONDS * FPS;
    // Upscale first so zoompan's integer crop steps don't jitter
    const filter =
      `scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,` +
      `zoompan=z='1+${(ZOOM_END - 1).toFixed(3)}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${FPS},` +
      `format=yuv420p`;
    await run([
      '-y', '-loop', '1', '-i', input,
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-vf', filter, '-t', String(SECONDS),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-shortest',
      '-movflags', '+faststart', output,
    ]);
    return await fs.readFile(output);
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function run(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    let stderr = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('Making the Reel video timed out')); }, TIMEOUT_MS);
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err.code === 'ENOENT' ? new Error('ffmpeg is not installed (brew install ffmpeg)') : err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${stderr.split('\n').filter(Boolean).slice(-2).join(' ')}`));
    });
  });
}
