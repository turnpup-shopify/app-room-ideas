import { NextResponse } from 'next/server';
import { readSets, saveSet, deleteSet, retireSet, setStandings, setFromPhoto, SET_FIELDS } from '../../../lib/surreal.js';
import { ideasState, startBatch, addIdea, tossIdea } from '../../../lib/surrealIdeas.js';
import { refreshPinPerformance } from '../../../lib/pinPerformance.js';
import { STYLE_NAMES } from '../../../lib/styleProfiles.js';

const library = () => ({ sets: readSets(), standings: setStandings(), ideas: ideasState() });

/**
 * GET  /api/surreal → { sets: [{ name, styles, retired?, setting, … }], standings, ideas, fields, styles }
 *   Starts the daily Coastal idea batch when it's due, and refreshes pin results (both in the background).
 * GET  /api/surreal?ideas=1 → { ideas }                    poll while a batch runs
 * POST /api/surreal
 *   { action: 'save', set }                       → library  add, or replace the set with the same name
 *   { action: 'delete', name }                    → library
 *   { action: 'retire', name } / 'restore'        → library  retired sets stay in the file but are never picked
 *   { action: 'fromPhoto', imageBase64, mediaType } → { set }  Claude writes a set from a photo, not saved
 *   { action: 'ideas' }                           → library  start a batch of ideas now
 *   { action: 'addIdea', id, retire?, set? }      → library  idea into the library on trial, optionally retiring a set
 *   { action: 'tossIdea', id }                    → library
 */
export async function GET(request) {
  if (new URL(request.url).searchParams.get('ideas')) return NextResponse.json({ ideas: ideasState() });
  startBatch();
  refreshPinPerformance().catch((err) => console.error('[/api/surreal] pin performance', err.message));
  return NextResponse.json({ ...library(), fields: SET_FIELDS, styles: STYLE_NAMES });
}

export async function POST(request) {
  try {
    const body = await request.json();
    switch (body.action) {
      case 'save': saveSet(body.set); break;
      case 'delete': deleteSet(body.name); break;
      case 'retire': retireSet(body.name); break;
      case 'restore': retireSet(body.name, null); break;
      case 'ideas': startBatch(true); break;
      case 'addIdea': addIdea(body.id, { retire: body.retire, set: body.set }); break;
      case 'tossIdea': tossIdea(body.id); break;
      case 'fromPhoto': return NextResponse.json({ set: await setFromPhoto({ ...body, styleNames: STYLE_NAMES }) });
      default: return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    }
    return NextResponse.json(library());
  } catch (err) {
    console.error('[/api/surreal]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
