import { spawn } from 'child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Instagram Stories from renders: each image gets a slow push-in (or pull-out), consecutive images
// crossfade, and every Story carries a frosted glass "link in bio" pill centered near the bottom (Stories posted
// through the API can't have link stickers). Image Stories would need a public URL, so even a
// single render goes up as video. 1080x1920 H.264 + silent AAC.
const FFMPEG = process.env.FFMPEG_PATH || '/opt/homebrew/bin/ffmpeg';
const MAGICK = process.env.MAGICK_PATH || 'magick';
const FPS = 30;
const ZOOM = 0.08;
const FADE = 0.6;
export const STORY_MAX_SECONDS = 60;
export const STORY_CTA = 'link in bio';
// Homebrew's ffmpeg has no drawtext, so the label is drawn with ImageMagick and overlaid
const CTA_FONT = '/System/Library/Fonts/Avenir Next.ttc';
const CTA_SIZE = 40;
// Centered across the frame, above Instagram's reply bar
const CTA_BOTTOM = 300;
const CTA_PAD_X = 44;
const CTA_PAD_Y = 22;
const CTA_BLUR = 24;

/** Longest a stitched Story can run with `seconds` per image (crossfades overlap). */
export function maxStoryImages(seconds) {
  return Math.max(1, Math.floor((STORY_MAX_SECONDS - FADE) / (seconds - FADE)));
}

/** Length of a Story of `count` images at `seconds` each. */
export function storyDuration(count, seconds) {
  return count * seconds - Math.max(0, count - 1) * FADE;
}

/**
 * Turn a still image into an 8 second 9:16 Story MP4.
 * @param {Buffer} image - JPEG/PNG
 * @returns {Promise<Buffer>}
 */
export function stillToStory(image) {
  return imagesToStory([image], { seconds: 8 });
}

/**
 * Stitch images into one Story MP4. Images that aren't 9:16 are center-cropped to fit.
 * @param {Buffer[]} images - JPEG/PNG, in order
 * @param {{ seconds?: number }} opts - seconds each image is on screen, crossfades included
 * @returns {Promise<Buffer>}
 */
export async function imagesToStory(images, { seconds = 3 } = {}) {
  if (!images.length) throw new Error('No images to put in the Story');
  if (storyDuration(images.length, seconds) > STORY_MAX_SECONDS) {
    throw new Error(`A Story can run ${STORY_MAX_SECONDS} seconds: at most ${maxStoryImages(seconds)} images at ${seconds}s each`);
  }
  const dir = await fs.mkdtemp(path.join(/*turbopackIgnore: true*/ os.tmpdir(), 'story-'));
  const output = path.join(/*turbopackIgnore: true*/ dir, 'story.mp4');
  try {
    const inputs = [];
    for (const [i, image] of images.entries()) {
      const file = path.join(/*turbopackIgnore: true*/ dir, `${i}.jpg`);
      await fs.writeFile(file, image);
      inputs.push('-i', file);
    }
    const duration = storyDuration(images.length, seconds);
    const cta = await drawCta(dir);
    // Stills looped for the whole Story so alphamerge has a mask on every frame
    inputs.push('-loop', '1', '-t', String(duration), '-i', cta.mask, '-loop', '1', '-t', String(duration), '-i', cta.face);

    const frames = Math.round(seconds * FPS);
    const n = images.length;
    // Upscale first so zoompan's integer crop steps don't jitter; alternate push-in and pull-out
    const parts = images.map((_, i) => {
      const z = i % 2 ? `${1 + ZOOM}-${ZOOM}*on/${frames}` : `1+${ZOOM}*on/${frames}`;
      return `[${i}:v]scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,` +
        `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${FPS},` +
        `format=yuv420p,setsar=1[v${i}]`;
    });
    let last = 'v0';
    for (let i = 1; i < n; i++) {
      parts.push(`[${last}][v${i}]xfade=transition=fade:duration=${FADE}:offset=${(i * (seconds - FADE)).toFixed(3)}[x${i}]`);
      last = `x${i}`;
    }
    // Glass pill: blur the video under it, cut to the pill shape, then the tint, rim, and text on top
    const x = (1080 - cta.w) / 2;
    const y = 1920 - cta.h - CTA_BOTTOM;
    parts.push(
      `[${last}]split[base][under]`,
      `[under]crop=${cta.w}:${cta.h}:${x}:${y},boxblur=${CTA_BLUR}:3,format=rgba[blur]`,
      `[${n}:v]format=gray[mask]`,
      `[blur][mask]alphamerge[glass]`,
      `[base][glass]overlay=${x}:${y}[frosted]`,
      `[frosted][${n + 1}:v]overlay=${x}:${y},format=yuv420p[out]`,
    );
    await run([
      '-y', ...inputs,
      '-f', 'lavfi', '-t', String(duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-filter_complex', parts.join(';'),
      '-map', '[out]', '-map', `${n + 2}:a`, '-t', String(duration),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart', output,
    ], 60_000 + n * 20_000);
    return await fs.readFile(output);
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The "link in bio" pill as two PNGs: a grayscale pill mask (cuts the blurred video to shape) and
 * the face drawn over it (a faint white tint, a thin bright rim, white text with a soft shadow).
 * @returns {Promise<{ mask: string, face: string, w: number, h: number }>}
 */
async function drawCta(dir) {
  // Size the pill from the text's real width; -annotate with gravity center then centers the text on it
  const size = await exec(MAGICK, ['-font', CTA_FONT, '-pointsize', String(CTA_SIZE), `label:${STORY_CTA}`, '-format', '%w %h', 'info:']);
  const [tw, th] = size.trim().split(/\s+/).map(Number);
  // Even sizes so the crop and overlay land on whole yuv420p pixels
  const w = Math.ceil((tw + CTA_PAD_X * 2) / 2) * 2;
  const h = Math.ceil((th + CTA_PAD_Y * 2) / 2) * 2;
  const pill = `roundrectangle 0,0,${w - 1},${h - 1},${h / 2},${h / 2}`;
  const mask = path.join(/*turbopackIgnore: true*/ dir, 'cta-mask.png');
  const face = path.join(/*turbopackIgnore: true*/ dir, 'cta-face.png');
  await exec(MAGICK, ['-size', `${w}x${h}`, 'xc:black', '-fill', 'white', '-draw', pill, mask]);
  await exec(MAGICK, [
    '-size', `${w}x${h}`, 'xc:none',
    '-fill', 'rgba(255,255,255,0.18)', '-stroke', 'rgba(255,255,255,0.55)', '-strokewidth', '2',
    '-draw', `roundrectangle 1,1,${w - 2},${h - 2},${h / 2 - 1},${h / 2 - 1}`, '-stroke', 'none',
    '-font', CTA_FONT, '-pointsize', String(CTA_SIZE), '-gravity', 'center',
    '-fill', 'rgba(0,0,0,0.28)', '-annotate', '+0+1', STORY_CTA, // soft shadow keeps white text readable on bright skies
    '-fill', 'white', '-annotate', '+0-1', STORY_CTA,
    face,
  ]);
  return { mask, face, w, h };
}

function exec(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed: ${err.trim().split('\n').pop()}`))));
  });
}

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args);
    let stderr = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('Making the Story video timed out')); }, timeoutMs);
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
