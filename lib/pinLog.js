import { postedPins, setPostedPinMetrics } from './pinHistory.js';
import { renders } from './renderLog.js';
import { isConnected, listAllPins, listBoards, getPin, getBoard, getPinMetrics } from './pinterest.js';

// Pin log for analysis after the fact: every pin, by board and date, with what was posted (copy,
// link, pattern) and how it was made (the logged render's style, scene, detail, mode), plus the
// latest metrics (refreshPinLogMetrics, or lib/pinPerformance.js for pinned renders). No images. Pins posted before the app logged
// board/description get them from the account; pins made outside the app come from the account only.

export const PIN_LOG_COLUMNS = [
  ['date', 'Date'],
  ['time', 'Time'],
  ['board', 'Board'],
  ['source', 'Source'],
  ['pinId', 'Pin ID'],
  ['pinUrl', 'Pin URL'],
  ['title', 'Title'],
  ['description', 'Description'],
  ['altText', 'Alt text'],
  ['topics', 'Topic tags'],
  ['link', 'Link'],
  ['pattern', 'Pattern'],
  ['style', 'Style'],
  ['roomType', 'Room type'],
  ['combination', 'Combination'],
  ['sceneRow', 'Scene row'],
  ['shot', 'Shot'],
  ['aspect', 'Aspect'],
  ['scrollStop', 'Scroll stopper'],
  ['surreal', 'Surreal set'],
  ['signatureDetail', 'Signature detail'],
  ['products', 'Products in image'],
  ['rating', 'Rating'],
  ['check', 'Render check'],
  ['impressions', 'Impressions'],
  ['saves', 'Saves'],
  ['clicks', 'Outbound clicks'],
  ['metricsAsOf', 'Metrics as of'],
];

const day = (t) => new Date(t).toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function checkLabel(check) {
  if (!check) return '';
  if (check.pass === false) return 'failed';
  return (check.issues ?? []).length ? 'minor issues' : 'passed';
}

/**
 * @returns {Promise<{ rows: object[], warning?: string }>} newest first within each board, boards A to Z
 */
export async function pinLogRows() {
  const logged = postedPins();
  const renderByImage = new Map(renders().map((r) => [r.imageUrl, r]));

  let accountPins = [];
  let boardNames = new Map();
  let warning;
  if (isConnected()) {
    try {
      const [pins, boards] = await Promise.all([listAllPins(), listBoards()]);
      accountPins = pins;
      boardNames = new Map(boards.map((b) => [b.id, b.name]));
    } catch (err) {
      warning = `Couldn't read the Pinterest account (${err.message}); boards and older descriptions may be blank`;
    }
  } else {
    warning = 'Pinterest not connected; boards and older descriptions may be blank';
  }
  const accountById = new Map(accountPins.map((p) => [String(p.id), p]));

  if (isConnected() && !warning) {
    // A pin posted a moment ago can be missing from the account listing
    for (const p of logged.filter((x) => !accountById.has(String(x.pinId)) && (!x.boardId || !x.description)).slice(0, 10)) {
      try { accountById.set(String(p.pinId), await getPin(p.pinId)); } catch { /* deleted pin */ }
    }
    // Secret and archived boards aren't in the board listing
    const unknown = new Set([...logged.map((p) => p.boardId), ...accountById.values()].map((x) => (typeof x === 'string' ? x : x?.board_id))
      .filter((id) => id && !boardNames.has(id)));
    for (const id of [...unknown].slice(0, 20)) {
      try { boardNames.set(id, (await getBoard(id)).name); } catch { /* not readable */ }
    }
  }

  const rows = logged.map((p) => {
    const acct = accountById.get(String(p.pinId));
    const r = renderByImage.get(p.sourceImageUrl);
    const at = p.postedAt || Date.parse(acct?.created_at) || 0;
    const boardId = p.boardId || acct?.board_id;
    const m = [p.metrics, r?.pin].filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    return {
      at,
      date: day(at),
      time: clock(at),
      board: boardNames.get(boardId) || p.boardName || boardId || '',
      source: 'app',
      pinId: p.pinId,
      pinUrl: p.pinUrl || `https://www.pinterest.com/pin/${p.pinId}/`,
      title: p.title || acct?.title || '',
      description: p.description || acct?.description || '',
      altText: p.altText || acct?.alt_text || '',
      topics: p.topics || '',
      link: p.link || acct?.link || '',
      pattern: p.pattern || '',
      style: r?.style || '',
      roomType: r?.roomType || '',
      combination: r?.combinationName || '',
      sceneRow: r?.sceneRow ?? '',
      shot: r?.shot || '',
      aspect: r?.aspect || '',
      scrollStop: r ? (r.scrollStop ? 'yes' : 'no') : '',
      surreal: r?.surreal || '',
      signatureDetail: r?.twist || '',
      products: (r?.products ?? []).map((x) => x.handle + (x.accessory ? ' (decor)' : '')).join(', '),
      rating: r?.rating || '',
      check: checkLabel(r?.check),
      impressions: m?.impressions ?? '',
      saves: m?.saves ?? '',
      clicks: m?.clicks ?? '',
      metricsAsOf: m?.at ? day(m.at) : '',
    };
  });

  // Pins made on Pinterest itself (or before the app logged them)
  const loggedIds = new Set(logged.map((p) => String(p.pinId)));
  for (const acct of accountPins) {
    if (loggedIds.has(String(acct.id))) continue;
    const at = Date.parse(acct.created_at) || 0;
    rows.push({
      at, date: day(at), time: clock(at),
      board: boardNames.get(acct.board_id) || acct.board_id || '',
      source: 'Pinterest',
      pinId: acct.id,
      pinUrl: `https://www.pinterest.com/pin/${acct.id}/`,
      title: acct.title || '',
      description: acct.description || '',
      altText: acct.alt_text || '',
      link: acct.link || '',
    });
  }

  rows.sort((a, b) => a.board.localeCompare(b.board) || b.at - a.at);
  return { rows, warning };
}

