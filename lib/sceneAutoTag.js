// "Fill in tags": scene sheet rows missing a name (col A), styles (col K), or room types (col L)
// are never picked (no name drops the row; no tags leaves it to the last fallback).
// Claude names and tags them from their description, and only the blank cells are written.

import Anthropic from '@anthropic-ai/sdk';
import { fetchSceneRows, clearScenesCache, overlaySceneFill } from './promptBuilder.js';
import { STYLE_NAMES } from './styleProfiles.js';

const MODEL = process.env.SCENE_TAG_MODEL || 'claude-sonnet-5-5';
const FIELDS = ['room_name', 'styles', 'rooms'];
const DESCRIPTION_KEYS = ['room_details', 'furniture_types', 'materials', 'lighting', 'color_grade', 'negative_styling_rules'];

const splitList = (v) => String(v || '').split(',').map((t) => t.trim()).filter(Boolean);

/** Rows that have a description but are missing one of the fields, with what's missing. */
export async function incompleteScenes() {
  const rows = await fetchSceneRows();
  return rows
    .filter((s) => s.room_details)
    .map((s) => ({ ...s, missing: FIELDS.filter((f) => !s[f]) }))
    .filter((s) => s.missing.length > 0);
}

// Keep only values from the allowed list, in its spelling, at most 3
function keepAllowed(value, allowed) {
  const list = Array.isArray(value) ? value : splitList(value);
  const kept = list.map((t) => allowed.find((a) => a.toLowerCase() === String(t).trim().toLowerCase())).filter(Boolean);
  return [...new Set(kept)].slice(0, 3).join(', ');
}

async function proposeTags(rows, allRows) {
  const roomTypes = [...new Set(allRows.flatMap((s) => splitList(s.rooms)))].sort();
  const names = allRows.map((s) => s.room_name).filter(Boolean);

  const scenes = rows.map((s) => ({
    id: s.dataRow,
    ...(s.room_name && { room_name: s.room_name }),
    ...Object.fromEntries(DESCRIPTION_KEYS.filter((k) => s[k]).map((k) => [k, s[k]])),
  }));

  const prompt = `These rows from a room scene library are missing a name, design styles, or room types, so the app never picks them. For each, fill in all three from its description.

- room_name: short, plain, unique name for the scene, like "Farmhouse dining room with beams" or "Terracotta plaster lounge with glowing mirror". Sentence case, no quotes. Don't reuse an existing name. If the row already has one, return it unchanged.
- styles: 1 to 3 design styles the room truly reads as, from this list only: ${STYLE_NAMES.join(', ')}. The first is the strongest. Don't add a style just to widen reach; a product in that style has to look at home here.
- rooms: 1 to 3 room types from this list only: ${roomTypes.join(', ')}. Pick what the space is, then close variants the same shot could serve (a living room with a fireplace seating group can also be a Sitting Room).

Existing names: ${names.join('; ')}

Scenes:
${JSON.stringify(scenes, null, 1)}

Return only a JSON array, one object per scene: [{"id": <id>, "room_name": "...", "styles": ["..."], "rooms": ["..."]}]`;

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
  });
  const text = message.content.find((c) => c.type === 'text')?.text || '';
  let parsed;
  try {
    parsed = JSON.parse(text.match(/\[[\s\S]*\]/)?.[0] ?? text);
  } catch {
    throw new Error('Could not read Claude\'s tags');
  }
  return new Map(parsed.map((p) => [Number(p.id), {
    room_name: String(p.room_name || '').trim(),
    styles: keepAllowed(p.styles, STYLE_NAMES),
    rooms: keepAllowed(p.rooms, roomTypes),
  }]));
}

async function writeRow(dataRow, fields) {
  const res = await fetch(process.env.GOOGLE_SHEETS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rowIndex: dataRow, scene: fields }),
    redirect: 'follow',
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Unexpected response from Apps Script: ${text.slice(0, 200)}`); }
  if (!data.ok) throw new Error(data.error ?? 'Apps Script returned ok: false');
}

/**
 * Name and tag every incomplete row, writing only its blank cells.
 * Returns [{ dataRow, room_name, written: { field: value }, error? }].
 */
export async function autoTagScenes() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set in .env.local');
  if (!process.env.GOOGLE_SHEETS_SCRIPT_URL) throw new Error('GOOGLE_SHEETS_SCRIPT_URL is not set in .env.local');

  const rows = await incompleteScenes();
  if (rows.length === 0) return [];
  const proposals = await proposeTags(rows, await fetchSceneRows());

  const results = [];
  // One row at a time: the Apps Script edits the sheet in place
  for (const row of rows) {
    const proposal = proposals.get(row.dataRow) || {};
    const written = Object.fromEntries(row.missing.filter((f) => proposal[f]).map((f) => [f, proposal[f]]));
    const name = row.room_name || written.room_name || `Row ${row.dataRow + 2}`;
    if (Object.keys(written).length === 0) {
      results.push({ dataRow: row.dataRow, room_name: name, written, error: 'No usable tags from Claude' });
      continue;
    }
    try {
      await writeRow(row.dataRow, written);
      overlaySceneFill(row.dataRow, written);
      results.push({ dataRow: row.dataRow, room_name: name, written });
    } catch (err) {
      results.push({ dataRow: row.dataRow, room_name: name, written: {}, error: err.message });
    }
  }
  clearScenesCache();
  return results;
}
