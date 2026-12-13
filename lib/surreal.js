import fs from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { renders, weightedPick, surrealWeight } from './renderLog.js';
import { roomStyleName } from './styleProfiles.js';

// Surreal mode: instead of a room from the scene sheet, the featured products furnish a surreal
// but liveable home shaped by one natural feature (a house carved from a chalk cliff, a living
// room ending at a canyon lily pond), indoors and outdoors blending, with traces of someone living
// there. Fully random fantasy places came out too random, so every set keeps real architecture.
// prompts/surreal-sets.md is the library, one "## Name" section per set with "- Field: value"
// lines; ☰ → Surreal Sets adds them by hand or from a photo. buildPrompt picks one per room,
// weighted by keep/reject like scenes, and no two rooms in a run share a set.
const SETS_FILE = path.join(process.cwd(), 'prompts', 'surreal-sets.md');
const MODEL = process.env.SURREAL_MODEL || 'claude-sonnet-5-5';
const RECENT = 10;

export const SET_FIELDS = [
  { key: 'setting',     label: 'Setting' },
  { key: 'placement',   label: 'Placement' },
  { key: 'life',        label: 'Lived-in details' },
  { key: 'lighting',    label: 'Lighting' },
  { key: 'color_grade', label: 'Color grade' },
  { key: 'camera',      label: 'Camera' },
  { key: 'materials',   label: 'Materials' },
];

const AVOID =
  'a bare landscape with no architecture; magic or fantasy effects (floating objects, glowing light, giant scale tricks, clouds indoors); ' +
  'thick fog, mist, steam, or haze around the furniture or filling the room; water on more than one side of the hero piece or spread across the floor; ' +
  'snow, rain, or droplets on the lens; dancing caustic light across every surface; ' +
  'catalog staging; any furniture besides the featured products and simple built-ins; people or animals; readable text or logos; ' +
  'cartoon, illustration, or CGI-toy look';

const REALISM =
  'photoreal like an architectural photo shoot: physically accurate light, contact shadows where each piece meets the floor, ' +
  'true reflections in water and polished surfaces, believable human scale for doors, steps, and furniture; ' +
  'a home someone could really live in, with one dreamlike idea, rendered as if it were really photographed';

function readFile() {
  try {
    return fs.readFileSync(SETS_FILE, 'utf8');
  } catch {
    return '# Surreal sets\n\n';
  }
}

/** @returns {{ name: string, styles: string[], setting, placement, lighting, color_grade, camera, materials }[]} */
export function readSets() {
  const out = [];
  let set = null;
  for (const line of readFile().split('\n')) {
    const h = line.match(/^## (.+)$/);
    if (h) { set = { name: h[1].trim(), styles: [] }; out.push(set); continue; }
    if (!set) continue;
    const st = line.match(/^\(styles:\s*([^)]*)\)\s*$/);
    if (st) { set.styles = st[1].split(',').map((s) => s.trim()).filter(Boolean); continue; }
    const f = line.match(/^- ([^:]+):\s*(.+)$/);
    const field = f && SET_FIELDS.find((x) => x.label.toLowerCase() === f[1].trim().toLowerCase());
    if (field) set[field.key] = f[2].trim();
  }
  return out.filter((s) => s.setting);
}

