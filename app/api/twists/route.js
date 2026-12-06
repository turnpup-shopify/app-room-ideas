import { NextResponse } from 'next/server';
import { readTwists, pickTwist, inventTwist } from '../../../lib/twists.js';

/**
 * GET  /api/twists → { twists: [{ category, text, styles }] }   the library (prompts/twists.md)
 * POST /api/twists
 *   { action: 'pick', style, current? }                          → { text }      another library line
 *   { action: 'invent', style, roomType, products, roomDetails } → { text, category }   Claude writes a new one
 */
export async function GET() {
  return NextResponse.json({ twists: readTwists() });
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
    return NextResponse.json({ error: 'action must be pick or invent' }, { status: 400 });
  } catch (err) {
    console.error('[/api/twists]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
