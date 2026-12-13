import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { getAccessToken } from './pinterest.js';
import { postedPins } from './pinHistory.js';

// Pin Analytics: every pin on the account with its metrics, to find which pins get zero
// impressions and what they share (Pinterest's own export stops at the top 50).
// Read only: GETs to /pins (with pin_metrics=true, which carries 90 day and lifetime
// impressions, pin clicks, saves, and outbound clicks) and /boards. Nothing here writes to Pinterest.
// The per-pin /analytics call isn't needed because pin_metrics already has saves and outbound clicks,
// and the batch /pins/analytics endpoint is restricted for this app (401).

const API = 'https://api.pinterest.com/v5'; // production, never api-sandbox
const CACHE_FILE = join(process.cwd(), 'pin-analytics.json');
const PARTIAL_FILE = join(process.cwd(), 'pin-analytics.partial.json'); // resumes an interrupted pull
const PAGE_SIZE = 250;
const THROTTLE_MS = 300;
const MAX_RETRIES = 5;
const TOO_NEW_DAYS = 3;
const DAY_MS = 86400000;
const SCOPE_FOR = { '/pins': 'pins:read', '/boards': 'boards:read' };

// Routes can load separate module copies; keep the running job on globalThis
const state = (globalThis.__pinAnalytics ??= { running: false, progress: null, error: null });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, params, token) {
  const url = `${API}${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (res.status === 200) return data;
    if (res.status === 401 || res.status === 403) {
      // Stop and say which scope; don't work around it
      throw new Error(`Pinterest refused ${path} (${res.status}: ${data.message || 'forbidden'}). The token may be missing the ${SCOPE_FOR[path]} scope; reconnect Pinterest from the ☰ menu.`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || Math.min(60000, 2000 * 2 ** attempt);
      state.progress = { ...state.progress, note: `Pinterest said slow down, waiting ${Math.round(wait / 1000)}s` };
      await sleep(wait);
      continue;
    }
    throw new Error(`Pinterest ${path} returned ${res.status}: ${data.message || JSON.stringify(data).slice(0, 200)}`);
  }
}

async function allPages(path, params, token, onPage, resume = {}) {
  const items = resume.items ?? [];
  let bookmark = resume.bookmark ?? null;
  do {
    const data = await get(path, { ...params, page_size: PAGE_SIZE, ...(bookmark && { bookmark }) }, token);
    items.push(...(data.items ?? []));
    bookmark = data.bookmark || null;
    onPage?.(items, bookmark);
    if (bookmark) await sleep(THROTTLE_MS);
  } while (bookmark);
  return items;
}

// Every key Pinterest sent except the timestamp; null stays null ("no data", not zero)
function metricsOf(obj) {
  if (!obj) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (k !== 'last_updated') out[k] = v;
  return out;
}

function linkPath(link) {
  try {
    return link ? new URL(link).pathname : '';
  } catch {
    return '';
  }
}

function thumbnail(media) {
  const images = media?.images ?? {};
  return (images['150x150'] || images['400x300'] || Object.values(images)[0])?.url
    || media?.cover_image_url || media?.items?.[0]?.images?.['150x150']?.url || '';
}

function toRow(pin, boardNames, appIds, now) {
  const m = pin.pin_metrics;
  const created = Date.parse(pin.created_at);
  const ageDays = Number.isFinite(created) ? Math.floor((now - created) / DAY_MS) : null;
  return {
    id: String(pin.id),
    thumbnail: thumbnail(pin.media),
    pinUrl: `https://www.pinterest.com/pin/${pin.id}/`,
    title: pin.title || '',
    description: pin.description || '',
    link: pin.link || '',
    linkPath: linkPath(pin.link),
    boardId: pin.board_id || '',
    board: boardNames.get(pin.board_id) || '',
    created: pin.created_at || '',
    ageDays,
    type: pin.creative_type || '',
    product: !!pin.is_product,
    saved: !!pin.parent_pin_id,
    parentPinId: pin.parent_pin_id || '',
    owner: pin.is_owner !== false,
    promoted: !!pin.has_been_promoted,
    aiDisclosure: pin.ai_disclosures == null ? '' : JSON.stringify(pin.ai_disclosures),
    app: appIds.has(String(pin.id)),
    m90: metricsOf(m?.['90d']),
    life: metricsOf(m?.lifetime_metrics),
    metricsUpdated: m?.['90d']?.last_updated || m?.lifetime_metrics?.last_updated || '',
    tooNew: ageDays !== null && ageDays < TOO_NEW_DAYS,
  };
}

/** The cached pull: { fetched_at, rows, pinCount, metricKeys, rawSample } or null. */
export function readPinAnalytics() {
  if (!existsSync(CACHE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(CACHE_FILE, 'utf-8'));
  } catch {
    return null;
  }
}