function writeSets(sets) {
  const intro = readFile().split(/^## /m)[0].replace(/\s*$/, '');
  const sections = sets.map((s) => [
    `## ${s.name}`,
    ...(s.styles?.length ? [`(styles: ${s.styles.join(', ')})`] : []),
    ...SET_FIELDS.filter((f) => s[f.key]).map((f) => `- ${f.label}: ${String(s[f.key]).replace(/\s+/g, ' ').trim()}`),
  ].join('\n'));
  fs.writeFileSync(SETS_FILE, `${[intro, ...sections].join('\n\n')}\n`);
}

/** Add a set, or replace the one with the same name. */
export function saveSet(set) {
  const name = String(set?.name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('A name is required');
  if (!String(set.setting || '').trim()) throw new Error('A setting is required');
  const clean = { name, styles: Array.isArray(set.styles) ? set.styles : [] };
  for (const f of SET_FIELDS) clean[f.key] = String(set[f.key] || '').trim();
  const sets = readSets();
  const i = sets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
  if (i === -1) sets.push(clean); else sets[i] = clean;
  writeSets(sets);
}

/** Delete the set with this name. Returns false if it wasn't found. */
export function deleteSet(name) {
  const sets = readSets();
  const kept = sets.filter((s) => s.name !== name);
  if (kept.length === sets.length) return false;
  writeSets(kept);
  return true;
}

/** True when the filters ask for Surreal mode. */
export function isSurreal(filters = {}) {
  return !!filters.surreal && filters.surreal !== 'false';
}

/**
 * One set for a room in these styles (the room's style, plus Coastal in Coastal mode): sets whose renders get kept come up more often, rejected ones
 * less, and sets used in the last 10 renders step back.
 * @param {Set<string>} avoid - sets already given to other rooms in this run
 */
export function pickSet(styles, avoid = new Set()) {
  const recent = new Set(renders().slice(-RECENT).map((r) => r.surreal).filter(Boolean));
  const wanted = [].concat(styles).filter(Boolean).map((st) => String(st).toLowerCase());
  const fits = (s) => s.styles.length === 0 || s.styles.some((st) => wanted.includes(st.toLowerCase()));
  const all = readSets().filter(fits);
  const pool = all.filter((s) => !avoid.has(s.name));
  if (pool.length === 0) return all[Math.floor(Math.random() * all.length)] || null;
  return weightedPick(pool, (s) => surrealWeight(s.name) * (recent.has(s.name) ? 0.2 : 1));
}

/**
 * Replace a built scene with a surreal set, in place. The products, their fidelity and staging
 * rules stay; the room, its layout, and the signature detail go (the set is the surprise).
 * @param {Object} scene - from buildPrompt
 * @param {Object} overrides - the run's filters (lighting/camera/colorGrade set by the user are kept)
 * @param {Object} room - for the style nod in the decor
 * @param {Set<string>} setAvoid - set names already given to other rooms in this run
 * @param {Set<string>} twistAvoid - the dropped signature detail is released for other rooms
 */
export function applySurreal(scene, overrides, room, setAvoid, twistAvoid) {
  const set = pickSet([room.style, room.blend], setAvoid);
  if (!set) return;
  setAvoid.add(set.name);
  if (scene.twist) twistAvoid.delete(scene.twist);

  const styleName = roomStyleName(room);
  const sentence = (v) => (v ? `${String(v).trim().replace(/\.?$/, '.')} ` : '');
  scene.room_type = 'Surreal home';
  scene.room_details =
    sentence(set.setting) +
    'This is a liveable home, not a fantasy landscape: real walls, floors, steps, and openings at human scale, with the natural feature shaping the house and indoors flowing into outdoors. ' +
    sentence(set.placement) +
    'The featured products are the movable furniture, arranged as someone\'s everyday living space. ' +
    (set.life ? `Traces of someone living here: ${sentence(set.life.charAt(0).toLowerCase() + set.life.slice(1))}` : '') +
    `Any other decor is minimal and leans ${styleName}.`;
  // assemblePrompt adds its own period after each field
  const bare = (v) => String(v || '').trim().replace(/\.$/, '');
  scene.materials = bare(set.materials);
  scene.lighting = overrides.lighting || bare(set.lighting) || scene.lighting;
  scene.camera = overrides.camera || bare(set.camera) || scene.camera;
  scene.color_grade = overrides.colorGrade || bare(set.color_grade) || scene.color_grade;
  scene.accessories = ''; // the filler decor lines assume a room (books on the nearest table, art against the wall)
  scene.hero_object_placement_logic = '';
  scene.negative_styling_rules = AVOID;
  scene.realism_constraints = REALISM;
  scene.twist = '';
  // The design style line would rebuild the set's "architecture" as a room; the style lives in the decor line instead
  scene.design_style = '';
  scene.surreal = set.name; // also blocks /api/sync-scene from writing this back over the sheet row
}

/**
 * Claude reads a photo of a fantasy set the user loves and writes it up as a set for the library,
 * with the furniture in it described as a placeholder spot for our products.
 * @returns {Promise<{ name, styles, setting, placement, lighting, color_grade, camera, materials }>}
 */
export async function setFromPhoto({ imageBase64, mediaType = 'image/jpeg', styleNames = [] }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  if (!imageBase64) throw new Error('imageBase64 is required');
  const example = readSets()[0];
  const client = new Anthropic({ apiKey });
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 3000,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        {
          type: 'text',
          text:
            `This is a surreal furniture image someone loves. We render a home store's real furniture into surreal but liveable homes like this one ` +
            `for Pinterest: a real living space you could move into, shaped by one natural feature (carved from a cliff, opening onto a pond, half-buried in a dune), ` +
            `indoors and outdoors blending, with small traces of someone living there. Never a bare fantasy landscape. ` +
            `Write this place up as a reusable "set": the furniture in the photo will be replaced by our products, so describe the home and its setting, ` +
            `not that furniture (call it "the hero piece" where it sits). If the photo is more landscape than home, interpret it as a home built into that landscape.\n\n` +
            (example ? `Example of a finished set:\n${JSON.stringify(example, null, 2)}\n\n` : '') +
            `Fields, each concrete and visual, written for an image model:\n` +
            `- "name": 2 to 4 words.\n` +
            `- "setting": 2 to 3 sentences on the home and the natural feature shaping it: walls, openings, stairs, built-ins, floor, water, plants, sky.\n` +
            `- "placement": one sentence on where the hero piece sits in it.\n` +
            `- "life": one sentence listing 2 or 3 small lived-in traces (an open newspaper, a cup, sandals by the door). No cigarettes, alcohol, or anything branded.\n` +
            `- "lighting": one sentence: direction, time of day, quality.\n` +
            `- "color_grade": one sentence: palette, contrast, mood; say how the hero piece should stand out.\n` +
            `- "camera": one sentence: vertical frame, height, angle, what's blurred in the foreground, how big the hero piece is.\n` +
            `- "materials": a short comma list of the set's surfaces.\n` +
            `- "styles": the design styles whose furniture would suit it, from: ${styleNames.join(', ')}. [] if almost any.\n` +
            `No people, animals, readable text, logos, brand or artist names.\n` +
            `Return only JSON with those keys.`,
        },
      ],
    }],
  });
  const json = JSON.parse(replyText(message).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  const allowed = new Map(styleNames.map((n) => [n.toLowerCase(), n]));
  const out = { name: String(json.name || '').trim(), styles: (Array.isArray(json.styles) ? json.styles : []).map((s) => allowed.get(String(s).toLowerCase())).filter(Boolean) };
  for (const f of SET_FIELDS) out[f.key] = String(json[f.key] || '').trim();
  return out;
}
