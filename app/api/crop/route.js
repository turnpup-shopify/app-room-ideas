import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fetchCleanImage, cropToAspect } from '../../../lib/cleanImage.js';

// Card images cropped to another format (crops/, gitignored). Served from this route with an absolute
// URL, so every route that downloads a card's image (publish, pins, Stories, ads) works on a crop.
const CROPS_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'crops');
const ASPECTS = ['1:1', '2:3', '4:5', '9:16'];

/** GET /api/crop?id=<id> → the cropped JPEG. */
export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id') || '';
  const file = /^[0-9a-f-]{36}$/.test(id) && path.join(/*turbopackIgnore: true*/ CROPS_DIR, `${id}.jpg`);
  if (!file || !fs.existsSync(file)) return NextResponse.json({ error: 'Unknown crop' }, { status: 404 });
  return new Response(fs.readFileSync(file), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000, immutable' } });
}

/**
 * POST /api/crop { imageUrl, aspect }
 * Center-crops the image (metadata stripped) to the aspect ratio. → { url }
 */
export async function POST(request) {
  try {
    const { imageUrl, aspect } = await request.json();
    if (!imageUrl || !ASPECTS.includes(aspect)) return NextResponse.json({ error: `imageUrl and an aspect (${ASPECTS.join(', ')}) are required` }, { status: 400 });
    const { buffer } = await fetchCleanImage(imageUrl);
    const id = randomUUID();
    fs.mkdirSync(CROPS_DIR, { recursive: true });
    fs.writeFileSync(path.join(/*turbopackIgnore: true*/ CROPS_DIR, `${id}.jpg`), await cropToAspect(buffer, aspect));
    return NextResponse.json({ url: `${new URL(request.url).origin}/api/crop?id=${id}` });
  } catch (err) {
    console.error('[/api/crop]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
