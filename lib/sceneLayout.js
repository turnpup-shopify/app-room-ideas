// Scene layouts: the sheet's placement column (hero_object_placement_logic) holds one line per
// kind of piece, written once per scene ("Accent chair: angled beside the pedestal table…"), so
// each prompt says where its featured products go in that room without a model call per run.
// Shared by lib/promptBuilder.js and app/page.jsx (no Node imports here).

// Order matters: the first kind whose pattern matches a featured item wins it.
export const LAYOUT_KINDS = [
  { kind: 'Sofa', test: /\b(sofa|sectional|loveseat|settee)s?\b/ },
  { kind: 'Dining chairs', test: /\bdining (room )?chairs?\b/ },
  { kind: 'Accent chair', test: /\bchairs?\b/ },
  { kind: 'Ottoman or bench', test: /\b(ottoman|bench|pouf)s?\b/ },
  { kind: 'Stools', test: /\bstools?\b/ },
  { kind: 'Coffee table', test: /\b(coffee|cocktail) tables?\b/ },
  { kind: 'Dining table', test: /\bdining tables?\b/ },
  { kind: 'Accent table', test: /\b(accent|side|end|drink) tables?\b/ },
  { kind: 'Console or sideboard', test: /\b(console|sideboard|credenza|buffet|bar cart)s?\b(?! lamp)/ },
  { kind: 'Dresser or chest', test: /\b(dresser|chest)s?\b/ },
  { kind: 'Floor lamp', test: /\bfloor lamps?\b/ },
  { kind: 'Table lamp', test: /\blamps?\b/ },
  { kind: 'Ceiling light', test: /\b(chandelier|pendant|lighting|light fixture)s?\b/ },
  { kind: 'Mirror', test: /\bmirrors?\b/ },
  { kind: 'Wall art', test: /\b(wall art|artwork|art|wall decor|canvas|clock)s?\b/ },
  { kind: 'Rug', test: /\brugs?\b/ },
];
export const DECOR_KIND = 'Decor';
export const LAYOUT_KIND_NAMES = [...LAYOUT_KINDS.map((k) => k.kind), DECOR_KIND];

const LINE = /^\s*([A-Za-z][A-Za-z ]+?)\s*:\s*(.+?)\s*$/;

/** Kind → placement line. Returns null for an old free-text note (not "Kind: line" lines). */
export function parseLayout(text) {
  const known = new Map(LAYOUT_KIND_NAMES.map((k) => [k.toLowerCase(), k]));
  const lines = new Map();
  for (const raw of String(text || '').split('\n')) {
    const m = raw.match(LINE);
    const kind = m && known.get(m[1].toLowerCase());
    if (kind) lines.set(kind, m[2].replace(/\.+$/, ''));
  }
  return lines.size ? lines : null;
}

/** The layout kinds the featured part of an item list asks for, in item order. */
function featuredKinds(itemList) {
  // Decor ("styled with …") and the scale note are not featured furniture
  const furniture = String(itemList || '').toLowerCase().split(/\bstyled with\b|\.\s+scale\b/)[0];
  const kinds = [];
  for (const item of furniture.split(/,|\band\b/)) {
    const hit = LAYOUT_KINDS.find((k) => k.test.test(item));
    if (hit && !kinds.includes(hit.kind)) kinds.push(hit.kind);
  }
  return kinds;
}

/**
 * The "Layout:" paragraph for a prompt: the scene's line for each kind of featured piece, plus
 * where decor goes. Kinds the scene has no line for are left to the staging instruction.
 * An old free-text placement note was written for one decor "hero object", so it only places decor.
 */
export function layoutParagraph(placementText, itemList) {
  const text = String(placementText || '').trim();
  if (!text) return null;
  const kinds = featuredKinds(itemList);
  const lines = parseLayout(text);
  if (!lines) return /\bon top of the featured\b/i.test(itemList) ? null : `Decor placement: ${text.replace(/\.+$/, '')}.`;
  const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const parts = kinds.filter((k) => lines.has(k)).map((k) => `the ${k.toLowerCase()}: ${lower(lines.get(k))}`);
  // styledWith() already puts decor on a featured table; the scene's decor spot would contradict it
  const decorOnFeatured = /\bon top of the featured\b/i.test(itemList);
  if (lines.has(DECOR_KIND) && !decorOnFeatured) parts.push(`decor: ${lower(lines.get(DECOR_KIND))}`);
  return parts.length ? `Layout (where each piece goes in this room): ${parts.join('; ')}.` : null;
}

// What tells a viewer which room they're in. A tight single-product pin crop otherwise drops it
// (a mirror on tile above a stone ledge, reflecting a living room chair, reads as nowhere), and a
// mirror's reflection should show this room, not the generic doorway-and-chair it defaults to.
const ROOM_CUES = [
  { test: /\b(bath|powder|vanity|ensuite)/i, room: 'bathroom',
    inFrame: 'the vanity top with a sink and faucet below the piece, or a towel on a ring beside it',
    reflection: 'the rest of the bathroom (a glass shower panel, a towel on a hook, more of the same tile), never a chair, sofa, or living room' },
  { test: /\bkitchen/i, room: 'kitchen',
    inFrame: 'a run of countertop with a faucet, range edge, or cabinet fronts',
    reflection: 'the kitchen (cabinet fronts, a range hood, open shelving), never a sofa or bed' },
  { test: /\b(bed ?room|nursery)/i, room: 'bedroom',
    inFrame: 'the corner of a made bed with soft bedding',
    reflection: 'the bedroom (the foot of the bed, a window with curtains), never a kitchen or bathroom' },
  { test: /\b(entry|foyer|hallway|mudroom)/i, room: 'entryway',
    inFrame: 'a console or bench with keys in a dish, or the edge of the front door',
    reflection: 'the entry (the front door, a coat hook, a runner), never a sofa or bed' },
  { test: /\bdining/i, room: 'dining room',
    inFrame: 'the edge of a set dining table or the back of a dining chair',
    reflection: 'the dining room (the table and chairs, a pendant light)' },
];

/** { room, inFrame, reflection } for a scene room type or combination name, or null. */
export function roomCue(roomType) {
  return ROOM_CUES.find((c) => c.test.test(String(roomType || ''))) || null;
}

/** Extra mirror line for rooms with a clear identity (bathroom, kitchen…), or ''. */
export function mirrorRoomNote(roomType) {
  const cue = roomCue(roomType);
  return cue ? `This is a ${cue.room}: the mirror reflects ${cue.reflection}.` : '';
}
