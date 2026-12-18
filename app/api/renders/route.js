import { NextResponse } from 'next/server';
import { getConfig } from '../../../lib/config.js';
import { logRender, rateRender, setRenderCheck, renders } from '../../../lib/renderLog.js';
import { addTwist } from '../../../lib/twists.js';
import { cacheFrame } from '../../../lib/storyFrames.js';

/**
 * POST /api/renders
 * { action: 'log', imageUrl, aspect, style, combinationName, roomType, sceneRow, shot, accessories, twist, twistInvented, products, croppedFrom?, scrollStop?, surreal?, surrealMix? }
 *   → { id }   Logs a new render and its recipe.
 * { action: 'rate', id, rating: 'keep' | 'reject' | null, reason? }
 *   → { ok }   Rates a logged render.
 * { action: 'check', id, check: { pass, issues, redone } }
 *   → { ok }   Stores the automatic check's result on a logged render.
 */
export async function POST(request) {
  try {
    const body = await request.json();

    if (body.action === 'rate') {
      if (!body.id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
      const ok = rateRender(body.id, body.rating, body.reason);
      // A kept render with a Claude-invented signature detail adds that detail to prompts/twists.md
      const entry = ok && body.rating === 'keep' && renders().find((r) => r.id === body.id);
      if (entry?.twistInvented && entry.twist && addTwist(entry.twist, entry.style ? [entry.style] : [])) {
        console.log(`[/api/renders] Added kept signature detail to the library: ${entry.twist}`);
      }
      return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: 'Unknown render' }, { status: 404 });
    }

    if (body.action === 'check') {
      if (!body.id || !body.check) return NextResponse.json({ error: 'id and check are required' }, { status: 400 });
      const ok = setRenderCheck(body.id, body.check);
      return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: 'Unknown render' }, { status: 404 });
    }

    if (body.action === 'log') {
      if (!body.imageUrl) return NextResponse.json({ error: 'imageUrl is required' }, { status: 400 });
      // The card's accessories text is free-form; record which config filler lines it used
      const text = String(body.accessories || '');
      const filler = (getConfig().accessories || []).filter((line) => text.includes(line));
      const id = logRender({
        imageUrl: body.imageUrl,
        aspect: body.aspect,
        style: body.style,
        combinationName: body.combinationName,
        roomType: body.roomType,
        sceneRow: Number.isInteger(body.sceneRow) ? body.sceneRow : null,
        shot: body.shot || null,
        filler,
        twist: body.twist || null,
        twistInvented: !!body.twistInvented,
        products: (body.products || []).map((p) => ({ handle: p.handle, accessory: !!p.accessory })),
        ...(body.croppedFrom && { croppedFrom: body.croppedFrom }), // a crop of another logged render
        ...(body.scrollStop && { scrollStop: true }), // made in Scroll stopper mode, to compare pin results
        ...(body.surreal && { surreal: String(body.surreal) }), // the Surreal mode set it was made in (weights set picks)
        ...(body.surreal && body.surrealMix && { surrealMix: body.surrealMix }), // light/camera/details mixed into the set
      });
      cacheFrame(id, body.aspect); // local copy for stitched Stories
      return NextResponse.json({ id });
    }

    return NextResponse.json({ error: 'action must be log, rate, or check' }, { status: 400 });
  } catch (err) {
    console.error('[/api/renders]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
