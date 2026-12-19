import fs from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { renders, weightedPick, surrealWeight, surrealMixWeight } from './renderLog.js';
import { roomStyleName } from './styleProfiles.js';
import { ideaSet } from './surrealIdeaStore.js';

// Surreal mode: instead of a room from the scene sheet, the featured products furnish a surreal
// but liveable home shaped by one natural feature (a house carved from a chalk cliff, a living
// room ending at a canyon lily pond), indoors and outdoors blending, with traces of someone living
// there. Fully random fantasy places came out too random, so every set keeps real architecture.
// prompts/surreal-sets.md is the library, one "## Name" section per set with "- Field: value"
// lines; ☰ → Surreal Sets adds them by hand or from a photo. buildPrompt picks one per room,
// weighted by keep/reject like scenes, and no two rooms in a run share a set.
const SETS_FILE = path.join(process.cwd(), 'prompts', 'surreal-sets.md');
// Light, camera, and lived-in details mixed into any set so one set doesn't render as the same picture every time
const VARIATIONS_FILE = path.join(process.cwd(), 'prompts', 'surreal-variations.md');
const KEEP_SET_OWN = 0.35; // how often a render keeps the set's own light/camera/details
const MODEL = process.env.SURREAL_MODEL || 'claude-sonnet-5-5';
const RECENT = 10;
// Coastal sets are researched daily (lib/surrealIdeas.js), tried, scored, and the weakest retired:
// a set is on trial until it has this many renders (picked 3× as often so it gets tested), and the
// library holds at most COASTAL_CAP active Coastal sets
export const MIN_RENDERS = 6;
export const COASTAL_CAP = 12;

export const SET_FIELDS = [
  { key: 'setting',     label: 'Setting' },
  { key: 'region',      label: 'Region' }, // the real place it reads as, "Location: <region>"
  { key: 'placement',   label: 'Placement' },
  { key: 'life',        label: 'Lived-in details' },
  { key: 'lighting',    label: 'Lighting' },
  { key: 'color_grade', label: 'Color grade' },
  { key: 'camera',      label: 'Camera' },
  { key: 'materials',   label: 'Materials' },
];

export const AVOID =
  'a bare landscape with no architecture; magic or fantasy effects (floating objects, glowing light, giant scale tricks, clouds indoors); ' +
  'thick fog, mist, steam, or haze around the furniture or filling the room; water on more than one side of the hero piece or spread across the floor; ' +
  'snow, rain, or droplets on the lens; dancing caustic light across every surface; ' +
  'catalog staging; any furniture besides the featured products and simple built-ins; people or animals; readable text or logos; ' +
  'cartoon, illustration, or CGI-toy look';

const REALISM =
  'photoreal like an architectural photo shoot: physically accurate light, contact shadows where each piece meets the floor, ' +
  'true reflections in water and polished surfaces, believable human scale for doors, steps, and furniture; ' +
  'a home someone could really live in, with one dreamlike idea, rendered as if it were really photographed; ' +
  'everything in it is physically possible to build, however unusual; the house stands on real ground, never floating in the sky or among clouds with nothing under it';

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
    const ret = line.match(/^\(retired:\s*([^)]*)\)\s*$/);
    if (ret) { set.retired = ret[1].trim() || 'yes'; continue; }
    if (/^\(benchmark\)\s*$/.test(line)) { set.benchmark = true; continue; }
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
    ...(s.retired ? [`(retired: ${s.retired})`] : []),
    ...(s.benchmark ? ['(benchmark)'] : []),
    ...SET_FIELDS.filter((f) => s[f.key]).map((f) => `- ${f.label}: ${String(s[f.key]).replace(/\s+/g, ' ').trim()}`),
  ].join('\n'));
  fs.writeFileSync(SETS_FILE, `${[intro, ...sections].join('\n\n')}\n`);
}

