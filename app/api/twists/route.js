import { NextResponse } from 'next/server';
import { readTwists, pickTwist, inventTwist, addTwist, deleteTwist, twistsFromPhoto, CATEGORIES } from '../../../lib/twists.js';
import { STYLE_NAMES } from '../../../lib/styleProfiles.js';

/**
 * GET  /api/twists → { twists: [{ category, text, styles }], categories, styles }   the library (prompts/twists.md)
 * POST /api/twists
 *   { action: 'pick', style, current? }                          → { text }      another library line
 *   { action: 'invent', style, roomType, products, roomDetails } → { text, category }   Claude writes a new one
 *   { action: 'add', text, category?, styles? }                  → { added, twists }
 *   { action: 'delete', text }                                   → { twists }
 *   { action: 'fromPhoto', imageBase64, mediaType }              → { candidates: [{ text, category, styles }] }
 */
export async function GET() {
  return NextResponse.json({ twists: readTwists(), categories: CATEGORIES, styles: STYLE_NAMES });
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (body.action === 'pick') {
      return NextResponse.json({ text: pickTwist(body.style, new Set(body.current ? [body.current] : [])) });
    }
    if (body.action === 'invent') {
      return NextResponse.json(await inventTwist(body));
    }
    if (body.action === 'add') {
      const added = addTwist(body.text, body.styles || [], body.category || undefined);
      return NextResponse.json({ added, twists: readTwists() });
    }
    if (body.action === 'delete') {
      deleteTwist(body.text);
      return NextResponse.json({ twists: readTwists() });
    }
    if (body.action === 'fromPhoto') {
      return NextResponse.json({ candidates: await twistsFromPhoto({ ...body, styleNames: STYLE_NAMES }) });
    }
    return NextResponse.json({ error: 'action must be pick, invent, add, delete, or fromPhoto' }, { status: 400 });
  } catch (err) {
    console.error('[/api/twists]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
