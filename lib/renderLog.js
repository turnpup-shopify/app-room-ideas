import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';

// Every render and the recipe behind it (scene row, shot, filler accessories, products), with the
// keep/reject rating from the card. Publishing a render to the store or Pinterest counts as keep.
// buildPrompt() weights scene and filler picks by these results so winners come up more often.
const LOG_FILE = join(process.cwd(), 'render-log.json');

function readLog() {
  if (!existsSync(LOG_FILE)) return [];
  try {
    return JSON.parse(readFileSync(LOG_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function writeLog(log) {
  writeFileSync(LOG_FILE, JSON.stringify(log, null, 2));
  statsCache = null;
}

/**
 * Log a new render. Returns its id.
 * @param {{ imageUrl, aspect, style, combinationName, roomType, sceneRow, sceneName, shot, filler, products }} entry
 */
export function logRender(entry) {
  const log = readLog();
  const id = randomUUID();
  log.push({ id, at: Date.now(), rating: null, ...entry });
  writeLog(log);
  return id;
}

/** Set a render's rating: 'keep', 'reject', or null to clear. Returns false if the id is unknown. */
export function rateRender(id, rating) {
  const log = readLog();
  const entry = log.find((e) => e.id === id);
  if (!entry) return false;
  entry.rating = rating === 'keep' || rating === 'reject' ? rating : null;
  entry.ratedAt = Date.now();
  writeLog(log);
  return true;
}

let statsCache = null;

function stats() {
  if (statsCache) return statsCache;
  const scenes = new Map();
  const filler = new Map();
  const shots = new Map();
  const bump = (map, key, rating) => {
    if (key == null || key === '') return;
    const s = map.get(key) || { keep: 0, reject: 0 };
    s[rating]++;
    map.set(key, s);
  };
  for (const e of readLog()) {
    if (e.rating !== 'keep' && e.rating !== 'reject') continue;
    bump(scenes, e.sceneRow, e.rating);
    bump(shots, e.shot, e.rating);
    for (const line of e.filler || []) bump(filler, line, e.rating);
  }
  statsCache = { scenes, filler, shots };
  return statsCache;
}

/** Map of scene dataRow → { keep, reject }. */
export function sceneStats() {
  return stats().scenes;
}

/** Map of shot key → { keep, reject }. */
export function shotStats() {
  return stats().shots;
}

/**
 * Pick weight from keep/reject counts: 1 with no ratings, up toward 2 for steady keeps,
 * down toward 0.1 for steady rejects. Smoothed so one rating doesn't swing it far.
 */
function weightFor(s) {
  if (!s) return 1;
  return Math.max(0.1, (2 * (s.keep + 1)) / (s.keep + s.reject + 2));
}

export function sceneWeight(dataRow) {
  return weightFor(stats().scenes.get(dataRow));
}

export function fillerWeight(line) {
  return weightFor(stats().filler.get(line));
}

/** Random pick from items, weighted by weightOf(item). */
export function weightedPick(items, weightOf) {
  const weights = items.map(weightOf);
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}
