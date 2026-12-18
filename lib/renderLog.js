import { readFileSync, writeFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';

// Every render and the recipe behind it (scene row, shot, filler accessories, products), with the
// keep/reject rating from the card. Publishing a render to the store or Pinterest counts as keep,
// and a pinned render's Pinterest saves and clicks add more (refreshPinPerformance() in
// lib/pinPerformance.js). buildPrompt() weights scene and filler picks by these results.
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
 * @param {{ imageUrl, aspect, style, combinationName, roomType, sceneRow, sceneName, shot, filler, twist, twistInvented, products, scrollStop?, surreal?, surrealMix? }} entry
 */
export function logRender(entry) {
  const log = readLog();
  const id = randomUUID();
  log.push({ id, at: Date.now(), rating: null, ...entry });
  writeLog(log);
  return id;
}

/** Set a render's rating: 'keep', 'reject', or null to clear, with what was wrong. Returns false if the id is unknown. */
export function rateRender(id, rating, reason) {
  const log = readLog();
  const entry = log.find((e) => e.id === id);
  if (!entry) return false;
  entry.rating = rating === 'keep' || rating === 'reject' ? rating : null;
  entry.ratedAt = Date.now();
  if (reason !== undefined) entry.reason = entry.rating === 'reject' ? reason : undefined;
  writeLog(log);
  return true;
}

/** Store the automatic render check's result ({ pass, issues }) on a logged render. */
export function setRenderCheck(id, check) {
  const log = readLog();
  const entry = log.find((e) => e.id === id);
  if (!entry) return false;
  entry.check = { pass: !!check.pass, issues: (check.issues || []).map((i) => ({ type: i.type, severity: i.severity, detail: i.detail })), redone: !!check.redone };
  writeLog(log);
  return true;
}

/** All logged renders, oldest first. */
export function renders() {
  return readLog();
}

/** Store Pinterest metrics on renders: { [renderId]: { pinId, saves, clicks, impressions } }. */
export function setPinMetrics(byId) {
  const log = readLog();
  let changed = false;
  for (const e of log) {
    if (!byId[e.id]) continue;
    e.pin = { ...byId[e.id], at: Date.now() };
    changed = true;
  }
  if (changed) writeLog(log);
}

const pinValue = (pin) => (pin?.saves ?? 0) + 3 * (pin?.clicks ?? 0);

/**
 * Extra keeps a pinned render earns from Pinterest, ranked against the other pinned renders:
 * top third +2, middle third +1, bottom third 0 (the post itself already counted as keep).
 * Pins with no saves or clicks earn nothing.
 */
function pinBonuses(log) {
  const pinned = log.filter((e) => e.pin && e.rating !== 'reject' && pinValue(e.pin) > 0)
    .sort((a, b) => pinValue(b.pin) - pinValue(a.pin));
  const bonus = new Map();
  pinned.forEach((e, i) => bonus.set(e.id, i < pinned.length / 3 ? 2 : i < (2 * pinned.length) / 3 ? 1 : 0));
  return bonus;
}

// Keyed on the file's mtime: Next can load separate copies of this module per route, so a rating
// written by /api/renders has to reach /api/rooms through the file, not this variable
let statsCache = null;

function stats() {
  const mtime = existsSync(LOG_FILE) ? statSync(LOG_FILE).mtimeMs : 0;
  if (statsCache?.mtime === mtime) return statsCache;
  const scenes = new Map();
  const filler = new Map();
  const shots = new Map();
  const twists = new Map();
  const surreal = new Map();
  const surrealMix = new Map();
  const bump = (map, key, rating, n = 1) => {
    if (key == null || key === '' || n <= 0) return;
    const s = map.get(key) || { keep: 0, reject: 0 };
    s[rating] += n;
    map.set(key, s);
  };
  const log = readLog();
  const bonus = pinBonuses(log);
  for (const e of log) {
    if (e.rating !== 'keep' && e.rating !== 'reject') continue;
    const n = e.rating === 'keep' ? 1 + (bonus.get(e.id) || 0) : 1;
    bump(scenes, e.sceneRow, e.rating, n);
    bump(shots, e.shot, e.rating, n);
    for (const line of e.filler || []) bump(filler, line, e.rating, n);
    bump(twists, e.twist, e.rating, n);
    bump(surreal, e.surreal, e.rating, n);
    for (const [kind, name] of Object.entries(e.surrealMix || {})) if (name) bump(surrealMix, `${kind}:${name}`, e.rating, n);
  }
  statsCache = { mtime, scenes, filler, shots, twists, surreal, surrealMix };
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

export function twistWeight(text) {
  return weightFor(stats().twists.get(text));
}

export function surrealWeight(name) {
  return weightFor(stats().surreal.get(name));
}

/** Weight of a Surreal mode variation line, keyed "light:Overcast", "camera:Wide", "life:Chess". */
export function surrealMixWeight(key) {
  return weightFor(stats().surrealMix.get(key));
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
