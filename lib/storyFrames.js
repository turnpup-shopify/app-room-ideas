import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { renders } from './renderLog.js';
import { fetchCleanImage, resizeImageBuffer } from './cleanImage.js';

// Local copies of renders for stitched Stories (story-frames/, gitignored), so they don't depend on
// the image CDN keeping old files. Cached when a render is logged, or on first use for older ones.
// Stitched videos are kept in story-videos/ (gitignored) until posted or downloaded.
const FRAMES_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'story-frames');
export const VIDEOS_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'story-videos');
// Renders that crop to 9:16 without losing the room: 9:16 itself, and 2:3 / 4:5 center-cropped
export const STORY_ASPECTS = ['9:16', '2:3', '4:5'];

const framePath = (id) => path.join(FRAMES_DIR, `${id}.jpg`);

/** Renders that can go in a stitched Story, newest first (rejected ones left out). */
export function storyCandidates() {
  const all = renders();
  const usable = (r) => STORY_ASPECTS.includes(r.aspect) && r.rating !== 'reject';
  // A crop is left out when its original is already offered (the Story crops that one itself)
  const offered = new Set(all.filter(usable).map((r) => r.id));
  return all
    .filter((r) => usable(r) && !offered.has(r.croppedFrom))
    .reverse()
    .map((r) => ({
      id: r.id, imageUrl: r.imageUrl, aspect: r.aspect, at: r.at, rating: r.rating,
      style: r.style, roomType: r.roomType, combinationName: r.combinationName,
      checkFailed: r.check?.pass === false, cached: fs.existsSync(framePath(r.id)),
    }));
}

/** The cleaned JPEG for a logged render, from story-frames/ or downloaded and saved there. */
export async function frameFor(id) {
  const file = framePath(id);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const render = renders().find((r) => r.id === id);
  if (!render) throw new Error(`Unknown render ${id}`);
  const { buffer } = await fetchCleanImage(render.imageUrl);
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
  fs.writeFileSync(file, buffer);
  return buffer;
}

/** A small JPEG of the render for the picker grid (cached next to the frame). */
export async function thumbFor(id) {
  const file = path.join(FRAMES_DIR, `${id}.thumb.jpg`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const thumb = await resizeImageBuffer(await frameFor(id), 480);
  fs.writeFileSync(file, thumb);
  return thumb;
}

/** Save a copy of a new render in the background (never throws). */
export function cacheFrame(id, aspect) {
  if (!STORY_ASPECTS.includes(aspect)) return;
  frameFor(id).catch((err) => console.warn(`[storyFrames] Could not cache render ${id}: ${err.message}`));
}

/** Store a stitched video; returns its id. */
export function saveVideo(buffer) {
  const id = randomUUID();
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  fs.writeFileSync(path.join(VIDEOS_DIR, `${id}.mp4`), buffer);
  return id;
}

/** A stitched video's bytes, or null (ids are UUIDs, so no path tricks). */
export function readVideo(id) {
  if (!/^[0-9a-f-]{36}$/.test(id || '')) return null;
  const file = path.join(VIDEOS_DIR, `${id}.mp4`);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}
