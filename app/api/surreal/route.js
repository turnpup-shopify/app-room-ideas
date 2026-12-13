import { NextResponse } from 'next/server';
import { readSets, saveSet, deleteSet, setFromPhoto, SET_FIELDS } from '../../../lib/surreal.js';
import { STYLE_NAMES } from '../../../lib/styleProfiles.js';

/**
 * GET  /api/surreal → { sets: [{ name, styles, setting, placement, lighting, color_grade, camera, materials }], fields, styles }
 * POST /api/surreal
 *   { action: 'save', set }                       → { sets }      add, or replace the set with the same name
 *   { action: 'delete', name }                    → { sets }
 *   { action: 'fromPhoto', imageBase64, mediaType } → { set }     Claude writes a set from a photo, not saved
 */
export async function GET() {
  return NextResponse.json({ sets: readSets(), fields: SET_FIELDS, styles: STYLE_NAMES });
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (body.action === 'save') {
      saveSet(body.set);
      return NextResponse.json({ sets: readSets() });
    }
    if (body.action === 'delete') {
      deleteSet(body.name);
      return NextResponse.json({ sets: readSets() });
    }
    if (body.action === 'fromPhoto') {
      return NextResponse.json({ set: await setFromPhoto({ ...body, styleNames: STYLE_NAMES }) });
    }
    return NextResponse.json({ error: 'action must be save, delete, or fromPhoto' }, { status: 400 });
  } catch (err) {
    console.error('[/api/surreal]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
