// Prompt builder
// Fetches scene templates from a Google Sheets CSV and builds prompts
// by picking a random template and injecting product descriptions.

import { weightedPick, sceneWeight, fillerWeight } from './renderLog.js';
import { pickTwist } from './twists.js';
import { getConfig } from './config.js';
import { styleProfile, blendedProfile, roomStyleName } from './styleProfiles.js';
import { layoutParagraph, mirrorRoomNote } from './sceneLayout.js';
import { isScrollStop, applyScrollStop } from './scrollStop.js';
import { isSurreal, applySurreal } from './surreal.js';

const SCENES_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vTjHCJEc5XQvvRp46F_aDH0trJc1AAYaW1SZsnKcGI7WFcgBVrgMlWfvnj4MsSU-33xjL-VZE7XRmQk/pub?output=csv';

// ─── CSV cache ───────────────────────────────────────────────────────────────
let cachedScenes = null;
let cacheTimestamp = 0;
const CACHE_TTL = 5 * 60 * 1000; // refresh every 5 minutes

/**
 * Parse a CSV string into an array of objects keyed by header row.
 * Handles quoted fields with commas and newlines.
 */
function parseCSV(text) {
  const rows = [];
  let current = '';
  let inQuotes = false;
  const chars = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const fields = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (inQuotes) {
      if (ch === '"' && chars[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
      } else if (ch === '\n') {
        fields.push(current);
        current = '';
        rows.push([...fields]);
        fields.length = 0;
      } else {
        current += ch;
      }
    }
  }
  if (current || fields.length > 0) {
    fields.push(current);
    rows.push(fields);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = (row[i] || '').trim();
    });
    return obj;
  });
}

export async function fetchScenes() {
  return (await fetchSceneRows()).filter((s) => s.room_name);
}

// Cells written by "Fill in tags" (lib/sceneAutoTag.js), laid over blank cells of the published CSV
// for 20 minutes: it can lag the sheet, and a stale copy would offer to fill the same rows again.
// On globalThis: routes can load separate module copies.
const pendingFills = (globalThis.__sceneFills ??= new Map()); // dataRow → { fields, at }
const FILL_OVERLAY_TTL = 20 * 60 * 1000;

export function overlaySceneFill(dataRow, fields) {
  pendingFills.set(dataRow, { fields, at: Date.now() });
}

/**
 * Every non-blank sheet row, including ones with no room_name (which fetchScenes drops),
 * each with its dataRow.
 */
export async function fetchSceneRows() {
  if (!cachedScenes || Date.now() - cacheTimestamp >= CACHE_TTL) {
    let text;
    try {
      // The published-CSV link can serve a copy several edits old; a unique URL gets the current sheet
      const res = await fetch(`${SCENES_CSV_URL}&_=${Date.now()}`, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`Failed to fetch scene CSV: ${res.status}`);
      text = await res.text();
    } catch (err) {
      // A slow or failed sheet fetch shouldn't empty the dropdowns: serve the last good copy
      if (!cachedScenes) throw err;
      console.warn(`[promptBuilder] Scene CSV fetch failed, using cached copy: ${err.message}`);
    }
    if (text !== undefined) {
      // dataRow is the row's position below the header, kept before dropping blank rows so
      // /api/sync-scene writes to the right sheet row even when blank rows sit between scenes.
      cachedScenes = parseCSV(text)
        .map((s, i) => ({ ...s, dataRow: i }))
        .filter((s) => Object.entries(s).some(([k, v]) => k !== 'dataRow' && v));
      cacheTimestamp = Date.now();
      console.log(`[promptBuilder] Loaded ${cachedScenes.filter((s) => s.room_name).length} scene templates`);
    }
  }

  if (pendingFills.size === 0) return cachedScenes;
  return cachedScenes.map((s) => {
    const fill = pendingFills.get(s.dataRow);
    if (!fill) return s;
    if (Date.now() - fill.at > FILL_OVERLAY_TTL) { pendingFills.delete(s.dataRow); return s; }
    const merged = { ...s };
    for (const [k, v] of Object.entries(fill.fields)) if (!merged[k]) merged[k] = v;
    return merged;
  });
}

// ─── Accessories ────────────────────────────────────────────────────────────