export function pinAnalyticsStatus() {
  return { running: state.running, progress: state.progress, error: state.error };
}

/** Start a pull in the background (no-op if one is running). Resumes a partial pull from the last bookmark. */
export function startPinAnalyticsPull() {
  if (state.running) return false;
  state.running = true;
  state.error = null;
  state.progress = { stage: 'Starting', pins: 0 };
  pull()
    .catch((err) => { state.error = err.message; console.error('[pinAnalytics]', err); })
    .finally(() => { state.running = false; });
  return true;
}

async function pull() {
  const token = await getAccessToken();

  state.progress = { stage: 'Reading boards', pins: 0 };
  const boards = await allPages('/boards', {}, token);
  const boardNames = new Map(boards.map((b) => [b.id, b.name]));

  let resume = {};
  if (existsSync(PARTIAL_FILE)) {
    try { resume = JSON.parse(readFileSync(PARTIAL_FILE, 'utf-8')); } catch { resume = {}; }
  }
  state.progress = { stage: 'Reading pins', pins: resume.items?.length ?? 0, resumed: !!resume.bookmark };
  const pins = await allPages('/pins', { pin_metrics: 'true' }, token, (items, bookmark) => {
    state.progress = { ...state.progress, stage: 'Reading pins', pins: items.length, note: undefined };
    if (bookmark) writeFileSync(PARTIAL_FILE, JSON.stringify({ items, bookmark }));
  }, resume.bookmark ? resume : {});

  // Map whatever metric keys Pinterest sent; log the first raw object
  const rawSample = pins.find((p) => p.pin_metrics)?.pin_metrics ?? null;
  console.log('[pinAnalytics] first pin_metrics:', JSON.stringify(rawSample));
  const metricKeys = [...new Set(pins.flatMap((p) => [
    ...Object.keys(p.pin_metrics?.['90d'] ?? {}), ...Object.keys(p.pin_metrics?.lifetime_metrics ?? {}),
  ]))].filter((k) => k !== 'last_updated');

  const appIds = new Set(postedPins().map((p) => String(p.pinId)));
  const now = Date.now();
  const rows = pins.map((p) => toRow(p, boardNames, appIds, now));
  const result = { fetched_at: new Date(now).toISOString(), pinCount: pins.length, metricKeys, rawSample, rows };
  writeFileSync(CACHE_FILE, JSON.stringify(result));
  if (existsSync(PARTIAL_FILE)) unlinkSync(PARTIAL_FILE);
  state.progress = { stage: 'Done', pins: pins.length };
}

// CSV: every row and column, raw numbers; ids as ="…" so spreadsheets keep them as text
export const CSV_COLUMNS = [
  ['Pin ID', (r) => `="${r.id}"`],
  ['Pin URL', (r) => r.pinUrl],
  ['Title', (r) => r.title],
  ['Description', (r) => r.description],
  ['Destination link', (r) => r.link],
  ['Link path', (r) => r.linkPath],
  ['Board', (r) => r.board],
  ['Board ID', (r) => (r.boardId ? `="${r.boardId}"` : '')],
  ['Created', (r) => r.created],
  ['Age in days', (r) => r.ageDays],
  ['Type', (r) => r.type],
  ['Product pin', (r) => r.product],
  ['Saved from another pin', (r) => r.saved],
  ['Parent pin ID', (r) => (r.parentPinId ? `="${r.parentPinId}"` : '')],
  ['Owner', (r) => r.owner],
  ['Promoted', (r) => r.promoted],
  ['AI disclosure', (r) => r.aiDisclosure],
  ['Posted by this app', (r) => r.app],
  ['90d impressions', (r) => r.m90?.impression],
  ['90d pin clicks', (r) => r.m90?.pin_click],
  ['90d outbound clicks', (r) => r.m90?.outbound_click],
  ['90d saves', (r) => r.m90?.save],
  ['Lifetime impressions', (r) => r.life?.impression],
  ['Lifetime pin clicks', (r) => r.life?.pin_click],
  ['Lifetime outbound clicks', (r) => r.life?.outbound_click],
  ['Lifetime saves', (r) => r.life?.save],
  ['Lifetime comments', (r) => r.life?.comment],
  ['Lifetime reactions', (r) => r.life?.reaction],
  ['Too new', (r) => r.tooNew],
  ['Metrics updated', (r) => r.metricsUpdated],
];

export function pinAnalyticsCsv(rows) {
  const q = (v) => {
    const s = v == null ? '' : String(v).replace(/\r?\n/g, ' ');
    return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [CSV_COLUMNS.map(([h]) => h), ...rows.map((r) => CSV_COLUMNS.map(([, f]) => f(r)))]
    .map((cols) => cols.map(q).join(',')).join('\r\n');
}
