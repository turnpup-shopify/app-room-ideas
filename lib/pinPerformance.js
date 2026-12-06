// Pinterest results for logged renders: match each render to the pin made from it (pin log's
// sourceImageUrl = the render's imageUrl), fetch that pin's saves/clicks/impressions, and store
// them on the render so lib/renderLog.js can count strong pins as extra keeps.

import { postedPins } from './pinHistory.js';
import { getPinMetrics, isConnected } from './pinterest.js';
import { renders, setPinMetrics, rateRender } from './renderLog.js';

const REFRESH_MS = 24 * 60 * 60 * 1000; // a pin's metrics are re-fetched at most daily
const MAX_PER_RUN = 40;                  // spread big backlogs over several runs
const MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000; // analytics lag; a pin younger than this has nothing yet

/**
 * Refresh Pinterest metrics for pinned renders. Best effort: returns counts and never throws
 * for a single pin failing.
 * @returns {Promise<{ pinned: number, refreshed: number, failed: number, skipped?: string }>}
 */
export async function refreshPinPerformance() {
  const pinByImage = new Map(postedPins().filter((p) => p.sourceImageUrl).map((p) => [p.sourceImageUrl, p]));
  const matched = renders()
    .map((r) => ({ render: r, pin: pinByImage.get(r.imageUrl) }))
    .filter((m) => m.pin);

  // A render pinned from Saved Pins never saw the card's auto-keep; posting it is a keep
  for (const { render } of matched) {
    if (render.rating === null) rateRender(render.id, 'keep');
  }

  if (!isConnected()) return { pinned: matched.length, refreshed: 0, failed: 0, skipped: 'Pinterest not connected' };

  const due = matched
    .filter(({ render, pin }) => Date.now() - (pin.postedAt || 0) > MIN_AGE_MS && (!render.pin?.at || Date.now() - render.pin.at > REFRESH_MS))
    .slice(0, MAX_PER_RUN);

  const byId = {};
  let failed = 0;
  for (const { render, pin } of due) {
    try {
      byId[render.id] = { pinId: pin.pinId, ...(await getPinMetrics(pin.pinId, pin.postedAt)) };
    } catch (err) {
      failed++;
      console.warn(`[pinPerformance] ${pin.pinId}: ${err.message}`);
    }
  }
  setPinMetrics(byId);
  return { pinned: matched.length, refreshed: Object.keys(byId).length, failed };
}