/**
 * Pick 1–2 random accessories from a flat list.
 * Each entry is a complete sentence appended to the scene description.
 * Returns the joined text, or '' if the list is empty.
 */
function pickAccessories(list, max = 2) {
  if (!list || list.length === 0 || max <= 0) return '';
  const count = 1 + Math.floor(Math.random() * Math.min(max, list.length));
  // Lines from kept renders come up more often, rejected ones less (render log)
  const remaining = [...list];
  const picked = [];
  while (picked.length < count && remaining.length > 0) {
    const line = weightedPick(remaining, fillerWeight);
    picked.push(line);
    remaining.splice(remaining.indexOf(line), 1);
  }
  return picked.join(' ');
}

// ─── Scene fit ───────────────────────────────────────────────────────────────

// Furniture that defines a scene. One the room doesn't feature stays in the render and upstages the products.
const ANCHOR_FURNITURE = /\b(sofa|banquette|sectional|settee|loveseat|bed|daybed|chaise|dining table|desk)\b/;

const lastWord = (s) => s.trim().split(/\s+/).pop() || '';
// Same kind of piece: "side table" ~ "console table", "armchair" ~ "accent chair"
const sameKind = (item, type) => lastWord(item).endsWith(lastWord(type));

/**
 * How well a scene's furniture (column C) suits the room's products, as a pick-weight factor.
 * coverage: share of the featured furniture the scene already has a place for (exact type 1,
 * same kind of piece 0.5, e.g. "console table" vs "side table"). Each anchor piece the scene
 * is built around that the room doesn't feature (a banquette for a chair room) cuts it further.
 * @returns {{ coverage: number, factor: number }}
 */