const DAY_MS = 86400000;

/**
 * Fetch impressions/saves/clicks for app pins at least 2 days old whose numbers are a day stale.
 * Pinterest rate-limits analytics, so it does `max` per call and stops at the first limit error.
 * @returns {Promise<{ refreshed: number, remaining: number, error?: string }>}
 */
export async function refreshPinLogMetrics(max = 40) {
  if (!isConnected()) return { refreshed: 0, remaining: 0, error: 'Pinterest not connected' };
  const due = postedPins()
    .filter((p) => Date.now() - (p.postedAt || 0) > 2 * DAY_MS && (!p.metrics?.at || Date.now() - p.metrics.at > DAY_MS))
    .sort((a, b) => (a.metrics?.at || 0) - (b.metrics?.at || 0));
  const byId = {};
  let error;
  for (const p of due.slice(0, max)) {
    try {
      byId[p.pinId] = await getPinMetrics(p.pinId, p.postedAt);
    } catch (err) {
      error = err.message;
      if (/rate limit/i.test(err.message)) break;
    }
  }
  setPostedPinMetrics(byId);
  const refreshed = Object.keys(byId).length;
  return { refreshed, remaining: due.length - refreshed, ...(error && { error }) };
}

const cell = (v) => String(v ?? '').replace(/\s*\n\s*/g, ' ').replace(/\t/g, ' ').trim();

/** Tab separated, header first: pastes straight into a spreadsheet or a chat. */
export function pinLogTsv(rows) {
  return [PIN_LOG_COLUMNS.map(([, h]) => h), ...rows.map((r) => PIN_LOG_COLUMNS.map(([k]) => cell(r[k])))]
    .map((cols) => cols.join('\t')).join('\n');
}

/** RFC 4180 CSV, header first. */
export function pinLogCsv(rows) {
  const q = (v) => { const s = cell(v); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [PIN_LOG_COLUMNS.map(([, h]) => h), ...rows.map((r) => PIN_LOG_COLUMNS.map(([k]) => r[k]))]
    .map((cols) => cols.map(q).join(',')).join('\n');
}
