import { incompleteScenes, autoTagScenes } from '../../../../lib/sceneAutoTag.js';

/**
 * GET  /api/scenes/autotag — scene sheet rows missing a name, styles, or room types
 *      Returns { scenes: [{ dataRow, room_name, missing: [...] }] }
 * POST /api/scenes/autotag — Claude fills the blank cells from each row's description
 *      Returns { results: [{ dataRow, room_name, written, error? }] }
 */
export async function GET() {
  try {
    const rows = await incompleteScenes();
    return Response.json({
      scenes: rows.map((s) => ({ dataRow: s.dataRow, room_name: s.room_name || '', missing: s.missing, details: s.room_details.slice(0, 120) })),
    });
  } catch (err) {
    console.error('[/api/scenes/autotag]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

export async function POST() {
  try {
    return Response.json({ results: await autoTagScenes() });
  } catch (err) {
    console.error('[/api/scenes/autotag]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
