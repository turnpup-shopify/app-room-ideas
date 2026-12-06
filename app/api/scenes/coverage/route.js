import { NextResponse } from 'next/server';
import { getConfig } from '../../../../lib/config.js';
import { fetchProducts } from '../../../../lib/shopify.js';
import { fetchScenes } from '../../../../lib/promptBuilder.js';
import { buildCoverage } from '../../../../lib/sceneCoverage.js';
import { sceneStats, renders } from '../../../../lib/renderLog.js';
import { refreshPinPerformance } from '../../../../lib/pinPerformance.js';

/**
 * GET /api/scenes/coverage
 * Style × room type grid of scene templates, the gaps worth filling, scenes to retag, and
 * keep/reject stats per scene from the render log (after refreshing Pinterest metrics for
 * pinned renders). Fetches the catalog, so it only runs on demand (☰ → Scene Coverage).
 */
export async function GET() {
  try {
    const config = getConfig();
    const [scenes, products, pinRefresh] = await Promise.all([
      fetchScenes(),
      fetchProducts(config),
      refreshPinPerformance().catch((err) => ({ error: err.message })),
    ]);
    const coverage = buildCoverage(scenes, products, config);

    const stats = sceneStats();
    // Pinterest totals per scene from pinned renders
    const pinTotals = new Map();
    for (const r of renders()) {
      if (!r.pin || r.sceneRow == null) continue;
      const t = pinTotals.get(r.sceneRow) || { pins: 0, saves: 0, clicks: 0 };
      t.pins++;
      t.saves += r.pin.saves;
      t.clicks += r.pin.clicks;
      pinTotals.set(r.sceneRow, t);
    }
    const sceneResults = scenes
      .map((s) => ({
        row: s.dataRow, name: s.room_name, roomType: s.rooms, styles: s.styles,
        ...(stats.get(s.dataRow) || { keep: 0, reject: 0 }),
        ...(pinTotals.get(s.dataRow) || { pins: 0, saves: 0, clicks: 0 }),
      }))
      .filter((s) => s.keep + s.reject > 0)
      .sort((a, b) => (b.keep - b.reject) - (a.keep - a.reject));

    return NextResponse.json({ ...coverage, totalScenes: scenes.length, sceneResults, pinRefresh });
  } catch (err) {
    console.error('[/api/scenes/coverage]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