export function sceneFurnitureFit(scene, products) {
  const furniture = products.filter((p) => !p.accessory && p.productType);
  if (furniture.length === 0) return { coverage: 1, factor: 1 };
  const items = String(scene.furniture_types || '').toLowerCase().split(',').map((t) => t.trim()).filter(Boolean)
    .map((t) => t.replace(/\S+$/, (w) => singularize(w)));
  if (items.length === 0) return { coverage: 0.5, factor: 0.65 };
  const types = furniture.map((p) => singularize(p.productType.toLowerCase()));
  const heads = new Set(types.map(lastWord));
  const coverage = types.reduce((sum, t) => sum + (items.some((i) => i.includes(t)) ? 1 : items.some((i) => sameKind(i, t)) ? 0.5 : 0), 0) / types.length;
  const unmatchedAnchors = items.filter((i) => ANCHOR_FURNITURE.test(i) && ![...heads].some((h) => lastWord(i).endsWith(h))).length;
  return { coverage, factor: (0.15 + coverage) * 0.4 ** unmatchedAnchors };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Slugify a product title for use in folder names.
 */
export function slugify(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// Seating is described by its upholstery, not its frame ("birch accent chair" was blue velvet)
const SEATING_TYPE = /chair|sofa|bench|ottoman|stool|settee|loveseat|sectional|headboard|\bbed|chaise|pouf/i;
const UPHOLSTERY = ['faux leather', 'faux shearling', 'faux sheepskin', 'leather', 'velvet', 'boucle', 'bouclé', 'shearling', 'sherpa', 'sheepskin', 'chenille', 'linen', 'tweed', 'corduroy', 'rattan', 'cane', 'wicker'];
const COLORS = ['off-white', 'ivory', 'white', 'cream', 'beige', 'black', 'charcoal', 'gray', 'grey', 'navy', 'blue', 'sage', 'olive', 'emerald', 'green', 'teal', 'blush', 'pink', 'rust', 'terracotta', 'red', 'orange', 'mustard', 'yellow', 'cognac', 'camel', 'taupe', 'tan', 'brown'];
const MATERIAL_STOPWORDS = new Set(['the', 'a', 'an', 'and', 'with', 'of', 'is', 'made', 'seat', 'frame', 'base', 'top', 'solid', 'finish', 'upholstered', 'upholstery', 'fabric', 'mixed', 'materials', 'material']);
const MATERIAL_MODIFIERS = new Set(['faux', 'reclaimed', 'brushed', 'polished', 'antique', 'aged', 'hammered', 'distressed', 'natural', 'light', 'dark', 'hand-forged', 'cast']);
const hasWord = (text, word) => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, 'i').test(text);

function visibleMaterial(product, singular) {
  const title = product.title || '';
  const material = (product.materials || '').toLowerCase();
  if (SEATING_TYPE.test(product.productType || '')) {
    const found = UPHOLSTERY.find((u) => hasWord(title, u)) || UPHOLSTERY.find((u) => hasWord(material, u));
    if (found) return found.replace('bouclé', 'boucle');
    if (/upholster|polyester|fabric|cotton/i.test(`${title} ${material}`)) return 'upholstered';
  }
  // Lead material word; a modifier alone says nothing ("faux shagreen", "reclaimed elm", "brushed brass"),
  // and skip one the type already has ("faux plant")
  const words = material.split(/[\s,/&().]+/).filter((w) => /^[a-z-]+$/.test(w) && !MATERIAL_STOPWORDS.has(w) && !COLORS.includes(w));
  const lead = MATERIAL_MODIFIERS.has(words[0]) && words[1] ? `${words[0]} ${words[1]}` : words[0] || '';
  return lead && !singular.includes(lead) ? lead : '';
}

/**
 * Build a short description of a product (e.g. "iron coffee table")
 * from its type and materials — without using the full product title.
 */
function describeProduct(product) {
  const type = product.productType?.toLowerCase() || 'piece';
  const singular = singularize(type);
  // What you see first: upholstery for seating (the frame wood is hidden), else the lead material word
  const lead = visibleMaterial(product, singular);
  // No color words: titles name colors the photo doesn't show ("Rust ... Ginger" chair is camel), and the reference photo sets the color
  let desc = [lead, singular].filter(Boolean).join(' ');
  // Catch-all types say nothing about the object ("table accessory" was a wall clock): add the title
  if (GENERIC_TYPES.has(singular) && product.title) desc += ` called ${product.title}`;
  if (product.dimensions) {
    desc += ` (${product.dimensions})`;
  }
  return desc;
}

// Product types too broad to tell the image model what the object is
const GENERIC_TYPES = new Set(['table accessory', 'home accessory', 'home decor', 'decorative container', 'box', 'decorative accessory']);

// "table accessories" → "table accessory", "benches" → "bench", "vases" → "vase"
function singularize(type) {
  return type
    .replace(/ies$/i, 'y')
    .replace(/(ch|sh|x|ss)es$/i, '$1')
    .replace(/s$/i, '');
}

// Decor taller than this, or sold as a floor piece, stands on the floor (a floor vase, a faux tree);
// anything smaller is tabletop decor, which reads as a pet bowl or a mistake when it's set on the floor.
// A 26" floor vase set on a side table renders twice the size it is.
const FLOOR_DECOR_IN = 24;
const isFloorDecor = (p) => /\bfloor\b/i.test(p.title || '') || decorHeight(p) > FLOOR_DECOR_IN;
function decorHeight(product) {
  const heights = [...String(product.dimensions || '').matchAll(/(\d+(?:\.\d+)?)\s*(?:"|”|in\.?)?\s*H\b/gi)].map((m) => parseFloat(m[1]));
  return heights.length ? Math.max(...heights) : 0;
}

/**
 * Accessory products as decor: small pieces on top of the featured table or console when there is
 * one (otherwise the model adds a second table to hold them), else on a surface near the furniture;
 * tall ones on the floor.
 */
function styledWith(decorProducts, furnitureProducts = []) {
  const surface = furnitureProducts.find(isSurface);
  // With no table, the model sets decor on the featured seat unless told where else it goes
  const seat = !surface && furnitureProducts.find((p) => SEAT_FURNITURE.test(p.productType || ''));
  const table = decorProducts.filter((p) => !isFloorDecor(p)).map(describeProduct);
  const floor = decorProducts.filter(isFloorDecor).map(describeProduct);
  const parts = [];
  if (table.length) {
    parts.push(surface
      ? `${table.map(withArticle).join(' and ')} as tabletop decor on top of the featured ${typeName(surface)} (never on the floor, a seat, or another table)`
      : seat
        ? `${table.map(withArticle).join(' and ')} as tabletop decor on a small side table set beside the ${typeName(seat)} (never on the ${typeName(seat)} itself, another seat, or the floor)`
        : `${table.map(withArticle).join(' and ')} as tabletop decor on a side table, console, counter, or shelf near them (never on the floor or on a seat, stool, or bench; add a simple low table if the scene has none)`);
  }
  if (floor.length) parts.push(`${floor.map(withArticle).join(' and ')} standing on the floor beside them`);
  return parts.length ? `styled with ${parts.join(', and ')}` : '';
}

// Image models ignore bare inches; proportions against the main piece and the human body hold up better
function parseDims(dimensions) {
  const s = String(dimensions || '');
  const n = (axis) => { const m = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:"|”|in\\.?)?\\s*${axis}\\b`, 'i')); return m ? parseFloat(m[1]) : null; };
  const w = n('W') ?? n('Dia'), h = n('H'); // lamps give a shade diameter instead of a width
  return w || h ? { w, h } : null;
}
const SURFACE_FURNITURE = /table|console|desk|dresser|sideboard|buffet|credenza|cabinet|chest|nightstand|bookcase|shel(f|ves)|etagere/i; // never a bench: decor on a seat breaks the image rules
// "Table Lamps" contains "table" but holds nothing
const isSurface = (p) => SURFACE_FURNITURE.test(p.productType || '') && !/lamp|light/i.test(p.productType || '');
const SEAT_FURNITURE = /bench|chair|sofa|settee|loveseat|ottoman|pouf|stool|banquette|daybed|chaise/i;
function typeName(p) {
  const t = (p.productType || 'piece').toLowerCase().replace(/ies$/i, 'y').replace(/(ch|sh|x|ss)es$/i, '$1').replace(/s$/i, '');
  return GENERIC_TYPES.has(t) && p.title ? p.title : t;
}
function heightWord(h) {
  if (h <= 20) return 'below knee height';
  if (h <= 26) return 'just above knee height';
  if (h <= 32) return 'about dining table height';
  if (h <= 42) return 'about hip height';
  if (h <= 60) return 'about chest height';
  return 'taller than a person\'s shoulders';
}
function shareWord(r) {
  if (r <= 0.3) return 'about a quarter of the';
  if (r <= 0.42) return 'about a third of the';
  if (r <= 0.68) return 'about half the';
  if (r <= 0.88) return 'about three quarters of the';
  if (r <= 1.12) return 'about the same as the';
  return `about ${(Math.round(r * 2) / 2).toString()} times the`;
}

/** "Scale, keep these proportions: ..." for the products with dimensions, or '' */
function scaleNote(products) {
  const items = products.map((p) => ({ p, d: parseDims(p.dimensions), name: typeName(p) })).filter((x) => x.d?.h);
  if (items.length < 2) return '';
  // The biggest featured piece (front area) anchors the comparisons: the sofa, not the floor lamp
  const area = (x) => (x.d.w || x.d.h) * x.d.h;
  const anchor = items.filter((x) => !x.p.accessory).sort((a, b) => area(b) - area(a))[0] || items[0];
  const top = isSurface(anchor.p) && anchor.d.w ? anchor.d.w : null;
  const parts = [`the ${anchor.name} is ${anchor.d.w && !top ? `${anchor.d.w} in wide and ` : ''}${anchor.d.h} in tall, ${heightWord(anchor.d.h)}${top ? `, with a top ${top} in across` : ''}`];
  for (const x of items) {
    if (x === anchor) continue;
    let rel = '';
    if (top && x.d.w && x.d.h <= 30 && !(x.p.accessory && isFloorDecor(x.p))) rel = `, ${shareWord(x.d.w / top)} width of the ${anchor.name} top`;
    else rel = `, ${shareWord(x.d.h / anchor.d.h)} ${anchor.name}'s height`;
    parts.push(`the ${x.name} is ${x.d.w ? `${x.d.w} in wide and ` : ''}${x.d.h} in tall${rel}`);
  }
  return `Scale, keep these proportions exactly: ${parts.join('; ')}`;
}

const withArticle = (desc) => `${/^[aeiou]/i.test(desc) ? 'an' : 'a'} ${desc}`;

function formatItemList(items) {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** Furniture first, then accessory products as the decor styled around it. */
function buildItemList(products) {
  const furniture = products.filter((p) => !p.accessory).map(describeProduct);
  const decor = products.filter((p) => p.accessory);
  const scale = scaleNote(products);
  const list = furniture.length === 0 ? formatItemList(decor.map(describeProduct))
    : decor.length > 0 ? `${formatItemList(furniture)}, ${styledWith(decor, products.filter((p) => !p.accessory))}` : formatItemList(furniture);
  return scale ? `${list}. ${scale}` : list;
}

// Combinations whose names don't contain a scene room type, mapped to the closest one (first match wins)
const COMBINATION_ROOM_ALIASES = [
  ['coffee table', 'living room'],
  ['dining', 'dining room'],
  ['bar', 'dining room'],
  ['bench nook', 'entryway'],
  ['gallery wall', 'gallery room'],
  ['corner', 'corner vignette'],
  ['vignette', 'product vignette'],
  ['styl', 'product vignette'],
  ['display', 'product vignette'],
];

/**
 * The scene room type (column L) a combination belongs to: the longest one its name
 * contains, e.g. "Living Room Alt" → "living room", "Bedroom Art" → "bedroom",
 * else an alias ("Console Vignette" → "product vignette"). '' when nothing fits.
 */
export function sceneRoomTypeFor(combinationName, scenes) {
  const name = (combinationName || '').toLowerCase();
  const types = new Set(scenes.flatMap((s) => (s.rooms || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)));
  let best = '';
  for (const type of types) {
    if (name.includes(type) && type.length > best.length) best = type;
  }
  if (best) return best;
  const alias = COMBINATION_ROOM_ALIASES.find(([word, type]) => name.includes(word) && types.has(type));
  return alias ? alias[1] : '';
}

// ─── Constants ───────────────────────────────────────────────────────────────

const PRODUCT_FIDELITY_INSTRUCTION =
  'Product fidelity (critical): Every featured product must be reproduced exactly as shown in the reference images. ' +
  'Do not alter the color, finish, material, texture, shape, silhouette, scale, or proportions of any product under any circumstances. ' +
  'Color comes from the reference photos: if a color word in the item list or scene disagrees with a photo, match the photo. ' +
  'Warm, golden, or tinted light and the color grade must not shift, saturate, or recolor any product; each one reads as the same color it is in its photo. ' +
  'Do not reinterpret, stylize, or adapt the products to match the scene — the scene must be built around the products as they are. ' +
  'Dimensional accuracy: When dimensions are given (e.g. 10W x 10D x 22H), the rendered product must match those proportions exactly — ' +
  'a narrow, delicate table must stay narrow and delicate, not become wider, chunkier, or more substantial. ' +
  'Preserve the exact thickness of table tops, the slenderness of legs and bases, and the overall visual weight of each piece.';

// The scene rows describe complete rooms with their own furniture. Without this the scene's
// furniture (a built-in banquette, a pedestal table) becomes the subject and the products get
// squeezed into a corner, with every decor item piled onto the one free surface.
const PRODUCT_STAGING_INSTRUCTION =
  'Staging: The featured products are the subject of the photo: give the main featured furniture piece the prime spot in the composition, fully visible and well lit. ' +
  'Featured products replace any furniture of the same kind described in the scene (a featured chair takes the place of the scene\'s chair). ' +
  'Leave out scene furniture that would compete with them for attention; built-ins and architecture stay, kept simple. ' +
  'Never add another piece of the same kind as a featured piece: one coffee table, one console, one accent chair of that type. ' +
  'Decor stays sparse: at most two objects on any one surface, with clear space around them.';

// Added whenever a featured product is a mirror: without it the model renders the glass as a
// window onto the wall behind it, with objects floating inside or straddling the frame.
const MIRROR_REALISM_INSTRUCTION =
  'Mirror realism: The mirror is real silvered glass, not a painted panel or an opening in the wall. ' +
  'Its reflection shows what stands across the room from it, behind the camera, never a continuation of the wall it hangs on. ' +
  'Keep the reflection quiet so it does not compete with the scene: one or two simple shapes in the room\'s own muted palette (a doorway, a plain wall with soft window light, the edge of a chair), slightly soft in focus, with no bright window glare, busy patterns, artwork, text, or people. ' +
  'Shoot slightly off-axis, 15 to 30 degrees, so the reflection shows a different view from the scene in front of it, with perspective that matches the camera position. ' +
  'Anything in front of the mirror, such as objects on a console below it, appears in the reflection reversed and at a consistent scale. ' +
  'Nothing sits inside the glass or straddles the frame edge; every object rests on a real surface in front of the mirror. ' +
  'The glass has a faint sheen, and the reflection is slightly dimmer and cooler than the room. ' +
  'The camera, photographer, and studio lights are not visible in the reflection.';

/**
 * The scene fields exposed for editing, in prompt order.
 * Exported so the sync endpoint knows which keys map to which sheet columns.
 */
export const SCENE_FIELDS = [
  { key: 'room_type',                   label: 'Room Type',        multiline: false },
  { key: 'room_details',                label: 'Room Details',     multiline: true  },
  { key: 'furniture_types',             label: 'Furniture Types',  multiline: false },
  { key: 'style_tags',                  label: 'Style Tags',       multiline: false },
  { key: 'materials',                   label: 'Materials',        multiline: false },
  { key: 'lighting',                    label: 'Lighting',         multiline: false },
  { key: 'camera',                      label: 'Camera',           multiline: false },
  { key: 'color_grade',                 label: 'Color Grade',      multiline: false },
  { key: 'hero_object_placement_logic', label: 'Layout',           multiline: true  },
  { key: 'negative_styling_rules',      label: 'Avoid',            multiline: true  },
  { key: 'realism_constraints',         label: 'Realism',          multiline: true  },
];

// ─── Prompt assembly ─────────────────────────────────────────────────────────

/**
 * Assemble a prompt string from a scene object and an itemList string.
 *
 * This is the single source of truth for prompt structure.
 * It is mirrored client-side in page.jsx so edits to individual scene
 * fields can re-assemble the prompt live without a round-trip.
 *
 * Keep the two in sync if you change the structure here.
 */
export function assemblePrompt(scene, itemList) {
  const parts = [];
  if (scene.room_type && scene.room_details) {
    let sceneDesc = `${scene.room_type} scene: ${scene.room_details}`;
    if (scene.accessories) {
      sceneDesc += ` ${scene.accessories}`;
    }
    parts.push(sceneDesc);
  }
  if (scene.design_style) {
    parts.push(
      `Design style: ${scene.design_style}. Render the architecture, finishes, decor, and accessories in ${scene.design_style} style; ` +
      `where the scene description points to a different style, adapt it to ${scene.design_style} while keeping the room type and layout.`
    );
  }
  if (scene.twist) {
    parts.push(
      `Signature detail: ${String(scene.twist).trim().replace(/\.?$/, '.')} ` +
      'This is the one unexpected element that makes the room memorable: make it clearly visible, but secondary to the featured products, never on a seat, and never on, covering, or restyling a featured product. ' +
      'If it needs a surface, use the architecture, the floor, or a piece clearly different from every featured product; never a second copy of a featured product.'
    );
  }
  parts.push(`Featured products: ${withArticle(itemList)}.`);
  parts.push(PRODUCT_FIDELITY_INSTRUCTION);
  parts.push(PRODUCT_STAGING_INSTRUCTION);
  if (/\bmirror/i.test(itemList))  parts.push([MIRROR_REALISM_INSTRUCTION, mirrorRoomNote(scene.room_type)].filter(Boolean).join(' '));
  if (scene.materials)                   parts.push(`Materials: ${scene.materials}.`);
  if (scene.tile_color)                  parts.push(`Tile color: ${scene.tile_color}.`);
  if (scene.lighting)                    parts.push(`Lighting: ${scene.lighting}.`);
  if (scene.camera)                      parts.push(`Camera: ${scene.camera}.`);
  if (scene.color_grade)                 parts.push(`Color grade: ${scene.color_grade}.`);
  // The placement column holds one line per kind of piece (lib/sceneLayout.js); only the featured kinds and decor go in
  const layout = layoutParagraph(scene.hero_object_placement_logic, itemList);
  if (layout)                            parts.push(layout);
  if (scene.negative_styling_rules)      parts.push(`Avoid: ${scene.negative_styling_rules}.`);
  if (scene.realism_constraints)         parts.push(`Realism: ${scene.realism_constraints}.`);
  return parts.join('\n\n');
}

/**
 * Bust the scenes cache — call after writing changes back to the sheet
 * so the next generation picks up the updated row.
 */
export function clearScenesCache() {
  cachedScenes = null;
  cacheTimestamp = 0;
}

// ─── Main export ─────────────────────────────────────────────────────────────

/**
 * Build a scene prompt for a room.
 *
 * Returns { prompt, scene, itemList } where:
 *   prompt   — the assembled prompt string (for Higgsfield)
 *   scene    — the raw scene fields used (rowIndex + all CSV columns),
 *              so the UI can display and edit them individually
 *   itemList — the product description string (e.g. "iron coffee table and ceramic vase"),
 *              needed for client-side prompt re-assembly after field edits
 *
 * @param {Object}   room            - { style, blend?, combinationName, products }
 * @param {Object}   overrides       - optional { lighting, camera, colorGrade }
 * @param {string[]} accessoriesList - flat list of accessory sentences from config
 * @param {Set<string>} twistAvoid   - signature details already given to other rooms in this run
 * @param {Set<string>} setAvoid     - surreal sets already given to other rooms in this run
 */
export async function buildPrompt(room, overrides = {}, accessoriesList = [], twistAvoid = new Set(), setAvoid = new Set()) {
  const { products } = room;

  const itemList = buildItemList(products);

  let scenes;
  try {
    scenes = await fetchScenes();
  } catch (err) {
    console.warn('[promptBuilder] CSV fetch failed, using fallback:', err.message);
    const fallback =
      `A room scene featuring a ${itemList}, styled for professional interior photography. ` +
      `The scene should feel intentional and balanced with natural lighting and warm tones.\n\n` +
      PRODUCT_FIDELITY_INSTRUCTION;
    return { prompt: fallback, scene: null, itemList };
  }

  let rowIndex = overrides.roomName
    ? scenes.findIndex((s) => s.room_name === overrides.roomName)
    : -1;

  // Fantasy mode: prefer rows where column K (styles) contains "fantasy"
  if (rowIndex === -1 && overrides.mode === 'fantasy') {
    const fantasyRows = scenes
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => (s.styles || '').toLowerCase().includes('fantasy'));
    if (fantasyRows.length > 0) {
      const pick = fantasyRows[Math.floor(Math.random() * fantasyRows.length)];
      rowIndex = pick.i;
    }
  }

  // Pick a scene for the room type (column L) and design style (column K), loosening in that order:
  // room type + style, room type only, style only, any scene.
  // With no Room Type filter, the room type comes from the combination so the scene fits the products.
  if (rowIndex === -1) {
    const listHas = (value, wanted) => (value || '').split(',').some((v) => v.trim().toLowerCase() === wanted);
    const filterRoom = (overrides.roomType || '').toLowerCase();
    const wantedRoom = filterRoom && scenes.some((s) => listHas(s.rooms, filterRoom))
      ? filterRoom
      : sceneRoomTypeFor(room.combinationName, scenes) || filterRoom;
    const wantedStyle = (room.style || '').toLowerCase();
    // Coastal mode: a scene tagged with either style fits, and one tagged with both is favored
    const blendStyle = room.blend && room.blend !== room.style ? room.blend.toLowerCase() : '';
    const fitsRoom = (s) => !wantedRoom || listHas(s.rooms, wantedRoom);
    const fitsStyle = (s) => (!!wantedStyle && listHas(s.styles, wantedStyle)) || (!!blendStyle && listHas(s.styles, blendStyle));
    const blendLift = (s) => (blendStyle && listHas(s.styles, wantedStyle) && listHas(s.styles, blendStyle) ? 3 : 1);
    const indexed = scenes.map((s, i) => ({ s, i }));
    const tiers = [
      indexed.filter(({ s }) => fitsRoom(s) && fitsStyle(s)),
      wantedRoom ? indexed.filter(({ s }) => fitsRoom(s)) : [],
      indexed.filter(({ s }) => fitsStyle(s)),
    ];
    // Prefer the first room-type tier with a scene that has a place for the products' furniture
    // (column C); a style-only scene may be another room type, so only fall back to it
    const fits = (t) => t.some(({ s }) => sceneFurnitureFit(s, products).coverage > 0);
    const pool = tiers.slice(0, 2).find((t) => t.length > 0 && fits(t)) || tiers.find((t) => t.length > 0);
    // Weighted by furniture fit and by keep/reject ratings (render log)
    if (pool) rowIndex = weightedPick(pool, ({ s }) => sceneWeight(s.dataRow) * sceneFurnitureFit(s, products).factor * blendLift(s)).i;
  }

  if (rowIndex === -1) rowIndex = Math.floor(Math.random() * scenes.length);
  const raw = scenes[rowIndex];

  // Written filler decor: one line when the room already has 2+ accessory products, else up to two
  const accessories = pickAccessories(accessoriesList, products.filter((p) => p.accessory).length >= 2 ? 1 : 2);

  // Merge filter overrides on top of the raw scene values
  const scene = {
    rowIndex: raw.dataRow ?? rowIndex,
    room_type:                   raw.rooms,
    room_details:                raw.room_details,
    furniture_types:             raw.furniture_types,
    style_tags:                  raw.styles,
    materials:                   raw.materials,
    lighting:                    overrides.lighting   || raw.lighting,
    camera:                      overrides.camera     || raw.camera,
    color_grade:                 overrides.colorGrade || raw.color_grade,
    hero_object_placement_logic: raw.hero_object_placement_logic,
    negative_styling_rules:      raw.negative_styling_rules,
    realism_constraints:         raw.realism_constraints,
    accessories,
    // One unexpected element per room from prompts/twists.md (config.signatureDetails: false turns it off)
    twist:                       getConfig().signatureDetails === false ? '' : pickTwist(room.style, twistAvoid),
    design_style:                roomStyleName(room), // "Coastal Traditional" in Coastal mode
  };
  if (scene.twist) twistAvoid.add(scene.twist);

  // The scene isn't tagged with the room's style: swap its style-specific fields for the
  // style's own look, so e.g. Farmhouse and Organic Modern rooms on the same scene differ.
  // A Coastal-mode room uses the blended look unless the scene is tagged with both styles.
  const sceneStyles = (raw.styles || '').split(',').map((v) => v.trim().toLowerCase());
  const blended = !!room.blend && room.blend !== room.style;
  const styleName = roomStyleName(room);
  const profile = blended ? blendedProfile(room.style) : styleProfile(room.style);
  const sceneHasStyle = [room.style, blended && room.blend].filter(Boolean).every((st) => sceneStyles.includes(st.trim().toLowerCase()));
  if (profile && !sceneHasStyle) {
    scene.room_details = `layout reference (keep the layout and furniture placement, not the finishes or ceiling details): ${String(raw.room_details || '').trim().replace(/\.$/, '')}. Build the architecture as ${styleName}: ${String(profile.architecture).trim().replace(/\.?$/, '.')}`;
    scene.materials = profile.materials;
    scene.lighting = overrides.lighting || profile.lighting;
    scene.color_grade = overrides.colorGrade || profile.color_grade;
    scene.negative_styling_rules = profile.avoid;
    scene.realism_constraints = 'natural material imperfections visible, accurate shadows and reflections, believable scale between furniture and room';
    // These fields no longer match the sheet row; /api/sync-scene refuses to write them back
    scene.adapted_style = styleName;
  }

  // Surreal mode replaces the room with a fantasy set; it has its own light and camera, so it wins over Scroll stopper
  if (isSurreal(overrides)) applySurreal(scene, overrides, room, setAvoid, twistAvoid);
  // Scroll stopper mode: dramatic light, a richer grade, a feed-first camera, a bolder detail
  else if (isScrollStop(overrides)) applyScrollStop(scene, overrides, room.style, twistAvoid);

  // Tiled scenes rotate through deep tile colors instead of the sheet's one (every powder room came out terracotta)
  if (!scene.surreal && TILE.test(`${scene.room_details} ${scene.materials}`)) scene.tile_color = pickTileColor();

  return { prompt: assemblePrompt(scene, itemList), scene, itemList };
}

const TILE = /\btil(e|es|ed|ing)\b|\bzellige\b|\bmosaic\b/i;
const TILE_COLORS = [
  'deep forest green', 'midnight navy', 'oxblood burgundy', 'charcoal gray', 'dark chocolate brown', 'inky teal', 'matte black',
];

function pickTileColor() {
  const color = TILE_COLORS[Math.floor(Math.random() * TILE_COLORS.length)];
  return `${color} glazed tile with natural variation; a two-tone pattern such as a checkerboard pairs it with warm cream, replacing any other tile color named above`;
}