/** Add a set, or replace the one with the same name. */
export function saveSet(set) {
  const name = String(set?.name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('A name is required');
  if (!String(set.setting || '').trim()) throw new Error('A setting is required');
  const clean = { name, styles: Array.isArray(set.styles) ? set.styles : [], ...(set.retired && { retired: set.retired }), ...(set.benchmark && { benchmark: true }) };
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

/** Retire a set (kept in the file, never picked) or bring it back with retired = null. */
export function retireSet(name, retired = new Date().toISOString().slice(0, 10)) {
  const sets = readSets();
  const set = sets.find((s) => s.name === name);
  if (!set) return false;
  if (retired) set.retired = retired; else delete set.retired;
  writeSets(sets);
  return true;
}

const isCoastal = (s) => s.styles.some((st) => st.toLowerCase() === 'coastal');

/**
 * How each active Coastal set is doing: renders, ratings, render check passes, and Pinterest
 * results from the render log. score = the keep/reject pick weight (which already counts pin
 * saves and clicks as extra keeps) times the check pass rate's effect. Sets with fewer than
 * MIN_RENDERS renders are on trial and never the weakest.
 */
export function setStandings() {
  const log = renders();
  const rows = readSets().filter((s) => isCoastal(s) && !s.retired).map((s) => {
    const mine = log.filter((r) => r.surreal === s.name);
    const checked = mine.filter((r) => r.check);
    const pinned = mine.filter((r) => r.pin);
    const sum = (k) => pinned.reduce((n, r) => n + (r.pin[k] || 0), 0);
    const passRate = checked.length ? checked.filter((r) => r.check.pass).length / checked.length : null;
    return {
      name: s.name,
      renders: mine.length,
      keep: mine.filter((r) => r.rating === 'keep').length,
      reject: mine.filter((r) => r.rating === 'reject').length,
      checkPass: passRate,
      pins: pinned.length,
      saves: sum('saves'),
      clicks: sum('clicks'),
      impressions: sum('impressions'),
      score: surrealWeight(s.name) * (passRate == null ? 1 : 0.6 + 0.4 * passRate),
      trial: mine.length < MIN_RENDERS,
    };
  });
  const tested = rows.filter((r) => !r.trial).sort((a, b) => a.score - b.score);
  const weakest = tested[0]?.name || null;
  return { rows, weakest, cap: COASTAL_CAP, minRenders: MIN_RENDERS };
}

const MIX_SECTIONS = { 'light': 'light', 'camera': 'camera', 'lived-in details': 'life', 'architecture': 'arch', 'surfaces': 'surface' };
// Architecture and surfaces are added to the set (it has no "own" one), so they're drawn on most renders
const MIX_SKIP = { light: KEEP_SET_OWN, camera: KEEP_SET_OWN, life: KEEP_SET_OWN, arch: 0.1, surface: 0.3 };

/** prompts/surreal-variations.md as { light: [{ name, text, grade }], camera, life, arch, surface }. */
export function readVariations() {
  const out = { light: [], camera: [], life: [], arch: [], surface: [] };
  let text = '';
  try { text = fs.readFileSync(VARIATIONS_FILE, 'utf8'); } catch { return out; }
  let section = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^## (.+)$/);
    if (h) { section = MIX_SECTIONS[h[1].trim().toLowerCase()] || null; continue; }
    const m = section && line.match(/^- ([^:]+):\s*(.+)$/);
    if (!m) continue;
    const [body, grade] = m[2].split(/\s*\|\s*Grade:\s*/i);
    out[section].push({ name: m[1].trim(), text: body.trim(), ...(grade && { grade: grade.trim() }) });
  }
  return out;
}

/**
 * Light, camera, lived-in details, an architectural feature, and an accent surface for one render
 * of a set: light/camera/details keep the set's own value about a third of the time, else a line
 * from prompts/surreal-variations.md weighted by keep/reject, lines from the last 10 surreal
 * renders stepping back, none shared within a run.
 * @returns {{ light, camera, life, arch, surface }} each { name, text, grade? } or null (the set's own / none)
 */
function pickMix(avoid) {
  const pools = readVariations();
  const recent = renders().filter((r) => r.surrealMix).slice(-RECENT);
  const mix = {};
  for (const kind of Object.keys(MIX_SKIP)) {
    const used = new Set(recent.map((r) => r.surrealMix[kind]).filter(Boolean));
    const pool = pools[kind].filter((v) => !avoid.has(`${kind}:${v.name}`));
    if (pool.length === 0 || Math.random() < MIX_SKIP[kind]) { mix[kind] = null; continue; }
    mix[kind] = weightedPick(pool, (v) => surrealMixWeight(`${kind}:${v.name}`) * (used.has(v.name) ? 0.2 : 1));
    avoid.add(`${kind}:${mix[kind].name}`);
  }
  return mix;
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
// Untagged sets fit any style, but a Coastal room only takes the ones that are by the sea
const BY_THE_SEA = /\b(sea|seas|ocean|coast|coastal|cove|beach|bay|tide|surf|seawater|shore|harbor|lagoon)\b/i;

export function pickSet(styles, avoid = new Set()) {
  const recent = new Set(renders().slice(-RECENT).map((r) => r.surreal).filter(Boolean));
  const wanted = [].concat(styles).filter(Boolean).map((st) => String(st).toLowerCase());
  const coastal = wanted.includes('coastal');
  const fits = (s) => (s.styles.length === 0 ? !coastal || BY_THE_SEA.test(s.setting) : s.styles.some((st) => wanted.includes(st.toLowerCase())));
  const all = readSets().filter((s) => !s.retired && fits(s));
  const pool = all.filter((s) => !avoid.has(s.name));
  if (pool.length === 0) return all[Math.floor(Math.random() * all.length)] || null;
  const counts = new Map();
  for (const r of renders()) if (r.surreal) counts.set(r.surreal, (counts.get(r.surreal) || 0) + 1);
  // Coastal sets on trial come up 3× as often so they reach MIN_RENDERS and can be judged
  const trial = (s) => (isCoastal(s) && (counts.get(s.name) || 0) < MIN_RENDERS ? 3 : 1);
  return weightedPick(pool, (s) => surrealWeight(s.name) * trial(s) * (recent.has(s.name) ? 0.2 : 1));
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
  // Try it on a set or a new idea forces that one (overrides.surrealSet)
  const forced = overrides.surrealSet && (readSets().find((s) => s.name.toLowerCase() === String(overrides.surrealSet).toLowerCase()) || ideaSet(overrides.surrealSet));
  const set = forced || pickSet([room.style, room.blend], setAvoid);
  if (!set) return;
  setAvoid.add(set.name);
  if (scene.twist) twistAvoid.delete(scene.twist);

  // setAvoid also carries "light:Name"-style keys so rooms in a run don't share a variation
  const mix = pickMix(setAvoid);
  const life = mix.life ? mix.life.text : set.life;
  const styleName = roomStyleName(room);
  const sentence = (v) => (v ? `${String(v).trim().replace(/\.?$/, '.')} ` : '');
  scene.room_type = 'Surreal home';
  scene.room_details =
    sentence(set.region && `Location: ${set.region}`) +
    sentence(set.setting) +
    (mix.arch ? `Architectural feature: ${sentence(mix.arch.text.charAt(0).toLowerCase() + mix.arch.text.slice(1))}` : '') +
    (mix.surface ? `Surface: ${sentence(mix.surface.text.charAt(0).toLowerCase() + mix.surface.text.slice(1))}` : '') +
    'This is a liveable home, not a fantasy landscape: real walls, floors, steps, and openings at human scale, with the natural feature shaping the house and indoors flowing into outdoors. ' +
    sentence(set.placement) +
    'The featured products are the movable furniture, arranged as someone\'s everyday living space. ' +
    (life ? `Traces of someone living here: ${sentence(life.charAt(0).toLowerCase() + life.slice(1))}` : '') +
    `Any other decor is minimal and leans ${styleName}.`;
  // assemblePrompt adds its own period after each field
  const bare = (v) => String(v || '').trim().replace(/\.$/, '');
  scene.materials = bare(set.materials);
  scene.lighting = overrides.lighting || bare(mix.light?.text || set.lighting) || scene.lighting;
  scene.camera = overrides.camera || bare(mix.camera?.text || set.camera) || scene.camera;
  // A borrowed light brings its own grade; the set's grade was written for the set's own light
  const grade = mix.light?.grade && !overrides.lighting
    ? `${bare(mix.light.grade)}, on the place's own materials; the hero piece keeps its true color`
    : bare(set.color_grade);
  scene.color_grade = overrides.colorGrade || grade || scene.color_grade;
  scene.accessories = ''; // the filler decor lines assume a room (books on the nearest table, art against the wall)
  scene.hero_object_placement_logic = '';
  // Image models default to arches; keep them for sets that ask for one
  scene.negative_styling_rules = /\barch/i.test(`${set.setting} ${mix.arch?.text || ''}`) ? AVOID : `${AVOID}; arched openings, doorways, or windows`;
  scene.realism_constraints = REALISM;
  scene.twist = '';
  // The design style line would rebuild the set's "architecture" as a room; the style lives in the decor line instead
  scene.design_style = '';
  // What was mixed in, logged on the render so keep/reject weights each line (null = the set's own)
  scene.surreal_mix = {
    light: overrides.lighting ? null : mix.light?.name || null,
    camera: overrides.camera ? null : mix.camera?.name || null,
    life: mix.life?.name || null,
    arch: mix.arch?.name || null,
    surface: mix.surface?.name || null,
  };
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
            `not that furniture (call it "the hero piece" where it sits). If the photo is more landscape than home, interpret it as a home built into that landscape. ` +
            `Keep it physically possible (unusual architecture is fine, an indoor pool or a wave-shaped wall): the house on real ground, never floating in the sky or among clouds.\n\n` +
            (example ? `Example of a finished set:\n${JSON.stringify(example, null, 2)}\n\n` : '') +
            `Fields, each concrete and visual, written for an image model:\n` +
            `- "name": 2 to 4 words.\n` +
            `- "setting": 2 to 3 sentences on the home and the natural feature shaping it: walls, openings, stairs, built-ins, floor, water, plants, sky.\n` +
            `- "region": the real place it most reads as (e.g. "the Outer Hebrides, Scotland").\n` +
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
