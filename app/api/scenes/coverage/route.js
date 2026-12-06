import { NextResponse } from 'next/server';
import { getConfig } from '../../../../lib/config.js';
import { fetchProducts } from '../../../../lib/shopify.js';
import { fetchScenes } from '../../../../lib/promptBuilder.js';
import { buildCoverage } from '../../../../lib/sceneCoverage.js';
import { sceneStats } from '../../../../lib/renderLog.js';

/**
 * GET /api/scenes/coverage
 * Style × room type grid of scene templates, the gaps worth filling, and keep/reject
 * stats per scene from the render log. Fetches the catalog, so it only runs on demand
 * (☰ → Scene Coverage), never on page load.
 */
export async function GET() {
  try {
    const config = getConfig();
    const [scenes, products] = await Promise.all([fetchScenes(), fetchProducts(config)]);
    const coverage = buildCoverage(scenes, products, config);

    const stats = sceneStats();
    const sceneResults = scenes
      .map((s) => ({ row: s.dataRow, name: s.room_name, roomType: s.rooms, styles: s.styles, ...(stats.get(s.dataRow) || { keep: 0, reject: 0 }) }))
      .filter((s) => s.keep + s.reject > 0)
      .sort((a, b) => (b.keep - b.reject) - (a.keep - a.reject));

    return NextResponse.json({ ...coverage, totalScenes: scenes.length, sceneResults });
  } catch (err) {
    console.error('[/api/scenes/coverage]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
