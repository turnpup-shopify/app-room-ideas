'use client';

import { Fragment, useState, useEffect, useRef, useCallback } from 'react';
import Image from 'next/image';
import { parseHashtags, dedupeHashtags } from '../lib/hashtags.js';
import { STYLE_NAMES, roomStyleName } from '../lib/styleProfiles.js';
import { layoutParagraph, mirrorRoomNote, roomCue } from '../lib/sceneLayout.js';

// ─── Style badge colors ───────────────────────────────────────────────────────
const STYLE_COLORS = {
  Coastal:          'bg-sky-100 text-sky-800',
  Glam:             'bg-purple-100 text-purple-800',
  'Organic Modern': 'bg-amber-100 text-amber-800',
  'Art Deco':       'bg-yellow-100 text-yellow-800',
  Farmhouse:        'bg-green-100 text-green-800',
  'French Country': 'bg-pink-100 text-pink-800',
  Industrial:       'bg-zinc-200 text-zinc-800',
  Modern:           'bg-blue-100 text-blue-800',
  Rustic:           'bg-orange-100 text-orange-800',
  Traditional:      'bg-red-100 text-red-800',
  Transitional:     'bg-teal-100 text-teal-800',
};

function badgeClass(style) {
  return STYLE_COLORS[style] ?? 'bg-stone-200 text-stone-700';
}

// ─── Scene field definitions ─────────────────────────────────────────────────
// Keep in sync with SCENE_FIELDS in lib/promptBuilder.js
const SCENE_FIELDS = [
  { key: 'room_type',                   label: 'Room Type',        multiline: false },
  { key: 'room_details',                label: 'Room Details',     multiline: true  },
  { key: 'furniture_types',             label: 'Furniture Types',  multiline: false, sheetOnly: true },
  { key: 'style_tags',                  label: 'Style Tags',       multiline: false, sheetOnly: true },
  { key: 'materials',                   label: 'Materials',        multiline: false },
  { key: 'lighting',                    label: 'Lighting',         multiline: false },
  { key: 'camera',                      label: 'Camera',           multiline: false },
  { key: 'color_grade',                 label: 'Color Grade',      multiline: false },
  { key: 'hero_object_placement_logic', label: 'Layout',           multiline: true  },
  { key: 'negative_styling_rules',      label: 'Avoid',            multiline: true  },
  { key: 'realism_constraints',         label: 'Realism',          multiline: true  },
];

// ─── Client-side prompt assembly ─────────────────────────────────────────────
// Mirrors assemblePrompt() in lib/promptBuilder.js.
// When a scene field is edited, this rebuilds the prompt textarea live.
// Keep in sync with the server-side version if you change the structure.
const PRODUCT_FIDELITY_INSTRUCTION =
  'Product fidelity (critical): Every featured product must be reproduced exactly as shown in the reference images. ' +
  'Do not alter the color, finish, material, texture, shape, silhouette, scale, or proportions of any product under any circumstances. ' +
  'Color comes from the reference photos: if a color word in the item list or scene disagrees with a photo, match the photo. ' +
  'Warm, golden, or tinted light and the color grade must not shift, saturate, or recolor any product; each one reads as the same color it is in its photo. ' +
  'Do not reinterpret, stylize, or adapt the products to match the scene — the scene must be built around the products as they are. ' +
  'Dimensional accuracy: When dimensions are given (e.g. 10W x 10D x 22H), the rendered product must match those proportions exactly — ' +
  'a narrow, delicate table must stay narrow and delicate, not become wider, chunkier, or more substantial. ' +
  'Preserve the exact thickness of table tops, the slenderness of legs and bases, and the overall visual weight of each piece.';

// Mirrors PRODUCT_STAGING_INSTRUCTION in lib/promptBuilder.js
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

function assemblePromptFromScene(scene, itemList) {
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

// Mirrors visibleMaterial in lib/promptBuilder.js.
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

// ─── Client-side product description helpers ──────────────────────────────────
// Mirrors GENERIC_TYPES in lib/promptBuilder.js
// Product types too broad to tell the image model what the object is
const GENERIC_TYPES = new Set(['table accessory', 'home accessory', 'home decor', 'decorative container', 'box', 'decorative accessory']);
// Mirrors describeProduct / formatItemList in lib/promptBuilder.js.
// Used to rebuild the item list when the user toggles products on/off.
function describeProduct(product) {
  const type = product.productType?.toLowerCase() || 'piece';
  const singular = type
    .replace(/ies$/i, 'y')
    .replace(/(ch|sh|x|ss)es$/i, '$1')
    .replace(/s$/i, '');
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

// Mirrors styledWith() in lib/promptBuilder.js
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

// Mirrors scaleNote() in lib/promptBuilder.js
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

function buildItemList(products, selectedIds) {
  const selected = products.filter((p) => selectedIds.has(p.id));
  if (selected.length === 0) return '';
  const furniture = selected.filter((p) => !p.accessory).map(describeProduct);
  const decor = selected.filter((p) => p.accessory);
  const scale = scaleNote(selected);
  const list = furniture.length === 0 ? formatItemList(decor.map(describeProduct))
    : decor.length > 0 ? `${formatItemList(furniture)}, ${styledWith(decor, selected.filter((p) => !p.accessory))}` : formatItemList(furniture);
  return scale ? `${list}. ${scale}` : list;
}

// ─── Scene shuffling ───────────────────────────────────────────────────────────
// Fields that carry a style's look. Shuffles draw them only from scenes tagged with the
// room's design style, so shuffling doesn't undo the style adaptation in buildPrompt.
const STYLE_SCENE_KEYS = new Set(['room_details', 'materials', 'lighting', 'color_grade', 'negative_styling_rules', 'realism_constraints']);

/** Values a shuffle of `key` can pick for `current` scene (from /api/scenes rows). */
function shuffleCandidates(key, scenes, current) {
  const listHas = (list, value) => (list || '').split(',').some((v) => v.trim().toLowerCase() === String(value).trim().toLowerCase());
  let pool = scenes;
  if (STYLE_SCENE_KEYS.has(key) && current.design_style) {
    pool = scenes.filter((s) => listHas(s.style_tags, current.design_style));
  }
  if (key === 'room_details') {
    // Keep the room type: room details from a kitchen scene don't fit a bedroom's products
    const rooms = (current.room_type || '').split(',').map((t) => t.trim()).filter(Boolean);
    const sameRoom = pool.filter((s) => rooms.some((r) => listHas(s.room_type, r)));
    if (sameRoom.length > 0) pool = sameRoom;
  }
  return pool.map((s) => s[key]).filter((v) => v && v !== current[key]);
}

// ─── Higgsfield generation queue ───────────────────────────────────────────────
// Mirrors the server's 2-concurrent limit so extra clicks wait in line (and can be
// cancelled) instead of all hitting /api/generate at once.
const MAX_ACTIVE_GENERATIONS = 2;
let activeGenerations = 0;
const generationQueue = [];

function pumpGenerationQueue() {
  while (activeGenerations < MAX_ACTIVE_GENERATIONS && generationQueue.length) {
    const job = generationQueue.shift();
    activeGenerations++;
    job.onStart?.();
    job.task()
      .then(job.resolve, job.reject)
      .finally(() => { activeGenerations--; pumpGenerationQueue(); });
  }
}

/** Queue an async generation task. Returns { promise, cancel }; cancel only works while still queued. */
function queueGeneration(task, onStart) {
  let job;
  const promise = new Promise((resolve, reject) => { job = { task, onStart, resolve, reject }; });
  generationQueue.push(job);
  pumpGenerationQueue();
  const cancel = () => {
    const idx = generationQueue.indexOf(job);
    if (idx === -1) return;
    generationQueue.splice(idx, 1);
    job.reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
  };
  return { promise, cancel };
}

const IMAGE_FORMATS = [
  { aspect: '1:1', label: 'Square', hint: 'Product gallery, Instagram' },
  { aspect: '2:3', label: 'Pinterest', hint: 'Standard pin' },
  { aspect: '4:5', label: 'Portrait', hint: 'Instagram feed, store' },
  { aspect: '9:16', label: 'Story', hint: 'Stories, Reels, TikTok' },
];

const PIN_TITLE_MAX = 100;

// Shot pack: one room rendered three ways as new cards. Each shot replaces the prompt's Camera line.
const SHOT_PACK = [
  {
    key: 'wide',
    label: 'Wide',
    camera: 'wide establishing shot at eye level, about 5 feet high, 24 to 28mm lens, the whole room in frame with the featured products clearly readable in the middle ground, vertical lines kept straight',
  },
  {
    key: 'corner',
    label: 'Corner',
    camera: 'three-quarter view from a corner of the room, about 45 degrees to the main wall, 35mm lens at chest height, layered foreground and background, featured products in sharp focus',
  },
  {
    key: 'detail',
    label: 'Detail',
    camera: 'close styled detail shot, 50 to 85mm lens, tight on the main featured piece and the decor on and around it, shallow depth of field with the room softly blurred behind, materials and edges crisp',
  },
];

// Quick reasons on the card's reject panel; they go to the render log and to the rule proposal
const REJECT_REASONS = [
  'Decor on a seat',
  'Product changed from its photos',
  'Warped or duplicated objects',
  'Objects floating or clipping',
  'Wrong scale',
  'Text or logos in the image',
  'Doesn’t look like the style',
  'Lighting or color off',
  'Signature detail doesn’t work',
];

// Automatic render check (/api/renders/check): redo a render once when it fails. Remembered per browser.
function autoRedoSetting() {
  try { return localStorage.getItem('autoRedoFailedCheck') !== '0'; } catch { return true; }
}

function withCamera(prompt, camera) {
  return /^Camera: .*$/m.test(prompt)
    ? prompt.replace(/^Camera: .*$/m, `Camera: ${camera}.`)
    : `${prompt}\n\nCamera: ${camera}.`;
}

// Appended to the prompt for a Pinterest 2:3 render when exactly one product is featured
function singleProductPinFraming(productName, isMirror = false, roomType = '') {
  const cue = roomCue(roomType);
  return 'FINAL FRAMING (overrides any earlier camera or room description):\n' +
    `Crop the scene to the ${productName} only.\n` +
    'Product fills 50 to 70 percent of frame height, fully visible.\n' +
    'Keep only the wall and floor directly behind it\n' +
    'and at most one supporting object.\n' +
    'Treat every other furniture piece above as off camera.\n' +
    (cue ? `It must still read as a ${cue.room} at a glance: keep ${cue.inFrame} in frame.\n` : '') +
    (isMirror ? `Off-camera pieces still show in the mirror's reflection: it reflects the room behind the camera, not this wall${cue ? `, so it shows ${cue.reflection}` : ''}.\n` : '') +
    '2:3 vertical. No wide shot.';
}

// Overlay looks, rotated so a batch doesn't repeat one template (pin guide section 6)
const OVERLAY_STYLES = [
  'Typography: a high-contrast editorial serif (Didot or Canela style), light weight, centered, two or three lines, over the calmest area in the top third (plain wall, sky, ceiling, or soft shadow).',
  'Typography: a light, wide-tracked geometric sans, left aligned in the upper left corner, two lines, generous letter spacing, like a design magazine section opener.',
  'Typography: a large italic serif in a refined display cut, right aligned in the upper right area, set over a plain wall, three short lines with tight leading.',
  'Typography: a medium-weight modern grotesk stacked in three or four short lines down the upper left side, tight leading, set into the wall or window area like gallery signage.',
];

/** Index of an overlay style that differs from the last one used (remembered in localStorage). */
function nextOverlayStyle() {
  let last = -1;
  try { last = Number(localStorage.getItem('pinOverlayStyle') ?? -1); } catch {}
  const options = OVERLAY_STYLES.map((_, i) => i).filter((i) => i !== last);
  const pick = options[Math.floor(Math.random() * options.length)];
  try { localStorage.setItem('pinOverlayStyle', String(pick)); } catch {}
  return pick;
}

// Appended to the prompt when the card's "Text overlay" box is checked
function textOverlayInstructions(headline, styleIndex = 0) {
  return 'TEXT OVERLAY (render this text on the image, styled like a luxury interiors magazine cover):\n' +
    `Headline, spelled exactly, nothing added or removed: "${headline}"\n` +
    'The photo stays full-bleed, edge to edge. Set the text directly on the photo, inside the scene. Compose the shot with negative space where the text sits so it has room.\n' +
    `${OVERLAY_STYLES[styleIndex] ?? OVERLAY_STYLES[0]}\n` +
    'Medium or light weight, not heavy or bold. Sentence case, as written above.\n' +
    'Color: soft white or warm ivory over a darker area, or deep charcoal over a light area, picked from the scene\'s palette. ' +
    'At most a faint, natural shadow or subtle gradient in the photo itself for legibility.\n' +
    'Large enough to read on a phone at a glance, but elegant, not shouting.\n' +
    'NEVER: white or colored bars, banners, header strips, boxes, frames, borders, letterboxing, or blank margins around the photo. ' +
    'No heavy black Arial/Helvetica-style type, no outlines, no drop-shadow glow.\n' +
    'Keep every letter out of the bottom 20 percent of the frame, where Pinterest\'s buttons sit.\n' +
    'Do not cover the featured products. No other words, logos, or watermarks anywhere in the image.';
}

// ─── Browser downloads ──────────────────────────────────────────────────────────
/** Save a blob through the browser's normal download (lands in ~/Downloads). */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking right after click can cancel the download in Safari
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Download a rendered image with its metadata stripped (through /api/clean-image). */
async function downloadImage(imageUrl, filename) {
  const res = await fetch(`/api/clean-image?url=${encodeURIComponent(imageUrl)}`);
  if (!res.ok) throw new Error((await res.text()) || `Download failed (${res.status})`);
  downloadBlob(await res.blob(), filename);
}

/** File name (no extension) for a room's image, e.g. "coastal-bedroom-2x3". */
function roomImageName(style, combinationName, aspect) {
  return `${style}-${combinationName}-${aspect.replace(':', 'x')}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const PIN_DESCRIPTION_MAX = 500;
const PIN_ALT_MAX = 500;

// ─── Pinterest mode icon ──────────────────────────────────────────────────────
function PinterestIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 0C5.373 0 0 5.373 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0z"/>
    </svg>
  );
}

// ─── RoomCard ─────────────────────────────────────────────────────────────────
function RoomCard({ room, mode, combinationNames = [], accessoriesList = [], generatedWith = {}, pinterestConnected = false, pinterestBoard = null, pinterestBoards = [], onPinterestBoardsChange, onPinterestAuthError, onPinSavedForLater, pinLog = () => {}, bulkRequest = null, onImage, onBulkSettled, onShotPack }) {
  const styleName = roomStyleName(room); // "Coastal Traditional" in Coastal mode; room.style stays the product style
  const [prompt, setPrompt] = useState(room.prompt);
  const [autoPrompt, setAutoPrompt] = useState(room.prompt); // last prompt built from scene + products
  const [replacedEdit, setReplacedEdit] = useState(null); // hand-edited prompt a rebuild replaced (for Undo)
  const [scene, setScene] = useState(room.scene);
  const [sceneOpen, setSceneOpen] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);
  const [allScenes, setAllScenes] = useState(null);
  const [products, setProducts] = useState(room.products);
  const [combinationName, setCombinationName] = useState(room.combinationName);
  const [reshuffling, setReshuffling] = useState(false);
  const [comboPickerOpen, setComboPickerOpen] = useState(false);
  const [accessoryPickerOpen, setAccessoryPickerOpen] = useState(false);
  const [accessorySelection, setAccessorySelection] = useState(new Set());
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState(null); // 'ok' | { error: string }
  // Per-slot alternative index: -1 = original product, 0+ = index into alternatives array
  const [activeAlts, setActiveAlts] = useState(() => new Map());
  const [selectedIds, setSelectedIds] = useState(() => new Set(room.products.map((p) => p.id)));
  // Filters this card was generated with, so later filter-bar changes don't leak into it
  // Featured products this card actually has: with more featured than the product count they take
  // turns across rooms (lib/rules.js), and reshuffle, pin framing, and ad hero follow the card's own
  const featuredProductHandles = (generatedWith.featuredHandles ?? []).filter((h) => products.some((p) => p.handle === h));

  // Derive the currently-displayed product per slot
  const activeProducts = products.map((original, i) => {
    const altIdx = activeAlts.get(i) ?? -1;
    if (altIdx < 0 || !original.alternatives?.length) return original;
    return original.alternatives[altIdx] || original;
  });

  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatedImage, setGeneratedImage] = useState(null);
  const [genError, setGenError] = useState(null);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState(false);
  const [publishedHandle, setPublishedHandle] = useState(null); // room handle from Shopify publish
  const [publishedDescription, setPublishedDescription] = useState(null); // room description from Shopify publish, reused for pin copy
  const [publishError, setPublishError] = useState(null);
  const [linkWarning, setLinkWarning] = useState(null); // non-null = back-link errors
  // Image format: aspect of the current image, the one being created, and the picker menu
  const [imageAspect, setImageAspect] = useState('2:3');
  const [pendingAspect, setPendingAspect] = useState('2:3');
  const [aspectMenuOpen, setAspectMenuOpen] = useState(false);
  const [overlayOn, setOverlayOn] = useState(false);
  const [shotPackOn, setShotPackOn] = useState(false);
  // Render log entry for the current image and its keep/reject rating
  const [renderId, setRenderId] = useState(null);
  // The last real render and the crops made from it ({ [aspect]: { url, id } }): every crop is cut from
  // the original, never from another crop, and switching back to a format reuses its crop
  const [cropBase, setCropBase] = useState(null); // { url, aspect, id }
  const [cropsMade, setCropsMade] = useState({});
  const [rating, setRating] = useState(null);
  // Reject panel: { reasons: Set, note, proposing, proposal: { rule, when, duplicateOf, note }, saving, saved, error }
  const [rejectPanel, setRejectPanel] = useState(null);
  // Automatic check of the current image: { checking } | { pass, issues, summary, redone, redoing, open } | { error }
  const [check, setCheck] = useState(null);
  const [autoRedo, setAutoRedo] = useState(true);
  const checkSeqRef = useRef(0);
  // Signature detail: was the current one written by ✨ Invent (kept renders add it to the library)
  const [twistInvented, setTwistInvented] = useState(false);
  const [twistBusy, setTwistBusy] = useState(null); // 'pick' | 'invent' | 'save' while a request runs
  const [twistCategory, setTwistCategory] = useState(null); // category Claude gave an invented detail
  const [twistSaved, setTwistSaved] = useState(null); // { text, added } after Save to library
  useEffect(() => { setAutoRedo(autoRedoSetting()); }, []);
  const [overlayText, setOverlayText] = useState('');
  const [overlayDrafting, setOverlayDrafting] = useState(false);
  // Add a square image to one product's gallery: { [productId]: { adding, adminUrl, error } }
  const [galleryProductId, setGalleryProductId] = useState('');
  const [galleryStatus, setGalleryStatus] = useState({});
  const [savingPin, setSavingPin] = useState(false);
  const [pinSaved, setPinSaved] = useState(false);
  const [fbAd, setFbAd] = useState(null); // Facebook ad draft while its review modal is open
  const [fbAdCreated, setFbAdCreated] = useState(null); // { adsManagerUrl } once a paused ad exists for this image
  const [storyDraft, setStoryDraft] = useState(null); // Instagram Story review modal state while it's open
  const [storyPosted, setStoryPosted] = useState(null); // { permalink } once this image is on Instagram
  const [cropping, setCropping] = useState(null); // aspect being cropped to
  const [cropError, setCropError] = useState(null);
  const [pinError, setPinError] = useState(null);
  // Pinterest publish state
  const [pinPosting, setPinPosting] = useState(false);
  const [pinPosted, setPinPosted] = useState(null); // null or { pinUrl }
  const [pinPostError, setPinPostError] = useState(null);
  const [pinTokenPrompt, setPinTokenPrompt] = useState(false);
  const [pinTokenInput, setPinTokenInput] = useState('');
  const [pinTokenSaving, setPinTokenSaving] = useState(false);
  // Generation queue state
  const [genQueued, setGenQueued] = useState(false);
  const genCancelRef = useRef(null);
  // Pin review modal: null when closed
  const [pinDraft, setPinDraft] = useState(null); // { imageUrl, title, body, hashtags, altText, link, boardId, library, loading, error }
  const pinDraftStashRef = useRef(null); // last cancelled draft, restored if the same image is reopened
  const pinCopyPrefetchRef = useRef(null); // { imageUrl, promise } copy drafting since a 2:3 render finished
  const [pinSavingForLater, setPinSavingForLater] = useState(false);
  const [pinSavedForLater, setPinSavedForLater] = useState(false);

  const isPinterest = mode === 'pinterest';

  const promptEdited = prompt !== room.prompt;

  // Rebuild the prompt from scene + products. Hand edits are replaced (so the image always
  // matches the card) but kept for Undo.
  function applyPrompt(next) {
    if (prompt !== autoPrompt) setReplacedEdit(prompt);
    setAutoPrompt(next);
    setPrompt(next);
  }

  function rebuildPrompt(nextScene) {
    const itemList = buildItemList(activeProducts, selectedIds) || room.itemList;
    if (itemList) applyPrompt(assemblePromptFromScene(nextScene, itemList));
  }

  // Toggle a product in/out of the scene; rebuild itemList and prompt.
  function toggleProduct(id) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      if (next.size <= 1) return; // always keep at least one
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
    const newItemList = buildItemList(activeProducts, next);
    if (newItemList) applyPrompt(assemblePromptFromScene(scene, newItemList));
  }

  // Cycle to a different alternative for a slot
  function cycleSlot(slotIndex, direction) {
    const original = products[slotIndex];
    const alts = original.alternatives || [];
    const totalOptions = 1 + alts.length; // original + alternatives
    if (totalOptions <= 1) return;

    const currentAlt = activeAlts.get(slotIndex) ?? -1;
    // Map -1 (original) to index 0, alt[0] to 1, etc.
    const currentPos = currentAlt + 1;
    const nextPos = (currentPos + direction + totalOptions) % totalOptions;
    const nextAlt = nextPos - 1; // back to -1 for original

    const oldProduct = activeProducts[slotIndex];
    const newProduct = nextAlt < 0 ? original : alts[nextAlt];

    // Update activeAlts
    const nextAlts = new Map(activeAlts);
    nextAlts.set(slotIndex, nextAlt);
    setActiveAlts(nextAlts);

    // Update selectedIds: swap old → new, preserving selected state of this slot
    const wasSelected = selectedIds.has(oldProduct.id);
    if (wasSelected) {
      const next = new Set(selectedIds);
      next.delete(oldProduct.id);
      next.add(newProduct.id);
      setSelectedIds(next);

      // Rebuild active products with the swap applied for prompt rebuild
      const updatedProducts = activeProducts.map((p, i) =>
        i === slotIndex ? newProduct : p
      );
      const newItemList = buildItemList(updatedProducts, next);
      if (newItemList) applyPrompt(assemblePromptFromScene(scene, newItemList));
    }
  }

  // Update a single scene field, then re-assemble the prompt live.
  function updateSceneField(key, value) {
    const newScene = { ...scene, [key]: value };
    setScene(newScene);
    rebuildPrompt(newScene);
  }

  // Fetch all scene templates (lazy — first time scene breakdown opens or randomize is clicked)
  async function ensureAllScenes() {
    if (allScenes) return allScenes;
    try {
      const res = await fetch('/api/scenes');
      const data = await res.json();
      setAllScenes(data);
      return data;
    } catch {
      return null;
    }
  }

  // Randomize a single scene field from a random scene template
  async function randomizeField(key) {
    const scenes = await ensureAllScenes();
    if (!scenes || scenes.length === 0) return;
    // Collect non-empty values for this field (excluding current value)
    const candidates = shuffleCandidates(key, scenes, scene);
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    updateSceneField(key, pick);
  }

  async function reshuffle(targetRoomType) {
    setReshuffling(true);
    try {
      const body = {
        style: room.style,
        productCount: products.filter((p) => !p.accessory).length,
      };
      if (targetRoomType) body.roomType = targetRoomType;
      body.promptOverrides = { lighting: generatedWith.lighting, camera: generatedWith.camera, mode: generatedWith.mode };
      if (generatedWith.looseStyle) body.looseStyle = true;
      if (generatedWith.coastal) body.coastal = true;
      if (generatedWith.scrollStop) body.scrollStop = true;
      if (generatedWith.surreal) body.surreal = true;
      if (generatedWith.surrealSet) body.surrealSet = generatedWith.surrealSet;
      const activeHandles = featuredProductHandles.filter(h => h.trim());
      if (activeHandles.length > 0) body.featuredProductHandles = activeHandles;
      const res = await fetch('/api/rooms/reshuffle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Reshuffle failed');

      setProducts(data.products);
      setCombinationName(data.combinationName);
      setActiveAlts(new Map());
      const newSelected = new Set(data.products.map((p) => p.id));
      setSelectedIds(newSelected);

      // New combination → new scene that fits it; keep the accessories picked on this card
      const nextScene = data.scene ? { ...data.scene, accessories: scene?.accessories ?? data.scene.accessories, twist: scene?.twist ?? data.scene.twist } : scene;
      if (data.scene) setScene(nextScene);
      const newItemList = buildItemList(data.products, newSelected);
      if (newItemList) applyPrompt(nextScene ? assemblePromptFromScene(nextScene, newItemList) : data.prompt);

      setGeneratedImage(null);
      setPublished(false);
      setPublishError(null);
      setLinkWarning(null);
      setPinSaved(false);
    } catch (err) {
      console.error('Reshuffle failed:', err.message);
    } finally {
      setReshuffling(false);
    }
  }

  function resetAll() {
    setProducts(room.products);
    setCombinationName(room.combinationName);
    setPrompt(room.prompt);
    setAutoPrompt(room.prompt);
    setReplacedEdit(null);
    setScene(room.scene);
    setSyncStatus(null);
    setActiveAlts(new Map());
    setSelectedIds(new Set(room.products.map((p) => p.id)));
  }

  async function copyPrompt() {
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Queue a Higgsfield render. onQueued/onStart/onDone drive the card's button states.
  async function runQueuedGeneration({ aspectRatio, headline, cancelRef, setQueued, setRunning, setError, onImage }) {
    const selectedProducts = activeProducts.filter((p) => selectedIds.has(p.id));
    const featuredHandles = featuredProductHandles.filter((h) => h.trim());
    const featured = featuredHandles.length === 1 && selectedProducts.find((p) => p.handle === featuredHandles[0]);
    const framedPrompt = [
      prompt,
      aspectRatio === '2:3' && featured && singleProductPinFraming(featured.title, /mirror/i.test(`${featured.productType} ${featured.title}`), scene?.room_type || combinationName),
      headline && textOverlayInstructions(headline, nextOverlayStyle()),
    ].filter(Boolean).join('\n\n');
    const body = JSON.stringify({
      prompt: framedPrompt,
      products: selectedProducts.map((p) => ({ title: p.title, images: p.images })),
      aspectRatio,
    });
    setError(null);
    setQueued(true);
    const { promise, cancel } = queueGeneration(
      async () => {
        const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Generation failed');
        return data.imageUrl;
      },
      () => { setQueued(false); setRunning(true); },
    );
    cancelRef.current = cancel;
    try {
      onImage(await promise, framedPrompt, selectedProducts);
    } catch (err) {
      if (!err.cancelled) setError(err.message);
    } finally {
      cancelRef.current = null;
      setQueued(false);
      setRunning(false);
    }
  }

  // Draft the overlay headline (keyword + benefit or number) with Claude
  async function draftOverlayHeadline() {
    setOverlayDrafting(true);
    try {
      const res = await fetch('/api/pinterest/headline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style: styleName,
          roomType: scene?.room_type || combinationName,
          products: activeProducts.filter((p) => selectedIds.has(p.id)).map((p) => ({ title: p.title, productType: p.productType })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.headline) {
        setOverlayText(data.headline);
        return data.headline;
      }
    } catch (err) {
      console.warn('Overlay headline draft failed:', err.message);
    } finally {
      setOverlayDrafting(false);
    }
  }

  function toggleOverlay(on) {
    setOverlayOn(on);
    if (on && !overlayText.trim()) draftOverlayHeadline();
  }

  // redo: this render replaces one that failed the automatic check, so it isn't redone again
  async function generateImage(aspect, { redo = false } = {}) {
    setPinSaved(false);
    setPinError(null);
    setPendingAspect(aspect);
    // A ticked overlay always gets text: wait for the draft if it isn't ready, else use the template headline
    let headline = '';
    if (overlayOn) {
      headline = overlayText.trim() || (await draftOverlayHeadline())
        || `${styleName} ${scene?.room_type || combinationName} Ideas That Actually Work`;
      setOverlayText(headline);
    }
    return runQueuedGeneration({
      aspectRatio: aspect,
      headline,
      cancelRef: genCancelRef,
      setQueued: setGenQueued,
      setRunning: setGenerating,
      setError: setGenError,
      onImage: (url, sentPrompt, sentProducts) => {
        const logged = showImage(url, aspect);
        setCropBase({ url, aspect, id: null });
        setCropsMade({});
        logged.then((id) => setCropBase((b) => (b?.url === url ? { ...b, id } : b)));
        checkImage({ url, aspect, sentPrompt, sentProducts, logged, redo });
      },
    });
  }

  // Put a new image on the card (a render or a crop) and clear everything tied to the old one.
  // Resolves to the logged render id. knownId: an image already logged (the original or an earlier
  // crop coming back), so it isn't logged again.
  function showImage(url, aspect, logExtra, knownId) {
    setGeneratedImage(url);
    setImageAspect(aspect);
    let logged;
    if (knownId !== undefined) {
      setRenderId(knownId);
      setRating(null);
      logged = Promise.resolve(knownId);
    } else {
      logged = logRender(url, aspect, logExtra);
    }
    setRejectPanel(null);
    if (aspect === '2:3') prefetchPinCopy(url);
    onImage?.({ url, aspect, name: roomImageName(styleName, combinationName, aspect) });
    setFbAdCreated(null);
    setStoryPosted(null);
    setPinPosted(null);
    setPinSavedForLater(false);
    setPublished(false);
    setGalleryStatus({});
    setCropError(null);
    return logged;
  }

  // Center-crop the card's image to another format instead of rendering again (2:3 → 9:16 for a Story).
  // Always cut from the original render, so 1:1, 4:5, and 9:16 each keep as much of it as they can;
  // the original's own format, or one already cropped, just comes back
  async function cropImage(aspect) {
    const base = cropBase ?? { url: generatedImage, aspect: imageAspect, id: renderId };
    if (!cropBase) setCropBase(base);
    checkSeqRef.current++; // the old image's check no longer applies
    if (aspect === base.aspect || cropsMade[aspect]) {
      const back = aspect === base.aspect ? base : cropsMade[aspect];
      setCheck(null);
      showImage(back.url, aspect, null, back.id);
      return;
    }
    setCropping(aspect);
    setCropError(null);
    try {
      const res = await fetch('/api/crop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: base.url, aspect }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Crop failed');
      setCheck(null);
      const logged = showImage(data.url, aspect, { croppedFrom: base.id });
      setCropsMade((m) => ({ ...m, [aspect]: { url: data.url, id: null } }));
      logged.then((id) => setCropsMade((m) => (m[aspect]?.url === data.url ? { ...m, [aspect]: { url: data.url, id } } : m)));
    } catch (err) {
      setCropError(err.message);
    } finally {
      setCropping(null);
    }
  }

  // Claude compares the new render with the product photos and image rules. A major issue
  // redoes the render once (if Auto-redo is on); the card shows what was found either way.
  async function checkImage({ url, aspect, sentPrompt, sentProducts, logged, redo }) {
    const seq = ++checkSeqRef.current;
    setCheck({ checking: true, redone: redo });
    let result;
    try {
      const res = await fetch('/api/renders/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: url,
          prompt: sentPrompt,
          products: sentProducts.map((p) => ({ title: p.title, productType: p.productType, images: p.images, accessory: !!p.accessory })),
        }),
      });
      result = await res.json();
      if (!res.ok) throw new Error(result.error ?? 'Check failed');
    } catch (err) {
      if (seq === checkSeqRef.current) setCheck({ error: err.message });
      return;
    }
    const willRedo = !result.pass && !redo && autoRedoSetting();
    logged.then((id) => id && fetch('/api/renders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check', id, check: { ...result, redone: redo } }),
    }).catch(() => {}));
    if (seq !== checkSeqRef.current) return; // a newer image is on the card
    setCheck({ ...result, redone: redo, redoing: willRedo, open: !result.pass });
    if (willRedo) generateImage(aspect, { redo: true });
  }

  // Log the render and its recipe so keep/reject ratings can weight future scene and filler picks.
  // Resolves to the render id (null if logging failed).
  async function logRender(imageUrl, aspect, extra = {}) {
    setRenderId(null);
    setRating(null);
    try {
      const res = await fetch('/api/renders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'log',
          imageUrl,
          aspect,
          style: room.style,
          combinationName,
          roomType: scene?.room_type,
          sceneRow: scene?.rowIndex,
          shot: room.shot,
          accessories: scene?.accessories,
          twist: scene?.twist || null,
          twistInvented: !!scene?.twist && twistInvented,
          scrollStop: !!scene?.scroll_stop,
          surreal: scene?.surreal || null,
          surrealMix: scene?.surreal_mix || null,
          products: activeProducts.filter((p) => selectedIds.has(p.id)),
          ...extra,
        }),
      });
      const data = await res.json();
      if (res.ok) setRenderId(data.id);
      return res.ok ? data.id : null;
    } catch (err) {
      console.warn('Render log failed:', err.message);
      return null;
    }
  }

  // keep/reject; clicking the active rating clears it. Publishing counts as keep unless rejected.
  async function rateImage(next, reason) {
    if (!renderId) return;
    setRating(next);
    if (next !== 'reject') setRejectPanel(null);
    try {
      await fetch('/api/renders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rate', id: renderId, rating: next, reason }),
      });
    } catch (err) {
      console.warn('Rating failed:', err.message);
    }
  }

  // Reject with reasons, then have Claude turn them into a standing rule for prompts/image-rules.md
  async function submitReject(suggestRule) {
    const panel = rejectPanel;
    const reason = [...panel.reasons, panel.note.trim()].filter(Boolean).join('; ');
    rateImage('reject', reason || undefined);
    if (!suggestRule) { setRejectPanel(null); return; }
    setRejectPanel((p) => ({ ...p, proposing: true, error: null }));
    try {
      const res = await fetch('/api/image-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'propose', reasons: [...panel.reasons], note: panel.note, imageUrl: generatedImage, prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not draft a rule');
      setRejectPanel((p) => p && ({ ...p, proposing: false, proposal: { ...data, when: data.when.join(', ') } }));
    } catch (err) {
      setRejectPanel((p) => p && ({ ...p, proposing: false, error: err.message }));
    }
  }

  async function saveRule() {
    const { proposal } = rejectPanel;
    setRejectPanel((p) => ({ ...p, saving: true, error: null }));
    try {
      const res = await fetch('/api/image-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add',
          text: proposal.rule,
          when: proposal.when.split(',').map((w) => w.trim()).filter(Boolean),
          replace: proposal.duplicateOf || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not save the rule');
      setRejectPanel((p) => ({ ...p, saving: false, saved: true }));
    } catch (err) {
      setRejectPanel((p) => ({ ...p, saving: false, error: err.message }));
    }
  }

  // Open the reject panel with what the automatic check found
  function rejectPrefill() {
    const issues = check?.issues || [];
    const reasons = new Set();
    if (issues.some((i) => i.type === 'product')) reasons.add('Product changed from its photos');
    if (issues.some((i) => /seat|chair|bench|sofa|stool|ottoman/i.test(i.detail) && i.type === 'rule')) reasons.add('Decor on a seat');
    if (issues.some((i) => i.type === 'defect' && /warp|duplicat|melt/i.test(i.detail))) reasons.add('Warped or duplicated objects');
    if (issues.some((i) => i.type === 'defect' && /float|clip/i.test(i.detail))) reasons.add('Objects floating or clipping');
    return { reasons, note: issues.map((i) => i.detail).join(' ') };
  }

  // Another signature detail from the library, or a new one from Claude
  async function changeTwist(action) {
    setTwistBusy(action);
    try {
      const res = await fetch('/api/twists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          style: room.style,
          current: scene?.twist,
          roomType: scene?.room_type || combinationName,
          roomDetails: scene?.room_details,
          products: activeProducts.filter((p) => selectedIds.has(p.id)).map((p) => ({ title: p.title })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not get a signature detail');
      if (data.text) {
        updateSceneField('twist', data.text);
        setTwistInvented(action === 'invent');
        setTwistCategory(data.category || null);
      }
    } catch (err) {
      console.warn('Signature detail failed:', err.message);
    } finally {
      setTwistBusy(null);
    }
  }

  // Save the card's signature detail (typed or invented) to prompts/twists.md, scoped to this style
  async function saveTwist() {
    const text = scene?.twist?.trim();
    if (!text) return;
    setTwistBusy('save');
    try {
      const res = await fetch('/api/twists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', text, category: (twistInvented && twistCategory) || undefined, styles: [room.style] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setTwistSaved({ text: scene.twist, added: data.added });
    } catch (err) {
      console.warn('Save signature detail failed:', err.message);
    } finally {
      setTwistBusy(null);
    }
  }

  function keepOnPublish() {
    if (rating === null) rateImage('keep');
  }

  // Shot pack: hand the page this room as it stands, once per shot, as new cards that render themselves
  function createShotPack(aspect) {
    const selected = activeProducts.filter((p) => selectedIds.has(p.id)).map((p) => ({ ...p, alternatives: [] }));
    const itemList = buildItemList(selected, new Set(selected.map((p) => p.id))) || room.itemList;
    onShotPack?.(SHOT_PACK.map((shot) => ({
      ...room,
      combinationName,
      products: selected,
      itemList,
      scene: scene && { ...scene, camera: shot.camera },
      prompt: withCamera(prompt, shot.camera),
      shot: shot.key,
      autoAspect: aspect,
    })));
  }

  // Shot pack cards render as soon as they appear (ref guards React's double effect in dev)
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (!room.autoAspect || autoStartedRef.current) return;
    autoStartedRef.current = true;
    generateImage(room.autoAspect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Create all images" on the page: render this card in the requested format
  // A run that started before this card existed (shot pack added mid-run) isn't counting on it
  // A card busy with another format renders this one when it finishes; one already making it is counted done
  const bulkAtMountRef = useRef(bulkRequest?.id);
  const bulkWaitingRef = useRef(null);
  useEffect(() => {
    if (!bulkRequest || bulkRequest.id === bulkAtMountRef.current) return;
    if (generating || genQueued) {
      if (pendingAspect === bulkRequest.aspect) onBulkSettled?.();
      else bulkWaitingRef.current = bulkRequest.aspect;
      return;
    }
    generateImage(bulkRequest.aspect).finally(() => onBulkSettled?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulkRequest?.id]);
  useEffect(() => {
    if (generating || genQueued || !bulkWaitingRef.current) return;
    const aspect = bulkWaitingRef.current;
    bulkWaitingRef.current = null;
    generateImage(aspect).finally(() => onBulkSettled?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generating, genQueued]);

  async function addImageToProduct() {
    const product = activeProducts.find((p) => p.id === galleryProductId);
    if (!product) return;
    setGalleryStatus((s) => ({ ...s, [product.id]: { adding: true } }));
    try {
      const res = await fetch('/api/products/add-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: generatedImage,
          productId: product.id,
          productTitle: product.title,
          alt: `${product.title} in a ${styleName.toLowerCase()} ${combinationName.toLowerCase()}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Adding image failed');
      setGalleryStatus((s) => ({ ...s, [product.id]: { adminUrl: data.adminUrl } }));
    } catch (err) {
      setGalleryStatus((s) => ({ ...s, [product.id]: { error: err.message } }));
    }
  }

  async function publishToStore() {
    setPublishing(true);
    setPublishError(null);
    setLinkWarning(null);
    try {
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: generatedImage,
          roomName: `${styleName} ${combinationName}`,
          style: styleName,
          scene,
          products: activeProducts
            .filter((p) => selectedIds.has(p.id))
            .map((p) => ({ id: p.id, title: p.title, materials: p.materials })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Publish failed');
      setPublished(true);
      keepOnPublish();
      if (data.handle) setPublishedHandle(data.handle);
      if (data.description) setPublishedDescription(data.description);
      if (data.linkResult?.errors?.length > 0) {
        setLinkWarning(`Room published, but product back-links failed: ${data.linkResult.errors.join(' | ')}`);
      }
    } catch (err) {
      setPublishError(err.message);
    } finally {
      setPublishing(false);
    }
  }

  async function downloadZip() {
    setDownloading(true);
    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          styleName,
          prompt,
          products: activeProducts.filter((p) => selectedIds.has(p.id)).map((p) => ({ title: p.title, images: p.images })),
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${styleName.toLowerCase().replace(/\s+/g, '-')}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(`Download failed: ${err.message}`);
    } finally {
      setDownloading(false);
    }
  }

  // Facebook ad review: draft copy with Claude, pick an ad set, create the ad paused
  async function openFacebookAd() {
    const selectedProducts = activeProducts.filter((p) => selectedIds.has(p.id));
    const featured = featuredProductHandles.filter((h) => h.trim());
    const heroHandle = featured.length === 1 && selectedProducts.some((p) => p.handle === featured[0]) ? featured[0] : undefined;
    setFbAd({
      imageUrl: generatedImage,
      name: `${styleName} ${combinationName} ${new Date().toISOString().slice(0, 10)}`,
      primaryText: '', headline: '', description: '', link: '', cta: 'SHOP_NOW',
      loading: true, error: null, busy: false,
    });
    try {
      const res = await fetch('/api/meta/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: generatedImage,
          style: styleName,
          roomType: scene?.room_type || combinationName,
          heroHandle,
          products: selectedProducts.map((p) => ({ title: p.title, handle: p.handle, productType: p.productType, materials: p.materials, dimensions: p.dimensions })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not draft ad copy');
      setFbAd((d) => d && { ...d, ...data, loading: false });
    } catch (err) {
      setFbAd((d) => d && { ...d, loading: false, error: err.message });
    }
  }

  async function createFacebookAd(draft) {
    setFbAd((d) => ({ ...d, busy: true, error: null }));
    try {
      const res = await fetch('/api/meta/ad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Creating the ad failed');
      setFbAdCreated(data);
      setFbAd(null);
    } catch (err) {
      setFbAd((d) => d && { ...d, busy: false, error: err.message });
    }
  }

  // Instagram Story: the server turns the still into a short video and posts it (Stories have no caption)
  function openInstagramStory() {
    setStoryDraft({ imageUrl: generatedImage, error: null, busy: false });
  }

  async function postInstagramStory(draft) {
    setStoryDraft((d) => ({ ...d, busy: true, error: null }));
    try {
      const res = await fetch('/api/instagram/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: draft.imageUrl }),
      });
      const data = await res.json();
      if (res.status === 409) { setStoryPosted({ permalink: data.permalink }); setStoryDraft(null); return; }
      if (!res.ok) throw new Error(data.error ?? 'Posting the Story failed');
      setStoryPosted(data);
      setStoryDraft(null);
      keepOnPublish();
    } catch (err) {
      setStoryDraft((d) => d && { ...d, busy: false, error: err.message });
    }
  }

  async function savePin(imageUrl) {
    if (!imageUrl || savingPin) return;
    setSavingPin(true);
    setPinError(null);
    try {
      await downloadImage(imageUrl, `${roomImageName(styleName, combinationName, imageAspect)}.jpg`);
      setPinSaved(true);
    } catch (err) {
      setPinError(err.message);
    } finally {
      setSavingPin(false);
    }
  }

  // Open the review modal. Connection is checked on "Post now", so pins can be saved for later while disconnected.
  function publishToPinterest(imageUrl) {
    if (!imageUrl || pinPosting || pinPosted) return;
    pinLog('info', 'Opening pin review');
    return openPinEditor(imageUrl);
  }

  // Draft the pin copy and open the review modal
  // Draft pin copy for an image. Claude writes from the image itself, so this can't start before it exists.
  async function requestPinCopy(imageUrl) {
    const selectedProducts = activeProducts.filter((p) => selectedIds.has(p.id));
    const res = await fetch('/api/pinterest/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageUrl,
        style: styleName,
        roomType: scene?.room_type || combinationName,
        scene,
        products: selectedProducts.map((p) => ({ title: p.title, handle: p.handle, productType: p.productType, materials: p.materials, dimensions: p.dimensions })),
        roomDescription: publishedDescription || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Could not draft pin copy');
    return data;
  }

  // A 2:3 render is a pin: start drafting its copy the moment it lands, so it's ready when Publish is clicked
  function prefetchPinCopy(imageUrl) {
    const promise = requestPinCopy(imageUrl);
    promise.catch((err) => pinLog('error', `Pin copy pre-draft failed: ${err.message}`));
    pinCopyPrefetchRef.current = { imageUrl, promise };
  }

  async function openPinEditor(imageUrl, { redraft = false } = {}) {
    setPinPostError(null);
    const stash = pinDraftStashRef.current;
    if (!redraft && stash?.imageUrl === imageUrl) {
      setPinDraft(stash);
      return;
    }
    pinDraftStashRef.current = null;
    setPinDraft({
      imageUrl, title: '', body: '', hashtags: '', topics: '', pattern: null, warnings: [], altText: '',
      link: '', boardId: pinterestBoard || '', suggestedBoard: null, library: [], loading: true, error: null,
      products: activeProducts.filter((p) => selectedIds.has(p.id)).map((p) => ({ id: p.id, title: p.title, tag: true })),
    });
    try {
      // Use the draft started when the image finished, unless it's for another image or failed
      const prefetch = pinCopyPrefetchRef.current;
      pinCopyPrefetchRef.current = null;
      let data = !redraft && prefetch?.imageUrl === imageUrl ? await prefetch.promise.catch(() => null) : null;
      if (!data) data = await requestPinCopy(imageUrl);
      pinLog('info', `Drafted pin copy: "${data.title}"`, data);
      setPinDraft((d) => d && ({
        ...d,
        title: data.title,
        body: data.body ?? data.description,
        hashtags: (data.hashtags ?? []).join(' '),
        topics: (data.topics ?? []).join(', '),
        pattern: data.pattern ?? null,
        warnings: data.warnings ?? [],
        altText: data.altText,
        link: d.link || data.link || '', // hero product's page
        boardId: data.boardId || d.boardId, // style + room board picked from the pin guide
        suggestedBoard: data.board ?? null,
        library: data.library ?? [],
        loading: false,
      }));
    } catch (err) {
      pinLog('error', `Pin copy draft failed: ${err.message}`);
      setPinDraft((d) => d && ({ ...d, loading: false, error: err.message }));
    }
  }

  function closePinEditor() {
    pinDraftStashRef.current = pinDraft;
    setPinDraft(null);
    setPinPostError(null);
  }

  async function savePinForLater(draft) {
    setPinSavingForLater(true);
    setPinPostError(null);
    try {
      const res = await fetch('/api/pinterest/saved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: draft.imageUrl,
          roomName: `${styleName} ${combinationName}`,
          title: draft.title,
          body: draft.body,
          hashtags: draft.hashtags,
          topics: draft.topics,
          pattern: draft.pattern,
          altText: draft.altText,
          link: draft.link,
          boardId: draft.boardId,
          tagProducts: draft.products ?? [],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      pinLog('info', `Saved pin for later: "${draft.title}"`, data);
      pinDraftStashRef.current = null;
      setPinDraft(null);
      setPinSavedForLater(true);
      onPinSavedForLater?.();
    } catch (err) {
      pinLog('error', `Save for later failed: ${err.message}`);
      setPinPostError(err.message);
    } finally {
      setPinSavingForLater(false);
    }
  }

  async function doPublishPin(draft) {
    setPinPosting(true);
    setPinPostError(null);
    try {
      const description = pinDraftDescription(draft);
      pinLog('info', `Publishing pin: "${draft.title}" board=${draft.boardId || 'default'}`, { title: draft.title, description, altText: draft.altText, link: draft.link, boardId: draft.boardId });

      const res = await fetch('/api/pinterest/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: draft.imageUrl,
          title: draft.title.trim(),
          description,
          altText: draft.altText.trim(),
          link: draft.link.trim(),
          boardId: draft.boardId || undefined,
          pattern: draft.pattern || undefined,
          topics: draft.topics || undefined, // logged only; the API can't set topic tags
          tagProducts: draft.products ?? [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const code = pinErrorCode(data);
        pinLog('error', `Publish failed: ${data.error}`, data);
        setPinPostError(code);
        if (code === '__auth__') {
          setPinTokenPrompt(true);
          onPinterestAuthError?.();
        }
        return; // modal stays open so the pin can still be saved for later
      }
      pinLog('info', `Pin created: ${data.pinUrl}`, data);
      setPinPosted({ pinUrl: data.pinUrl, tagSummary: pinTagSummary(data.tagging) });
      keepOnPublish();
      pinDraftStashRef.current = null;
      setPinDraft(null);
    } catch (err) {
      pinLog('error', `Publish exception: ${err.message}`);
      setPinPostError(err.message);
    } finally {
      setPinPosting(false);
    }
  }

  async function saveTokenAndPublish(imageUrl) {
    if (!pinTokenInput.trim()) return;
    setPinTokenSaving(true);
    setPinPostError(null);
    pinLog('info', 'Saving manual token…');
    try {
      const res = await fetch('/api/pinterest/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: pinTokenInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      if (!data.valid) throw new Error(data.reason || 'Token is invalid');
      pinLog('info', `Token saved & validated: user=${data.username ?? '—'}`, data);
      // Token saved — close prompt, refresh parent status, and publish
      setPinTokenPrompt(false);
      setPinTokenInput('');
      if (onPinterestAuthError) onPinterestAuthError();
      await openPinEditor(imageUrl);
    } catch (err) {
      pinLog('error', `Token save failed: ${err.message}`);
      setPinPostError(err.message);
    } finally {
      setPinTokenSaving(false);
    }
  }

  async function syncToSheet() {
    if (!scene || typeof scene.rowIndex !== 'number') return;
    setSyncing(true);
    setSyncStatus(null);
    try {
      const { rowIndex, ...fields } = scene;
      const res = await fetch('/api/sync-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rowIndex, scene: fields }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Sync failed');
      setSyncStatus('ok');
    } catch (err) {
      setSyncStatus({ error: err.message });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-stone-200 overflow-hidden flex flex-col">
      {/* Generated image */}
      {generatedImage && (
        <div className="relative group">
          <img
            src={generatedImage}
            alt={`Generated ${styleName} room scene`}
            className="w-full object-cover"
            style={{ aspectRatio: imageAspect.replace(':', '/') }}
          />
          <span className="absolute top-2 left-2 text-xs font-medium bg-violet-600 text-white px-2 py-0.5 rounded-full">
            {IMAGE_FORMATS.find((f) => f.aspect === imageAspect)?.label ?? 'Image'} · {imageAspect}
            {room.shot ? ` · ${SHOT_PACK.find((x) => x.key === room.shot)?.label} shot` : ''}
          </span>
          {check && (
            <button
              onClick={() => check.issues && setCheck((c) => ({ ...c, open: !c.open }))}
              title={check.error ? `Check didn't run: ${check.error}` : check.summary || 'Claude is comparing the image with the product photos and image rules'}
              className={`absolute top-8 left-2 text-xs font-medium px-2 py-0.5 rounded-full shadow ${
                check.checking ? 'bg-white/85 text-stone-600'
                  : check.error ? 'bg-white/85 text-stone-400'
                    : !check.pass ? 'bg-red-600 text-white'
                      : check.issues.length ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white'
              }`}
            >
              {check.checking ? 'Checking…'
                : check.error ? 'Not checked'
                  : !check.pass ? `✕ Check failed${check.redoing ? ' · redoing' : ''}`
                    : check.issues.length ? `⚠ ${check.issues.length} minor` : '✓ Checked'}
              {check.redone && !check.checking ? ' (2nd try)' : ''}
            </button>
          )}
          {renderId && (
            <div className="absolute bottom-2 left-2 flex gap-1.5">
              {[['keep', 'Keep', 'bg-green-600'], ['reject', 'Reject', 'bg-red-600']].map(([value, label, active]) => (
                <button
                  key={value}
                  onClick={() => (rating === value
                    ? rateImage(null)
                    : value === 'reject'
                      ? setRejectPanel(rejectPrefill())
                      : rateImage(value))}
                  title={value === 'keep' ? 'Good render: its scene and accessories come up more often' : 'Bad render: its scene and accessories come up less often'}
                  className={`text-xs font-medium px-2.5 py-1 rounded-full shadow transition-colors ${
                    rating === value ? `${active} text-white` : 'bg-white/85 text-stone-700 hover:bg-white'
                  }`}
                >
                  {value === 'keep' ? '👍' : '👎'} {label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => savePin(generatedImage)}
            className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity"
            title="Save image"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
          </button>
        </div>
      )}

      {/* What the automatic check found */}
      {check?.open && check.issues?.length > 0 && generatedImage && (
        <div className={`mx-5 mt-4 p-3 rounded-xl border flex flex-col gap-1 ${check.pass ? 'border-amber-200 bg-amber-50/60' : 'border-red-200 bg-red-50/60'}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-stone-700">
              {check.pass ? 'Check passed with small issues' : check.redoing ? 'Check failed, making a new image' : check.redone ? 'Second try also failed the check' : 'Check failed'}
            </p>
            <button onClick={() => setCheck((c) => ({ ...c, open: false }))} className="text-xs text-stone-400 hover:text-stone-600">✕</button>
          </div>
          <ul className="flex flex-col gap-0.5">
            {check.issues.map((i, n) => (
              <li key={n} className="text-[11px] text-stone-600">
                <span className={i.severity === 'major' ? 'text-red-700 font-medium' : 'text-amber-700'}>{i.severity === 'major' ? 'Major' : 'Minor'} {i.type}:</span> {i.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Reject: what went wrong, and optionally a standing rule so it doesn't happen again */}
      {rejectPanel && generatedImage && (
        <div className="mx-5 mt-4 p-3 rounded-xl border border-red-200 bg-red-50/60 flex flex-col gap-2">
          {!rejectPanel.proposal && !rejectPanel.saved && (
            <>
              <p className="text-xs font-medium text-stone-700">What’s wrong with this image?</p>
              <div className="flex flex-wrap gap-1">
                {REJECT_REASONS.map((r) => (
                  <button
                    key={r}
                    onClick={() => setRejectPanel((p) => {
                      const reasons = new Set(p.reasons);
                      reasons.has(r) ? reasons.delete(r) : reasons.add(r);
                      return { ...p, reasons };
                    })}
                    className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${
                      rejectPanel.reasons.has(r) ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <textarea
                value={rejectPanel.note}
                onChange={(e) => setRejectPanel((p) => ({ ...p, note: e.target.value }))}
                placeholder="Details (e.g. a vase is sitting on the chair seat)"
                rows={2}
                className="text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-red-300"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => submitReject(true)}
                  disabled={rejectPanel.proposing || (rejectPanel.reasons.size === 0 && !rejectPanel.note.trim())}
                  title="Claude looks at the image and your reasons and drafts a rule for every future prompt. You review it before it's saved."
                  className="flex-1 text-xs font-medium py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40"
                >
                  {rejectPanel.proposing ? 'Drafting a rule…' : 'Reject and suggest a rule'}
                </button>
                <button
                  onClick={() => submitReject(false)}
                  disabled={rejectPanel.proposing}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:bg-stone-50"
                >
                  Just reject
                </button>
                <button
                  onClick={() => setRejectPanel(null)}
                  disabled={rejectPanel.proposing}
                  className="text-xs text-stone-400 hover:text-stone-600 px-1"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
          {rejectPanel.proposal && !rejectPanel.saved && (
            <>
              <p className="text-xs font-medium text-stone-700">Proposed rule for every future image prompt</p>
              {rejectPanel.proposal.note && <p className="text-[11px] text-stone-500">{rejectPanel.proposal.note}</p>}
              {rejectPanel.proposal.duplicateOf && (
                <p className="text-[11px] text-amber-700">Replaces an existing rule: “{rejectPanel.proposal.duplicateOf}”</p>
              )}
              <textarea
                value={rejectPanel.proposal.rule}
                onChange={(e) => setRejectPanel((p) => ({ ...p, proposal: { ...p.proposal, rule: e.target.value } }))}
                rows={3}
                className="text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-violet-300"
              />
              <label className="text-[11px] text-stone-500">
                Only when the prompt mentions (blank = always):
                <input
                  value={rejectPanel.proposal.when}
                  onChange={(e) => setRejectPanel((p) => ({ ...p, proposal: { ...p.proposal, when: e.target.value } }))}
                  placeholder="chair, bench"
                  className="mt-0.5 w-full text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-violet-300"
                />
              </label>
              <div className="flex gap-2">
                <button
                  onClick={saveRule}
                  disabled={rejectPanel.saving || !rejectPanel.proposal.rule.trim()}
                  className="flex-1 text-xs font-medium py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-40"
                >
                  {rejectPanel.saving ? 'Saving…' : 'Save rule'}
                </button>
                <button onClick={() => setRejectPanel(null)} className="text-xs font-medium px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:bg-stone-50">
                  Skip
                </button>
              </div>
            </>
          )}
          {rejectPanel.saved && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-emerald-800">Rule saved. Every new image gets it, including on cards already open. Create a new image to retry this one.</p>
              <button onClick={() => setRejectPanel(null)} className="text-xs text-stone-400 hover:text-stone-600">✕</button>
            </div>
          )}
          {rejectPanel.error && <p className="text-[11px] text-red-600">{rejectPanel.error}</p>}
        </div>
      )}

      {/* Generating spinner */}
      {generating && (
        <div className="flex items-center justify-center gap-3 py-8 bg-violet-50">
          <svg className="animate-spin h-5 w-5 text-violet-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="text-sm text-violet-700 font-medium">Creating {pendingAspect} image…</span>
        </div>
      )}

      {genError && (
        <div className="mx-5 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {genError}
        </div>
      )}
      {publishError && !isPinterest && (
        <div className="mx-5 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {publishError}
        </div>
      )}

      {/* Card header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100">
        <span className={`text-xs font-semibold uppercase tracking-widest px-3 py-1 rounded-full ${badgeClass(room.style)}`}>
          {styleName}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium text-stone-400 uppercase tracking-wide">Combo:</span>
          {combinationNames.length > 1 && (
            <button
              onClick={() => {
                const idx = combinationNames.indexOf(combinationName);
                const prev = combinationNames[(idx - 1 + combinationNames.length) % combinationNames.length];
                reshuffle(prev);
              }}
              disabled={reshuffling}
              className="w-5 h-5 rounded bg-stone-100 hover:bg-stone-200 flex items-center justify-center text-stone-500 disabled:opacity-50"
            >
              <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          <button
            onClick={() => setComboPickerOpen(true)}
            disabled={reshuffling}
            className="text-xs text-stone-500 hover:text-stone-700 px-1 hover:underline disabled:opacity-50 disabled:no-underline"
          >
            {reshuffling ? 'Loading…' : combinationName}
          </button>
          {combinationNames.length > 1 && (
            <button
              onClick={() => {
                const idx = combinationNames.indexOf(combinationName);
                const next = combinationNames[(idx + 1) % combinationNames.length];
                reshuffle(next);
              }}
              disabled={reshuffling}
              className="w-5 h-5 rounded bg-stone-100 hover:bg-stone-200 flex items-center justify-center text-stone-500 disabled:opacity-50"
            >
              <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Combination picker modal */}
      {comboPickerOpen && (
        <>
          <div className="fixed inset-0 bg-black/30 z-40" onClick={() => setComboPickerOpen(false)} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setComboPickerOpen(false)}>
            <div
              className="bg-white rounded-2xl shadow-xl border border-stone-200 w-full max-w-sm max-h-[70vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100">
                <h3 className="text-sm font-semibold text-stone-800">Choose Combination</h3>
                <button
                  onClick={() => setComboPickerOpen(false)}
                  className="text-stone-400 hover:text-stone-600 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="overflow-y-auto py-2">
                {combinationNames.map((name) => (
                  <button
                    key={name}
                    onClick={() => {
                      setComboPickerOpen(false);
                      if (name !== combinationName) reshuffle(name);
                    }}
                    className={`w-full text-left px-5 py-2.5 text-sm transition-colors ${
                      name === combinationName
                        ? 'bg-stone-100 text-stone-900 font-medium'
                        : 'text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Product images — click to toggle inclusion in the scene */}
      <div className="flex gap-3 p-5">
        {activeProducts.map((product, slotIdx) => {
          const original = products[slotIdx];
          const alts = original.alternatives || [];
          const totalOptions = 1 + alts.length;
          const hasAlts = totalOptions > 1;
          const currentPos = (activeAlts.get(slotIdx) ?? -1) + 1; // 0 = original
          const selected = selectedIds.has(product.id);
          return (
            <div
              key={`slot-${slotIdx}`}
              className={`flex-1 flex flex-col items-center gap-2 min-w-0 select-none transition-opacity ${
                selected ? 'opacity-100' : 'opacity-35'
              }`}
            >
              <div className="w-full aspect-square rounded-xl overflow-hidden bg-stone-100 relative">
                <div
                  onClick={() => toggleProduct(product.id)}
                  title={selected ? 'Click to remove from scene' : 'Click to add to scene'}
                  className="cursor-pointer w-full h-full"
                >
                  {product.images[0] ? (
                    <Image
                      src={product.images[0]}
                      alt={product.title}
                      fill
                      className="object-cover"
                      sizes="(max-width: 768px) 33vw, 200px"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-stone-300 text-xs">
                      No image
                    </div>
                  )}
                </div>
                <span
                  className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-white text-xs font-bold shadow-sm ${
                    selected ? 'bg-green-500' : 'bg-stone-500'
                  }`}
                >
                  {selected ? '\u2713' : '\u00d7'}
                </span>
                {/* Arrow navigation */}
                {hasAlts && (
                  <>
                    <button
                      onClick={(e) => { e.stopPropagation(); cycleSlot(slotIdx, -1); }}
                      className="absolute left-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/80 hover:bg-white shadow flex items-center justify-center text-stone-600 text-xs"
                      title="Previous alternative"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); cycleSlot(slotIdx, 1); }}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/80 hover:bg-white shadow flex items-center justify-center text-stone-600 text-xs"
                      title="Next alternative"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </>
                )}
              </div>
              {product.accessory && (
                <span className="text-[10px] font-medium uppercase tracking-wide text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">Accessory</span>
              )}
              <p className="text-xs text-stone-600 text-center leading-tight line-clamp-2 w-full">
                {product.title}
              </p>
              {product.materials && (
                <p className="text-xs text-stone-400 text-center">{product.materials}</p>
              )}
              {hasAlts && (
                <p className="text-xs text-stone-400">{currentPos + 1}/{totalOptions}</p>
              )}
            </div>
          );
        })}
      </div>

      {/* Product combination panel */}
      <div className="mx-5 mb-3 border border-stone-200 rounded-xl overflow-hidden">
        <button
          onClick={() => setProductsOpen((o) => !o)}
          className="flex items-center justify-between w-full px-4 py-2.5 bg-stone-50 hover:bg-stone-100 transition-colors text-left"
        >
          <span className="text-xs font-medium text-stone-500 uppercase tracking-wide">
            Products ({activeProducts.filter((p) => selectedIds.has(p.id)).length}/{activeProducts.length})
          </span>
          <svg
            className={`w-3.5 h-3.5 text-stone-400 transition-transform ${productsOpen ? 'rotate-180' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {productsOpen && (
          <div className="border-t border-stone-200">
            <div className="px-4 py-2.5 flex items-center gap-2 border-b border-stone-100">
              <button
                type="button"
                onClick={() => {
                  const nextAlts = new Map();
                  const nextSelected = new Set();
                  products.forEach((original, slotIdx) => {
                    const alts = original.alternatives || [];
                    const totalOptions = 1 + alts.length;
                    // Pick a random option for this slot
                    const pick = Math.floor(Math.random() * totalOptions) - 1; // -1 = original
                    nextAlts.set(slotIdx, pick);
                    const product = pick < 0 ? original : (alts[pick] || original);
                    nextSelected.add(product.id);
                  });
                  setActiveAlts(nextAlts);
                  setSelectedIds(nextSelected);
                }}
                className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-stone-100 text-stone-500 hover:bg-stone-200 hover:text-stone-700 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Shuffle Products
              </button>
            </div>
            <div className="divide-y divide-stone-100">
            {activeProducts.map((product, slotIdx) => {
              const original = products[slotIdx];
              const alts = original.alternatives || [];
              const totalOptions = 1 + alts.length;
              const hasAlts = totalOptions > 1;
              const currentPos = (activeAlts.get(slotIdx) ?? -1) + 1;
              const selected = selectedIds.has(product.id);
              return (
                <div
                  key={`prod-panel-${slotIdx}`}
                  className={`flex items-center gap-3 px-4 py-3 transition-opacity ${selected ? 'opacity-100' : 'opacity-40'}`}
                >
                  {/* Thumbnail */}
                  <div className="w-10 h-10 rounded-lg overflow-hidden bg-stone-100 flex-shrink-0 relative">
                    {product.images[0] ? (
                      <Image
                        src={product.images[0]}
                        alt={product.title}
                        fill
                        className="object-cover"
                        sizes="40px"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-stone-300 text-[8px]">N/A</div>
                    )}
                  </div>

                  {/* Details */}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-stone-700 truncate">{product.title}</p>
                    <p className="text-[10px] text-stone-400 truncate">
                      {product.accessory && <span className="text-amber-700">Accessory · </span>}
                      {product.offStyle && <span className="text-sky-700" title="Not tagged with this room's style">{product.designStyles?.length ? product.designStyles.join('/') : 'Untagged'} · </span>}
                      {product.productType}
                      {product.materials ? ` · ${product.materials}` : ''}
                    </p>
                  </div>

                  {/* Alt cycling */}
                  {hasAlts && (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() => cycleSlot(slotIdx, -1)}
                        className="w-5 h-5 rounded bg-stone-100 hover:bg-stone-200 flex items-center justify-center text-stone-500"
                      >
                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                        </svg>
                      </button>
                      <span className="text-[10px] text-stone-400 w-7 text-center">{currentPos + 1}/{totalOptions}</span>
                      <button
                        onClick={() => cycleSlot(slotIdx, 1)}
                        className="w-5 h-5 rounded bg-stone-100 hover:bg-stone-200 flex items-center justify-center text-stone-500"
                      >
                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    </div>
                  )}

                  {/* Toggle inclusion */}
                  <button
                    onClick={() => toggleProduct(product.id)}
                    className={`w-5 h-5 rounded-full flex-shrink-0 flex items-center justify-center text-white text-xs font-bold ${
                      selected ? 'bg-green-500 hover:bg-red-400' : 'bg-stone-300 hover:bg-green-400'
                    } transition-colors`}
                    title={selected ? 'Remove from scene' : 'Add to scene'}
                  >
                    {selected ? '\u2713' : '+'}
                  </button>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {/* Prompt */}
      <div className="px-5 pb-2 flex-1">
        <div className="flex items-center justify-between mb-1">
          <label className="text-xs font-medium text-stone-500 uppercase tracking-wide">
            Higgsfield Prompt
          </label>
          {promptEdited && (
            <button
              onClick={resetAll}
              className="text-xs text-stone-400 hover:text-stone-600 transition-colors"
            >
              Reset
            </button>
          )}
        </div>
        <textarea
          value={prompt}
          onChange={(e) => { setPrompt(e.target.value); setReplacedEdit(null); }}
          className="w-full h-40 text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-3 resize-none focus:outline-none focus:ring-1 focus:ring-stone-300 font-mono leading-relaxed"
        />
        {replacedEdit !== null && (
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            <span>Prompt rebuilt from the scene and products; your hand edits were replaced.</span>
            <span className="flex gap-2 shrink-0">
              <button
                onClick={() => { setPrompt(replacedEdit); setReplacedEdit(null); }}
                className="font-medium hover:text-amber-900"
              >
                Undo
              </button>
              <button onClick={() => setReplacedEdit(null)} className="text-amber-500 hover:text-amber-700">✕</button>
            </span>
          </div>
        )}
      </div>

      {/* Scene breakdown (only shown when CSV data is available) */}
      {room.scene && (
        <div className="mx-5 mb-3 border border-stone-200 rounded-xl overflow-hidden">
          <button
            onClick={() => setSceneOpen((o) => !o)}
            className="flex items-center justify-between w-full px-4 py-2.5 bg-stone-50 hover:bg-stone-100 transition-colors text-left"
          >
            <span className="text-xs font-medium text-stone-500 uppercase tracking-wide">
              Scene Breakdown
            </span>
            <svg
              className={`w-3.5 h-3.5 text-stone-400 transition-transform ${sceneOpen ? 'rotate-180' : ''}`}
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {sceneOpen && scene && (
            <div className="p-4 space-y-3 border-t border-stone-200">
              <button
                type="button"
                onClick={async () => {
                  const scenes = await ensureAllScenes();
                  if (!scenes || scenes.length === 0) return;
                  const newScene = { ...scene };
                  for (const { key } of SCENE_FIELDS) {
                    if (key === 'room_type') continue; // keep the room type the products were picked for
                    const candidates = shuffleCandidates(key, scenes, scene);
                    if (candidates.length > 0) {
                      newScene[key] = candidates[Math.floor(Math.random() * candidates.length)];
                    }
                  }
                  setScene(newScene);
                  rebuildPrompt(newScene);
                }}
                className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-stone-100 text-stone-500 hover:bg-stone-200 hover:text-stone-700 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Shuffle All Fields
              </button>
              {SCENE_FIELDS.map(({ key, label, multiline, sheetOnly }) => (
                <div key={key}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <label className="text-xs font-medium text-stone-400">
                      {label}
                    </label>
                    {sheetOnly && (
                      <span className="text-[10px] text-stone-400 bg-stone-100 rounded px-1" title="Saved with Sync to Sheet; not used in the image prompt">
                        sheet only
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => randomizeField(key)}
                      title={`Randomize ${label}`}
                      className="p-0.5 rounded hover:bg-stone-200 text-stone-400 hover:text-stone-600 transition-colors"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    </button>
                  </div>
                  {multiline ? (
                    <textarea
                      value={scene[key] || ''}
                      onChange={(e) => updateSceneField(key, e.target.value)}
                      rows={2}
                      className="w-full text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-2 resize-none focus:outline-none focus:ring-1 focus:ring-stone-300 font-mono leading-relaxed"
                    />
                  ) : (
                    <input
                      type="text"
                      value={scene[key] || ''}
                      onChange={(e) => updateSceneField(key, e.target.value)}
                      className="w-full text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-300 font-mono"
                    />
                  )}
                </div>
              ))}

              {/* Accessories — sourced from config, picker + editable textarea */}
              <div>
                <div className="flex items-center gap-1.5 mb-1">
                  <label className="text-xs font-medium text-stone-400">
                    Accessories
                  </label>
                  {accessoriesList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        // Pre-select accessories that match current text
                        const current = scene.accessories || '';
                        const sel = new Set();
                        accessoriesList.forEach((item, i) => {
                          if (current.includes(item)) sel.add(i);
                        });
                        setAccessorySelection(sel);
                        setAccessoryPickerOpen(true);
                      }}
                      className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 hover:text-stone-700 transition-colors"
                    >
                      Choose
                    </button>
                  )}
                </div>
                <textarea
                  value={scene.accessories || ''}
                  onChange={(e) => updateSceneField('accessories', e.target.value)}
                  rows={2}
                  placeholder="e.g. A white Porsche GT3 is visible through the windows. Assouline travel books sit on the coffee table."
                  className="w-full text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-2 resize-none focus:outline-none focus:ring-1 focus:ring-stone-300 font-mono leading-relaxed"
                />
              </div>

              {/* Signature detail: the one unexpected element (prompts/twists.md) */}
              <div>
                <div className="flex items-center gap-1.5 mb-1">
                  <label className="text-xs font-medium text-stone-400">Signature detail</label>
                  <button
                    type="button"
                    onClick={() => changeTwist('pick')}
                    disabled={!!twistBusy}
                    title="Another one from the library (prompts/twists.md)"
                    className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 hover:text-stone-700 disabled:opacity-50 transition-colors"
                  >
                    {twistBusy === 'pick' ? '…' : '🎲 Shuffle'}
                  </button>
                  <button
                    type="button"
                    onClick={() => changeTwist('invent')}
                    disabled={!!twistBusy}
                    title="Claude writes a new one for this room. If you keep the image, it joins the library."
                    className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 hover:bg-violet-100 disabled:opacity-50 transition-colors"
                  >
                    {twistBusy === 'invent' ? 'Inventing…' : '✨ Invent'}
                  </button>
                  {scene.twist && (
                    <button
                      type="button"
                      onClick={() => { updateSceneField('twist', ''); setTwistInvented(false); }}
                      title="No signature detail on this card"
                      className="text-[10px] text-stone-400 hover:text-stone-600 px-1"
                    >
                      ✕
                    </button>
                  )}
                  {twistInvented && scene.twist && <span className="text-[10px] text-violet-500">invented</span>}
                  {scene.twist?.trim() && (
                    twistSaved?.text === scene.twist
                      ? <span className="ml-auto text-[10px] text-emerald-600">{twistSaved.added ? '✓ Saved to library' : 'Already in library'}</span>
                      : (
                        <button
                          type="button"
                          onClick={saveTwist}
                          disabled={!!twistBusy}
                          title={`Add this line to prompts/twists.md for ${room.style} rooms`}
                          className="ml-auto text-[10px] font-medium px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 hover:text-stone-700 disabled:opacity-50 transition-colors"
                        >
                          {twistBusy === 'save' ? 'Saving…' : 'Save to library'}
                        </button>
                      )
                  )}
                </div>
                <textarea
                  value={scene.twist || ''}
                  onChange={(e) => updateSceneField('twist', e.target.value)}
                  rows={2}
                  placeholder="The one unexpected thing, e.g. A cat sleeps curled in a patch of sunlight on the rug."
                  className="w-full text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg p-2 resize-none focus:outline-none focus:ring-1 focus:ring-stone-300 font-mono leading-relaxed"
                />
              </div>

              {/* Accessories picker modal */}
              {accessoryPickerOpen && (
                <>
                  <div className="fixed inset-0 bg-black/30 z-40" onClick={() => setAccessoryPickerOpen(false)} />
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setAccessoryPickerOpen(false)}>
                    <div
                      className="bg-white rounded-2xl shadow-xl border border-stone-200 w-full max-w-md max-h-[70vh] flex flex-col"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between px-5 py-4 border-b border-stone-100">
                        <h3 className="text-sm font-semibold text-stone-800">Choose Accessories</h3>
                        <button
                          onClick={() => setAccessoryPickerOpen(false)}
                          className="text-stone-400 hover:text-stone-600 transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <div className="overflow-y-auto py-2 flex-1">
                        {accessoriesList.map((item, i) => {
                          const checked = accessorySelection.has(i);
                          return (
                            <button
                              key={i}
                              onClick={() => {
                                const next = new Set(accessorySelection);
                                if (checked) next.delete(i); else next.add(i);
                                setAccessorySelection(next);
                              }}
                              className={`w-full text-left px-5 py-3 text-xs font-mono leading-relaxed transition-colors flex items-start gap-3 ${
                                checked ? 'bg-stone-100' : 'hover:bg-stone-50'
                              }`}
                            >
                              <span className={`mt-0.5 w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center ${
                                checked ? 'bg-stone-800 border-stone-800 text-white' : 'border-stone-300'
                              }`}>
                                {checked && (
                                  <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                  </svg>
                                )}
                              </span>
                              <span className="text-stone-600">{item}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="px-5 py-4 border-t border-stone-100 flex items-center justify-between gap-3">
                        <span className="text-xs text-stone-400">
                          {accessorySelection.size} selected
                        </span>
                        <div className="flex gap-2">
                          <button
                            onClick={() => setAccessoryPickerOpen(false)}
                            className="text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-100 text-stone-500 hover:bg-stone-200 transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => {
                              const selected = accessoriesList.filter((_, i) => accessorySelection.has(i));
                              updateSceneField('accessories', selected.join(' '));
                              setAccessoryPickerOpen(false);
                            }}
                            className="text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-800 text-white hover:bg-stone-700 transition-colors"
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Sync to sheet */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  onClick={syncToSheet}
                  disabled={syncing}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-800 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait transition-colors"
                >
                  {syncing ? 'Syncing…' : 'Sync to Sheet'}
                </button>
                {syncStatus === 'ok' && (
                  <span className="text-xs text-green-600">Saved to sheet</span>
                )}
                {syncStatus?.error && (
                  <span className="text-xs text-red-600 truncate" title={syncStatus.error}>
                    {syncStatus.error}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-2 px-5 py-4">
        <button
          onClick={copyPrompt}
          className="flex-1 text-sm font-medium py-2 rounded-lg border border-stone-300 hover:bg-stone-100 transition-colors"
        >
          {copied ? '✓ Copied' : 'Copy Prompt'}
        </button>
        <button
          onClick={downloadZip}
          disabled={downloading}
          className="flex-1 text-sm font-medium py-2 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait transition-colors"
        >
          {downloading ? 'Packaging...' : 'Download ZIP'}
        </button>
        <div className="relative flex-1 flex">
          <button
            onClick={() => { if (genQueued) { genCancelRef.current?.(); return; } setAutoRedo(autoRedoSetting()); setAspectMenuOpen((o) => !o); }}
            disabled={generating}
            title={genQueued ? 'Waiting for a free Higgsfield slot. Click to cancel.' : 'Choose a format and create an image'}
            className={`flex-1 text-sm font-medium py-2 rounded-lg flex items-center justify-center gap-1 disabled:opacity-50 disabled:cursor-wait transition-colors ${
              genQueued ? 'bg-violet-100 text-violet-700 hover:bg-violet-200' : 'bg-violet-600 text-white hover:bg-violet-500'
            }`}
          >
            {generating
              ? `Creating ${pendingAspect}…`
              : genQueued
                ? `Queued ${pendingAspect} · Cancel`
                : generatedImage ? 'New Image' : 'Create Image'}
            {!generating && !genQueued && (
              <svg className={`w-3.5 h-3.5 transition-transform ${aspectMenuOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            )}
          </button>

          {aspectMenuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setAspectMenuOpen(false)} />
              <div className="absolute right-0 bottom-full mb-2 z-20 w-64 bg-white rounded-xl shadow-lg border border-stone-200 p-1.5">
                {IMAGE_FORMATS.map((f) => (
                  <button
                    key={f.aspect}
                    onClick={() => { setAspectMenuOpen(false); shotPackOn && onShotPack ? createShotPack(f.aspect) : generateImage(f.aspect); }}
                    className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg hover:bg-violet-50 text-left transition-colors"
                  >
                    <span className="w-7 h-9 flex items-center justify-center shrink-0">
                      <span className="block border-2 border-violet-500 rounded-sm" style={{ aspectRatio: f.aspect.replace(':', '/'), height: '100%' }} />
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-medium text-stone-800">{f.label} <span className="text-stone-400 font-normal">{f.aspect.replace(':', '×')}</span></span>
                      <span className="block text-[11px] text-stone-400">{f.hint}</span>
                    </span>
                  </button>
                ))}
                {onShotPack && (
                  <div className="border-t border-stone-100 mt-1.5 pt-2 px-2.5">
                    <label className="flex items-center gap-2 text-sm font-medium text-stone-800 cursor-pointer">
                      <input type="checkbox" checked={shotPackOn} onChange={(e) => setShotPackOn(e.target.checked)} className="accent-violet-600" />
                      Shot pack
                    </label>
                    <p className="text-[11px] text-stone-400 mt-0.5">Three new cards from this room: wide, corner, and close detail. This card stays as it is.</p>
                  </div>
                )}
                <div className="border-t border-stone-100 mt-1.5 pt-2 px-2.5 pb-1">
                  <label className="flex items-center gap-2 text-sm font-medium text-stone-800 cursor-pointer">
                    <input type="checkbox" checked={overlayOn} onChange={(e) => toggleOverlay(e.target.checked)} className="accent-violet-600" />
                    Text overlay
                  </label>
                  <p className="text-[11px] text-stone-400 mt-0.5">Search phrase on the image, 3 to 7 words (e.g. “Warm modern living room idea”). Shows wherever this image is used.</p>
                  {overlayOn && (
                    <div className="mt-1.5 flex gap-1">
                      <input
                        type="text"
                        value={overlayText}
                        onChange={(e) => setOverlayText(e.target.value)}
                        placeholder={overlayDrafting ? 'Drafting…' : 'Headline'}
                        disabled={overlayDrafting}
                        className="flex-1 min-w-0 text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-400"
                      />
                      <button
                        onClick={draftOverlayHeadline}
                        disabled={overlayDrafting}
                        title="Draft a new headline"
                        className="text-xs text-violet-700 border border-violet-200 rounded-md px-2 hover:bg-violet-50 disabled:opacity-50"
                      >
                        ↻
                      </button>
                    </div>
                  )}
                </div>
                <div className="border-t border-stone-100 mt-1.5 pt-2 px-2.5 pb-1">
                  <label className="flex items-center gap-2 text-sm font-medium text-stone-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoRedo}
                      onChange={(e) => { setAutoRedo(e.target.checked); try { localStorage.setItem('autoRedoFailedCheck', e.target.checked ? '1' : '0'); } catch {} }}
                      className="accent-violet-600"
                    />
                    Redo if the check fails
                  </label>
                  <p className="text-[11px] text-stone-400 mt-0.5">Claude checks each image against the product photos and image rules. A failed image is made again once. Applies to every card.</p>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {overlayOn && (
        <p className="px-5 -mt-2 pb-3 text-[11px] text-violet-700">
          Text overlay on: {overlayDrafting ? 'drafting headline…' : overlayText.trim() ? `“${overlayText.trim()}”` : 'headline drafts when you create the image'}
        </p>
      )}

      {/* Post-generate actions */}
      {generatedImage && (
        <div className="px-5 pb-4 flex flex-col gap-2">
          {!isPinterest && (
            <>
              {publishError && (
                <p className="text-xs text-red-600">{publishError}</p>
              )}
              {linkWarning && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{linkWarning}</p>
              )}
              <button
                onClick={publishToStore}
                disabled={publishing || published}
                className={`w-full text-sm font-medium py-2 rounded-lg transition-colors ${
                  published
                    ? 'bg-green-100 text-green-800 cursor-default'
                    : 'bg-green-600 text-white hover:bg-green-500 disabled:opacity-50 disabled:cursor-wait'
                }`}
              >
                {published ? 'Published' : publishing ? 'Publishing...' : 'Publish to Store'}
              </button>
              <div className="border-t border-stone-100 my-1" />
            </>
          )}
          {/* Crop to another format without rendering again */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-stone-500">Crop to</span>
            {IMAGE_FORMATS.filter((f) => f.aspect !== imageAspect).map((f) => (
              <button
                key={f.aspect}
                onClick={() => cropImage(f.aspect)}
                disabled={!!cropping || generating}
                title={cropBase?.aspect === f.aspect
                  ? 'Back to the original render'
                  : `Center-crop the original render to ${f.label} ${f.aspect}. Each crop is cut from the original, never from another crop, and the original stays one click away.`}
                className="text-xs px-2 py-1 rounded-md border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-50"
              >
                {cropping === f.aspect
                  ? 'Cropping…'
                  : cropBase?.aspect === f.aspect
                  ? `Original ${f.label} ${f.aspect}`
                  : `${f.label} ${f.aspect}${cropsMade[f.aspect] ? ' ✓' : ''}`}
              </button>
            ))}
          </div>
          {cropError && <p className="text-xs text-red-600">{cropError}</p>}
          {/* Square images can go back into a product's own gallery */}
          {imageAspect === '1:1' && (() => {
            const galleryProducts = activeProducts.filter((p) => selectedIds.has(p.id));
            const current = galleryStatus[galleryProductId] ?? {};
            return (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-stone-500">Add to a product's image gallery (optional)</label>
                <div className="flex gap-2">
                  <select
                    value={galleryProductId}
                    onChange={(e) => setGalleryProductId(e.target.value)}
                    className="flex-1 min-w-0 text-sm text-stone-700 border border-stone-200 rounded-lg px-2 py-2 bg-white focus:outline-none focus:ring-1 focus:ring-green-400"
                  >
                    <option value="">Choose a product…</option>
                    {galleryProducts.map((p) => (
                      <option key={p.id} value={p.id}>{galleryStatus[p.id]?.adminUrl ? '✓ ' : ''}{p.title}</option>
                    ))}
                  </select>
                  <button
                    onClick={addImageToProduct}
                    disabled={!galleryProductId || current.adding || !!current.adminUrl}
                    className="shrink-0 text-sm font-medium px-3 py-2 rounded-lg bg-green-600 text-white hover:bg-green-500 disabled:opacity-50 transition-colors"
                  >
                    {current.adding ? 'Adding…' : current.adminUrl ? 'Added' : 'Add Image'}
                  </button>
                </div>
                {current.error && <p className="text-xs text-red-600">{current.error}</p>}
                {current.adminUrl && (
                  <a href={current.adminUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-green-700 hover:underline">
                    Added as the last image in the gallery. View in Shopify admin
                  </a>
                )}
              </div>
            );
          })()}
          {/* Save to Downloads */}
          {pinError && (
            <p className="text-xs text-red-600">{pinError}</p>
          )}
          <button
            onClick={() => savePin(generatedImage)}
            disabled={savingPin}
            className={`w-full text-sm font-medium py-2 rounded-lg transition-colors ${
              pinSaved
                ? 'bg-green-100 text-green-800 hover:bg-green-200'
                : 'bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait'
            }`}
          >
            {savingPin ? 'Downloading…' : pinSaved ? 'Downloaded · Download again' : 'Download Image'}
          </button>
          {/* Facebook ad: 4:5 is Meta's preferred feed size */}
          {imageAspect === '4:5' && (fbAdCreated ? (
            <a
              href={fbAdCreated.adsManagerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full text-center text-sm font-medium py-2 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors"
            >
              Paused ad created · Open in Ads Manager
            </a>
          ) : (
            <button
              onClick={openFacebookAd}
              className="w-full text-sm font-medium py-2 rounded-lg bg-[#1877F2] text-white hover:bg-[#166fe5] flex items-center justify-center gap-2 transition-colors"
            >
              <FacebookIcon className="w-4 h-4" />
              Create Facebook Ad
            </button>
          ))}
          {/* Instagram Story: 9:16 is the Story size */}
          {imageAspect === '9:16' && (storyPosted ? (
            <a
              href={storyPosted.permalink || 'https://www.instagram.com/'}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full text-center text-sm font-medium py-2 rounded-lg bg-pink-50 text-pink-800 border border-pink-200 hover:bg-pink-100 transition-colors"
            >
              Posted to Instagram Story · View
            </a>
          ) : (
            <button
              onClick={openInstagramStory}
              className="w-full text-sm font-medium py-2 rounded-lg bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white hover:opacity-90 flex items-center justify-center gap-2 transition-opacity"
            >
              <InstagramIcon className="w-4 h-4" />
              Post Instagram Story
            </button>
          ))}
          {/* Publish to Pinterest */}
          {pinPostError && !['__auth__', '__scope__', '__trial__'].includes(pinPostError) && (
            <p className="text-xs text-red-600">{pinPostError}</p>
          )}
          {/* Trial error — app not approved for production writes */}
          {pinPostError === '__trial__' && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p className="text-xs text-amber-800 font-medium">Pinterest app is in Trial mode</p>
              <p className="text-[10px] text-amber-700">Trial apps can only create pins on the sandbox API. To publish to real boards, submit your app for review in the Pinterest developer dashboard to get Standard access.</p>
              <button onClick={() => setPinPostError(null)} className="text-[10px] text-stone-400 hover:text-stone-600">Dismiss</button>
            </div>
          )}
          {/* Scope error — token works but is read-only */}
          {pinPostError === '__scope__' && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p className="text-xs text-amber-800 font-medium">Token is read-only — missing write permissions</p>
              <p className="text-[10px] text-amber-700">The Pinterest developer dashboard only generates read-only tokens. To publish pins, connect via OAuth in the menu (hamburger → Pinterest → Connect to Pinterest).</p>
              <button onClick={() => setPinPostError(null)} className="text-[10px] text-stone-400 hover:text-stone-600">Dismiss</button>
            </div>
          )}
          {/* Auth error — token expired or missing */}
          {pinTokenPrompt && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 space-y-2">
              <p className="text-xs text-rose-700">{pinPostError === '__auth__' ? 'Token expired — paste a new one or reconnect via OAuth in the menu.' : 'Paste your Pinterest access token to publish.'}</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pinTokenInput}
                  onChange={(e) => { setPinTokenInput(e.target.value); setPinPostError(null); }}
                  placeholder="pina_…"
                  className="flex-1 text-xs text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400 font-mono placeholder:text-stone-400"
                />
                <button
                  onClick={() => saveTokenAndPublish(generatedImage)}
                  disabled={pinTokenSaving || !pinTokenInput.trim()}
                  className="shrink-0 text-xs font-medium px-3 py-2 rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50 transition-colors"
                >
                  {pinTokenSaving ? 'Saving…' : 'Save & Publish'}
                </button>
              </div>
              <button onClick={() => { setPinTokenPrompt(false); setPinPostError(null); }} className="text-[10px] text-stone-400 hover:text-stone-600">Cancel</button>
            </div>
          )}
          {!pinTokenPrompt && pinPostError !== '__scope__' && (
            <button
              onClick={() => publishToPinterest(generatedImage)}
              disabled={pinPosting || !!pinPosted}
              className={`w-full text-sm font-medium py-2 rounded-lg flex items-center justify-center gap-2 transition-colors ${
                pinPosted
                  ? 'bg-green-100 text-green-800 cursor-default'
                  : 'bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50 disabled:cursor-wait'
              }`}
            >
              <PinterestIcon className="w-4 h-4" />
              {pinPosted ? 'Published to Pinterest' : pinPosting ? 'Publishing…' : 'Publish to Pinterest'}
            </button>
          )}
          {pinPosted && (
            <a href={pinPosted.pinUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-rose-600 hover:underline text-center">
              View pin on Pinterest
            </a>
          )}
          {pinPosted?.tagSummary && (
            <p className="text-xs text-stone-500 text-center">{pinPosted.tagSummary}</p>
          )}
          {pinSavedForLater && !pinPosted && (
            <p className="text-xs text-stone-500 text-center">Saved for later. Find it in ☰ → Saved Pins.</p>
          )}
        </div>
      )}

      {storyDraft && (
        <InstagramStoryModal
          draft={storyDraft}
          onClose={() => !storyDraft.busy && setStoryDraft(null)}
          onPost={postInstagramStory}
        />
      )}
      {/* Pin review modal */}
      {fbAd && (
        <FacebookAdModal
          draft={fbAd}
          onChange={setFbAd}
          onClose={() => !fbAd.busy && setFbAd(null)}
          onCreate={createFacebookAd}
        />
      )}
      {pinDraft && (
        <PinReviewModal
          draft={pinDraft}
          onChange={setPinDraft}
          boards={pinterestBoards}
          onBoardsChange={onPinterestBoardsChange}
          busy={pinPosting ? 'posting' : pinSavingForLater ? 'saving' : null}
          error={pinErrorText(pinPostError)}
          onClose={closePinEditor}
          onRedraft={() => openPinEditor(pinDraft.imageUrl, { redraft: true })}
          onPost={() => doPublishPin(pinDraft)}
          onSave={() => savePinForLater(pinDraft)}
          saveLabel="Save for later"
        />
      )}
    </div>
  );
}

// ─── Pin review modal (shared by room cards and the Saved Pins menu) ─────────

function pinDraftDescription(draft) {
  return [draft.body.trim(), draft.hashtags.trim()].filter(Boolean).join('\n\n');
}

/** Human message for a pin post error (codes come from classifyPinError on the server). */
function pinErrorText(code) {
  if (!code) return null;
  if (code === '__trial__') return 'The Pinterest app is in Trial mode and can only post to the sandbox. Save the pin for later until the app is approved.';
  if (code === '__scope__') return 'The Pinterest token is read-only. Reconnect via OAuth (menu → Pinterest), or save the pin for later.';
  if (code === '__auth__') return 'Pinterest is not connected or the session expired. Reconnect in the menu (☰ → Pinterest), or save the pin for later.';
  return code;
}

/** One-line summary of product tagging after a post, or null if nothing was requested. */
function pinTagSummary(tagging) {
  if (!tagging) return null;
  const parts = [];
  if (tagging.tagged?.length) parts.push(`Tagged ${tagging.tagged.length} product${tagging.tagged.length === 1 ? '' : 's'}`);
  if (tagging.notInCatalog?.length) parts.push(`not in your Pinterest catalog: ${tagging.notInCatalog.join(', ')}`);
  if (tagging.ineligible?.length) parts.push(`not taggable: ${tagging.ineligible.map((i) => `${i.title} (${i.reason})`).join(', ')}`);
  if (tagging.error) parts.push(`product tagging failed: ${tagging.error}`);
  return parts.length ? parts.join('; ') + '.' : null;
}

/** Map a failed post response to an error code for pinErrorText. */
function pinErrorCode(data) {
  if (data.trialError) return '__trial__';
  if (data.scopeError) return '__scope__';
  if (data.authError) return '__auth__';
  return data.error ?? 'Pinterest publish failed';
}

function FacebookIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.5c-1.5 0-1.96.93-1.96 1.89v2.26h3.32l-.53 3.5h-2.8V24C19.62 23.1 24 18.1 24 12.07z"/>
    </svg>
  );
}

// Meta feed limits (lib/adCopy.js, prompts/facebook-ad-guide.md)
const AD_PRIMARY_MAX = 125;
const AD_HEADLINE_MAX = 40;
const AD_DESCRIPTION_MAX = 30;
const AD_CTAS = [['SHOP_NOW', 'Shop now'], ['LEARN_MORE', 'Learn more'], ['SEE_MORE', 'See more']];

/** Review Facebook ad copy, pick an ad set, and create the ad paused (POST /api/meta/ad). */
function FacebookAdModal({ draft, onChange, onClose, onCreate }) {
  const set = (key) => (e) => onChange((d) => ({ ...d, [key]: e.target.value }));
  const [meta, setMeta] = useState(null); // /api/meta/status response
  const [adsetId, setAdsetId] = useState(() => {
    try { return localStorage.getItem('fbAdSet') || ''; } catch { return ''; }
  });

  const loadStatus = useCallback(() => {
    fetch('/api/meta/status')
      .then((r) => r.json())
      .then((data) => {
        setMeta(data);
        // Forget a remembered ad set that no longer exists
        setAdsetId((id) => (data.adSets?.some((s) => s.id === id) ? id : data.adSets?.[0]?.id ?? ''));
      })
      .catch((err) => setMeta({ configured: false, missing: [], adSets: [], pages: [], auth: {}, error: err.message }));
  }, []);

  // Recheck when the window regains focus (after finishing Facebook Login in the other tab)
  useEffect(() => {
    loadStatus();
    window.addEventListener('focus', loadStatus);
    return () => window.removeEventListener('focus', loadStatus);
  }, [loadStatus]);

  async function connect() {
    const data = await fetch('/api/meta/auth').then((r) => r.json()).catch((err) => ({ error: err.message }));
    if (data.authUrl) window.open(data.authUrl, '_blank');
    else setMeta((m) => ({ ...m, error: data.error }));
  }

  async function disconnectFacebook() {
    await fetch('/api/meta/disconnect', { method: 'POST' });
    loadStatus();
  }

  async function choosePage(pageId) {
    await fetch('/api/meta/page', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId }) });
    loadStatus();
  }

  const auth = meta?.auth ?? {};

  const counter = (value, max) => (
    <span className={`text-[11px] ${value.length > max ? 'text-red-600 font-medium' : 'text-stone-400'}`}>{value.length}/{max}</span>
  );
  const overLimit = draft.primaryText.length > AD_PRIMARY_MAX || draft.headline.length > AD_HEADLINE_MAX || draft.description.length > AD_DESCRIPTION_MAX;
  const ready = meta?.configured && adsetId && draft.primaryText.trim() && draft.headline.trim() && /^https:\/\//.test(draft.link);
  const blocked = draft.loading || draft.busy || !ready;
  const inputClass = 'w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-blue-400';

  function create() {
    try { localStorage.setItem('fbAdSet', adsetId); } catch {}
    onCreate({ ...draft, adsetId });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto flex flex-col sm:flex-row">
        {/* Feed-style preview */}
        <div className="sm:w-72 shrink-0 bg-stone-100 p-4">
          <div className="bg-white rounded-lg overflow-hidden border border-stone-200 text-[12px]">
            <p className="px-3 py-2 text-stone-800 whitespace-pre-wrap">{draft.primaryText || <span className="text-stone-300">Primary text</span>}</p>
            <img src={draft.imageUrl} alt="Ad image" className="w-full" style={{ aspectRatio: '4/5', objectFit: 'cover' }} />
            <div className="px-3 py-2 bg-stone-50 flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <p className="text-[10px] uppercase text-stone-400">htgtfurniture.com</p>
                <p className="font-semibold text-stone-800 truncate">{draft.headline || 'Headline'}</p>
                {draft.description && <p className="text-stone-500 truncate">{draft.description}</p>}
              </div>
              <span className="shrink-0 bg-stone-200 text-stone-800 font-medium px-2 py-1 rounded">
                {AD_CTAS.find(([v]) => v === draft.cta)?.[1]}
              </span>
            </div>
          </div>
        </div>

        {/* Fields */}
        <div className="flex-1 p-5 space-y-4">
          <h3 className="text-base font-semibold text-stone-800 flex items-center gap-2">
            <FacebookIcon className="w-4 h-4 text-[#1877F2]" />
            Create Facebook ad
          </h3>

          {/* Connection */}
          {meta && !auth.connected && (
            <div className="text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
              <p>{auth.expired ? 'Your Facebook login expired. Connect again.' : 'Connect Facebook to create ads.'}</p>
              {auth.canLogin ? (
                <button onClick={connect} className="text-xs font-medium px-3 py-1.5 rounded-md bg-[#1877F2] text-white hover:bg-[#166fe5]">Connect Facebook</button>
              ) : (
                <p className="text-amber-800">Add META_APP_ID and META_APP_SECRET to .env.local and restart the dev server.</p>
              )}
            </div>
          )}
          {auth.connected && (
            <div className="flex items-center justify-between text-[11px] text-stone-500">
              <span>
                Connected{auth.userName ? ` as ${auth.userName}` : ''}
                {auth.expiresAt ? ` · login good until ${new Date(auth.expiresAt).toLocaleDateString()}` : ''}
              </span>
              {auth.source === 'login' && <button onClick={disconnectFacebook} className="text-stone-400 hover:text-stone-600">Disconnect</button>}
            </div>
          )}
          {auth.connected && meta.pages?.length > 1 && (
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Facebook Page</label>
              <select value={auth.pageId || ''} onChange={(e) => choosePage(e.target.value)} className={`${inputClass} bg-white`}>
                {!auth.pageId && <option value="">Choose the Page ads run as…</option>}
                {meta.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          {auth.connected && meta?.missing?.length > 0 && (
            <p className="text-xs text-amber-700">Still needed: {meta.missing.join(', ')}.</p>
          )}
          {meta?.error && <p className="text-xs text-red-600">Facebook: {meta.error}</p>}
          {draft.loading && <p className="text-xs text-stone-400">Drafting copy from the image…</p>}

          <div>
            <label className="flex justify-between text-xs font-medium text-stone-500 mb-1">Ad set {!meta && <span className="text-stone-400 font-normal">Loading…</span>}</label>
            <select value={adsetId} onChange={(e) => setAdsetId(e.target.value)} disabled={!meta?.adSets?.length} className={`${inputClass} bg-white`}>
              {!meta?.adSets?.length && <option value="">{auth.connected ? 'No ad sets found. Create one in Ads Manager.' : 'Not connected'}</option>}
              {meta?.adSets?.map((s) => (
                <option key={s.id} value={s.id}>{s.campaign} › {s.name}{s.status !== 'ACTIVE' ? ` (${s.status.toLowerCase().replace(/_/g, ' ')})` : ''}</option>
              ))}
            </select>
            <p className="text-[11px] text-stone-400 mt-1">The ad is created paused in this ad set. Budget, targeting, and placements stay as set in Ads Manager.</p>
          </div>

          <div>
            <label className="flex justify-between text-xs font-medium text-stone-500 mb-1">Primary text {counter(draft.primaryText, AD_PRIMARY_MAX)}</label>
            <textarea value={draft.primaryText} onChange={set('primaryText')} rows={3} className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex justify-between text-xs font-medium text-stone-500 mb-1">Headline {counter(draft.headline, AD_HEADLINE_MAX)}</label>
              <input value={draft.headline} onChange={set('headline')} className={inputClass} />
            </div>
            <div>
              <label className="flex justify-between text-xs font-medium text-stone-500 mb-1">Description {counter(draft.description, AD_DESCRIPTION_MAX)}</label>
              <input value={draft.description} onChange={set('description')} className={inputClass} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-500 mb-1">Website</label>
              <input value={draft.link} onChange={set('link')} placeholder="https://htgtfurniture.com/products/…" className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Button</label>
              <select value={draft.cta} onChange={set('cta')} className={`${inputClass} bg-white`}>
                {AD_CTAS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-500 mb-1">Ad name (Ads Manager only)</label>
            <input value={draft.name} onChange={set('name')} className={inputClass} />
          </div>

          {overLimit && <p className="text-xs text-amber-700">Over Meta's recommended length. It still posts, but Facebook cuts it off with "See more".</p>}
          {draft.error && <p className="text-xs text-red-600">{draft.error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} disabled={draft.busy} className="text-sm px-4 py-2 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50">Cancel</button>
            <button
              onClick={create}
              disabled={blocked}
              className="text-sm font-medium px-4 py-2 rounded-lg bg-[#1877F2] text-white hover:bg-[#166fe5] disabled:opacity-50 transition-colors"
            >
              {draft.busy ? 'Creating…' : 'Create paused ad'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function InstagramIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Confirm and post the 9:16 image as an Instagram Story (POST /api/instagram/publish). Shares the Facebook login. */
function InstagramStoryModal({ draft, onClose, onPost }) {
  const [meta, setMeta] = useState(null); // /api/meta/status?instagram=1 response

  const loadStatus = useCallback(() => {
    fetch('/api/meta/status?instagram=1')
      .then((r) => r.json())
      .then(setMeta)
      .catch((err) => setMeta({ auth: {}, pages: [], instagram: null, error: err.message }));
  }, []);

  // Recheck when the window regains focus (after finishing Facebook Login in the other tab)
  useEffect(() => {
    loadStatus();
    window.addEventListener('focus', loadStatus);
    return () => window.removeEventListener('focus', loadStatus);
  }, [loadStatus]);

  async function connect() {
    const data = await fetch('/api/meta/auth').then((r) => r.json()).catch((err) => ({ error: err.message }));
    if (data.authUrl) window.open(data.authUrl, '_blank');
    else setMeta((m) => ({ ...m, error: data.error }));
  }

  async function choosePage(pageId) {
    await fetch('/api/meta/page', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId }) });
    loadStatus();
  }

  const auth = meta?.auth ?? {};
  const ready = !!meta?.instagram;
  const inputClass = 'w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-pink-400';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto flex flex-col sm:flex-row">
        {/* Story-style preview */}
        <div className="sm:w-64 shrink-0 bg-stone-100 p-4">
          <div className="relative rounded-lg overflow-hidden bg-black" style={{ aspectRatio: '9/16' }}>
            <img src={draft.imageUrl} alt="Story image" className="w-full h-full object-cover" />
            {meta?.instagram?.username && (
              <p className="absolute inset-x-0 top-0 p-3 bg-gradient-to-b from-black/60 to-transparent text-white text-[11px] font-semibold">{meta.instagram.username}</p>
            )}
          </div>
          <p className="text-[11px] text-stone-500 mt-2">Posted as an 8 second Story: the image with a slow push in, no sound, and a frosted “link in bio” label centered near the bottom. It's up for 24 hours.</p>
        </div>

        {/* Fields */}
        <div className="flex-1 p-5 space-y-4">
          <h3 className="text-base font-semibold text-stone-800 flex items-center gap-2">
            <InstagramIcon className="w-4 h-4 text-[#E1306C]" />
            Post Instagram Story
          </h3>

          {/* Connection */}
          {meta && !auth.connected && (
            <div className="text-xs text-pink-900 bg-pink-50 border border-pink-200 rounded-lg p-3 space-y-2">
              <p>{auth.expired ? 'Your Facebook login expired. Connect again.' : 'Connect Facebook to post to the Instagram account linked to your Page.'}</p>
              {auth.canLogin ? (
                <button onClick={connect} className="text-xs font-medium px-3 py-1.5 rounded-md bg-[#1877F2] text-white hover:bg-[#166fe5]">Connect Facebook</button>
              ) : (
                <p className="text-amber-800">Add META_APP_ID and META_APP_SECRET to .env.local and restart the dev server.</p>
              )}
            </div>
          )}
          {auth.connected && meta.pages?.length > 1 && (
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Facebook Page</label>
              <select value={auth.pageId || ''} onChange={(e) => choosePage(e.target.value)} className={`${inputClass} bg-white`}>
                {!auth.pageId && <option value="">Choose the Page linked to Instagram…</option>}
                {meta.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          {auth.connected && meta.instagram && (
            <p className="text-[11px] text-stone-500">Posting as {meta.instagram.username ? `@${meta.instagram.username}` : `Instagram account ${meta.instagram.id}`}</p>
          )}
          {auth.connected && !meta.instagram && !meta.error && auth.pageId && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p>No Instagram account found for this Page. Link an Instagram professional account to the Page, or reconnect so the login includes the Instagram permissions.</p>
              <button onClick={connect} className="text-xs font-medium px-3 py-1.5 rounded-md bg-[#1877F2] text-white hover:bg-[#166fe5]">Reconnect Facebook</button>
            </div>
          )}
          {meta?.error && (
            <div className="text-xs text-red-600 space-y-2">
              <p>Instagram: {meta.error}</p>
              {auth.connected && <button onClick={connect} className="text-xs font-medium px-3 py-1.5 rounded-md bg-[#1877F2] text-white hover:bg-[#166fe5]">Reconnect Facebook</button>}
            </div>
          )}
          {!meta && <p className="text-xs text-stone-400">Checking the Instagram connection…</p>}
          <p className="text-xs text-stone-500">Stories have no caption, and Instagram doesn't let apps add link stickers, so the label points people to the link in your bio.</p>

          {draft.error && <p className="text-xs text-red-600">{draft.error}</p>}
          {draft.busy && <p className="text-xs text-stone-500">Making the video and posting. Instagram takes up to a minute to process it…</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} disabled={draft.busy} className="text-sm px-4 py-2 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50">Cancel</button>
            <button
              onClick={() => onPost(draft)}
              disabled={draft.busy || !ready}
              className="text-sm font-medium px-4 py-2 rounded-lg bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {draft.busy ? 'Posting…' : 'Post Story'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PinReviewModal({ draft, onChange, boards = [], onBoardsChange, busy, error, onClose, onRedraft, onPost, onSave, saveLabel }) {
  const set = (key) => (e) => onChange((d) => ({ ...d, [key]: e.target.value }));
  // Reload or add boards without reloading the page (which would lose the cards)
  const [boardBusy, setBoardBusy] = useState(null); // 'refresh' | 'create'
  const [boardError, setBoardError] = useState(null);
  const sameName = (a, b) => a?.trim().toLowerCase() === b?.trim().toLowerCase();
  const suggestedExists = boards.some((b) => sameName(b.name, draft.suggestedBoard));

  async function refreshBoards() {
    setBoardBusy('refresh');
    setBoardError(null);
    try {
      const res = await fetch('/api/pinterest/boards');
      const list = await res.json();
      if (!res.ok) throw new Error(list.error ?? 'Could not load boards');
      onBoardsChange(list);
      // A suggested board made on Pinterest in the meantime gets picked
      const match = !draft.boardId && list.find((b) => sameName(b.name, draft.suggestedBoard));
      if (match) onChange((d) => ({ ...d, boardId: match.id }));
    } catch (err) {
      setBoardError(err.message);
    } finally {
      setBoardBusy(null);
    }
  }

  async function createSuggestedBoard() {
    setBoardBusy('create');
    setBoardError(null);
    try {
      const res = await fetch('/api/pinterest/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: draft.suggestedBoard }),
      });
      const board = await res.json();
      if (!res.ok) throw new Error(board.error ?? 'Could not create the board');
      onBoardsChange([...boards, board].sort((a, b) => a.name.localeCompare(b.name)));
      onChange((d) => ({ ...d, boardId: board.id }));
    } catch (err) {
      setBoardError(err.message);
    } finally {
      setBoardBusy(null);
    }
  }
  const description = pinDraftDescription(draft);
  const overLimit = draft.title.length > PIN_TITLE_MAX || description.length > PIN_DESCRIPTION_MAX || draft.altText.length > PIN_ALT_MAX;
  const blocked = draft.loading || !!busy || overLimit;

  // Which products can be tagged: null while checking, Set of in-catalog IDs, or { error }
  const [catalog, setCatalog] = useState(null);
  const productIds = (draft.products ?? []).map((p) => p.id).join(',');
  useEffect(() => {
    if (!productIds) return;
    let cancelled = false;
    fetch('/api/pinterest/catalog-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: productIds.split(',') }),
    })
      .then((r) => r.json())
      .then((data) => !cancelled && setCatalog(data.error ? { error: data.error } : new Set(data.inCatalog)))
      .catch((err) => !cancelled && setCatalog({ error: err.message }));
    return () => { cancelled = true; };
  }, [productIds]);

  function toggleHashtag(tag) {
    onChange((d) => {
      const tags = d.hashtags.split(/\s+/).filter(Boolean);
      const has = tags.some((t) => t.toLowerCase() === tag.toLowerCase());
      const next = has ? tags.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...tags, tag];
      return { ...d, hashtags: next.join(' ') };
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={() => !busy && onClose()} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto flex flex-col sm:flex-row">
        {/* Image preview */}
        <div className="sm:w-64 shrink-0 bg-stone-100 p-4 flex items-start justify-center">
          <img src={draft.imageUrl} alt={draft.altText || 'Pin image'} className="w-full max-w-[220px] sm:max-w-none rounded-lg" />
        </div>

        {/* Fields */}
        <div className="flex-1 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-stone-800 flex items-center gap-2">
              <PinterestIcon className="w-4 h-4 text-rose-600" />
              Review pin
            </h3>
            {onRedraft && (
              <button onClick={onRedraft} disabled={draft.loading || !!busy} className="text-xs text-rose-600 hover:underline disabled:opacity-50">
                {draft.loading ? 'Drafting…' : 'Redraft copy'}
              </button>
            )}
          </div>

          {draft.error && <p className="text-xs text-red-600">Drafting failed: {draft.error}. You can still write the copy yourself.</p>}

          {draft.warnings?.length > 0 && (
            <ul className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1 list-disc list-inside">
              {draft.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}

          <fieldset disabled={draft.loading || !!busy} className={`space-y-4 ${draft.loading ? 'opacity-50' : ''}`}>
            <PinField label="Title" value={draft.title} max={PIN_TITLE_MAX}>
              <input
                type="text"
                value={draft.title}
                onChange={set('title')}
                className="w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400"
              />
            </PinField>

            <PinField label="Description" value={description} max={PIN_DESCRIPTION_MAX} hint="Counts description + hashtags together">
              <textarea
                value={draft.body}
                onChange={set('body')}
                rows={5}
                className="w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400 resize-y"
              />
            </PinField>

            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1.5">Hashtags</label>
              <input
                type="text"
                value={draft.hashtags}
                onChange={set('hashtags')}
                className="w-full text-sm text-rose-700 font-mono border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400"
              />
              {draft.library?.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2 max-h-24 overflow-y-auto">
                  {draft.library.map((tag) => {
                    const on = draft.hashtags.split(/\s+/).some((t) => t.toLowerCase() === tag.toLowerCase());
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleHashtag(tag)}
                        className={`text-[11px] rounded-full px-2 py-0.5 border transition-colors ${
                          on ? 'bg-rose-600 border-rose-600 text-white' : 'bg-white border-stone-200 text-stone-500 hover:border-rose-300'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1.5">Topic tags</label>
              <textarea
                value={draft.topics ?? ''}
                onChange={set('topics')}
                rows={2}
                className="w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400 resize-y"
              />
              <p className="text-[10px] text-stone-400 mt-1">Pinterest's API can't set topic tags. Add these to the pin in Pinterest after posting.</p>
            </div>

            <PinField label="Alt text" value={draft.altText} max={PIN_ALT_MAX}>
              <textarea
                value={draft.altText}
                onChange={set('altText')}
                rows={2}
                className="w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400 resize-y"
              />
            </PinField>

            {draft.products?.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1.5">Tag products</label>
                <div className="space-y-1">
                  {draft.products.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={p.tag !== false}
                        onChange={(e) => onChange((d) => ({
                          ...d,
                          products: d.products.map((x) => (x.id === p.id ? { ...x, tag: e.target.checked } : x)),
                        }))}
                        className="accent-rose-600"
                      />
                      <span className="truncate">{p.title}</span>
                      {catalog instanceof Set && (catalog.has(p.id)
                        ? <span className="shrink-0 text-[10px] text-emerald-600">In catalog</span>
                        : <span className="shrink-0 text-[10px] text-amber-600">Not in Pinterest catalog, won't tag</span>)}
                    </label>
                  ))}
                </div>
                <p className="text-[10px] text-stone-400 mt-1">
                  {catalog === null ? 'Checking your Pinterest catalog…'
                    : catalog.error ? `Couldn't check the catalog: ${catalog.error}`
                    : 'Tagged after posting, using each product\'s pin from your Pinterest catalog. Products appear there once they are published to the Pinterest sales channel in Shopify and the catalog syncs.'}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-500 mb-1.5">Website</label>
                <input
                  type="url"
                  value={draft.link}
                  onChange={set('link')}
                  placeholder="https://htgtfurniture.com/products/…"
                  className="w-full text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400"
                />
              </div>
              <div>
                <label className="flex items-center justify-between text-xs font-medium text-stone-500 mb-1.5">
                  Board
                  {onBoardsChange && (
                    <button onClick={refreshBoards} disabled={!!boardBusy} className="text-[11px] font-normal text-rose-600 hover:underline disabled:opacity-50">
                      {boardBusy === 'refresh' ? 'Refreshing…' : '↻ Refresh boards'}
                    </button>
                  )}
                </label>
                <select
                  value={draft.boardId}
                  onChange={set('boardId')}
                  className="w-full text-sm text-stone-800 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-rose-400"
                >
                  <option value="">Default board</option>
                  {boards.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                {draft.suggestedBoard && !suggestedExists && (
                  <p className="text-[10px] text-amber-600 mt-1">
                    Suggested board “{draft.suggestedBoard}” isn't on your account yet.
                    {onBoardsChange && (
                      <button onClick={createSuggestedBoard} disabled={!!boardBusy} className="ml-1 font-medium text-rose-600 hover:underline disabled:opacity-50">
                        {boardBusy === 'create' ? 'Creating…' : 'Create it'}
                      </button>
                    )}
                  </p>
                )}
                {boardError && <p className="text-[10px] text-red-600 mt-1">{boardError}</p>}
              </div>
            </div>
          </fieldset>

          {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              onClick={onClose}
              disabled={!!busy}
              className="sm:flex-1 text-sm font-medium py-2 rounded-lg border border-stone-300 hover:bg-stone-100 disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={onSave}
              disabled={blocked}
              className="sm:flex-1 text-sm font-medium py-2 rounded-lg bg-stone-800 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {busy === 'saving' ? 'Saving…' : saveLabel}
            </button>
            <button
              onClick={onPost}
              disabled={blocked || !draft.title.trim()}
              className="sm:flex-1 text-sm font-medium py-2 rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              <PinterestIcon className="w-4 h-4" />
              {busy === 'posting' ? 'Posting…' : 'Post now'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Labeled field with a live character count against Pinterest's limit
// ─── Pin suggestions (☰ → Pin Suggestions) ───────────────────────────────────

function formatPinAge(iso) {
  if (!iso) return 'Never pinned';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return 'Pinned today';
  if (days < 60) return `Pinned ${days}d ago`;
  if (days < 730) return `Pinned ${Math.round(days / 30)} mo ago`;
  return `Pinned ${Math.floor(days / 365)} yr ago`;
}

function PinSuggestionsModal({ state, onClose, onRefresh, onMakeRoom }) {
  const [tab, setTab] = useState('rooms');
  const [typeFilter, setTypeFilter] = useState('');
  const [hideRecent, setHideRecent] = useState(true);
  const { loading, error, data } = state;

  const types = data ? [...new Set(data.products.map((p) => p.productType).filter(Boolean))].sort() : [];
  const recentCutoff = Date.now() - 90 * 86400000;
  const products = (data?.products ?? []).filter((p) =>
    (!typeFilter || p.productType === typeFilter) &&
    (!hideRecent || !p.lastPinnedAt || new Date(p.lastPinnedAt).getTime() < recentCutoff));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">Pin Suggestions</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                In-stock products ranked by time since last pin, stock, sales, and what earns saves and clicks on your Pinterest (last 90 days).
              </p>
            </div>
            <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
          </div>

          {data && (
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-stone-600">
              <span><b className="text-stone-900">{data.summary.neverPinned}</b> of {data.summary.inStock} in-stock products never pinned</span>
              <span><b className="text-stone-900">{data.summary.pinnedLast90}</b> pinned in the last 90 days</span>
              {data.summary.topTypes[0] && (
                <span>Best type: <b className="text-stone-900">{data.summary.topTypes[0].type}</b> ({data.summary.topTypes[0].saves} saves, {data.summary.topTypes[0].clicks} clicks)</span>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {[['rooms', `Suggested rooms${data ? ` (${data.rooms.length})` : ''}`], ['products', 'Products']].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${tab === key ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
              >
                {label}
              </button>
            ))}
            {tab === 'products' && data && (
              <>
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="text-xs text-stone-700 border border-stone-200 rounded-full px-2.5 py-1.5 bg-white"
                >
                  <option value="">All types</option>
                  {types.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
                  <input type="checkbox" checked={hideRecent} onChange={(e) => setHideRecent(e.target.checked)} className="accent-stone-900" />
                  Hide pinned in last 90 days
                </label>
              </>
            )}
            <button onClick={onRefresh} disabled={loading} className="ml-auto text-xs text-stone-500 hover:text-stone-800 disabled:opacity-50">
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-5 py-4 flex-1">
          {loading && !data && (
            <p className="text-sm text-stone-500 py-10 text-center">Reading your pins, Pinterest analytics, and Shopify stock and sales. This takes about 15 seconds.</p>
          )}
          {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
          {data?.warnings?.map((w) => <p key={w} className="text-xs text-amber-700 mb-2">{w}</p>)}

          {data && tab === 'rooms' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.rooms.length === 0 && <p className="text-sm text-stone-400 italic">No rooms could be built from unpinned products.</p>}
              {data.rooms.map((room) => (
                <div key={`${room.style}-${room.combination}-${room.products[0].id}`} className="border border-stone-200 rounded-xl p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-stone-800">{room.style} · {room.combination}</span>
                    <span className="text-[10px] text-stone-400">score {room.score}</span>
                  </div>
                  <div className="flex gap-2">
                    {room.products.map((p) => (
                      <div key={p.id} className="flex-1 min-w-0">
                        {p.thumbnail
                          ? <img src={p.thumbnail} alt={p.title} className="w-full aspect-square object-cover rounded-lg bg-stone-100" />
                          : <div className="w-full aspect-square rounded-lg bg-stone-100" />}
                        <p className="text-[10px] text-stone-600 mt-1 line-clamp-2">{p.title}</p>
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={() => onMakeRoom(room.products)}
                    className="text-xs font-medium py-2 rounded-lg bg-violet-600 text-white hover:bg-violet-500 transition-colors"
                  >
                    Make this room
                  </button>
                </div>
              ))}
            </div>
          )}

          {data && tab === 'products' && (
            <div className="divide-y divide-stone-100">
              {products.length === 0 && <p className="text-sm text-stone-400 italic py-4">No products match.</p>}
              {products.map((p) => (
                <div key={p.id} className="flex items-center gap-3 py-2.5">
                  {p.thumbnail
                    ? <img src={p.thumbnail} alt={p.title} className="w-12 h-12 object-cover rounded-md bg-stone-100 shrink-0" />
                    : <div className="w-12 h-12 rounded-md bg-stone-100 shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-stone-800 truncate">{p.title}</p>
                    <p className="text-[11px] text-stone-500 truncate">
                      {p.productType || 'No type'} · {formatPinAge(p.lastPinnedAt)}{p.pinCount > 1 ? ` (${p.pinCount} pins)` : ''}
                    </p>
                    <p className="text-[11px] text-stone-400 truncate">{p.reasons.filter((r) => !r.startsWith('Never pinned') && !r.startsWith('Last pinned')).join(' · ')}</p>
                  </div>
                  <span className="text-xs font-medium text-stone-500 w-8 text-right shrink-0" title="Suggestion score (0–100)">{p.score}</span>
                  <button
                    onClick={() => onMakeRoom([p])}
                    disabled={!p.roomReady}
                    title={p.roomReady ? 'Generate rooms featuring this product' : 'Needs a design style (custom.design_style) before it can be used in rooms'}
                    className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:bg-stone-200 disabled:text-stone-500 transition-colors"
                  >
                    {p.roomReady ? 'Make a room' : 'No style'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Add scene from a photo (☰ → Add Scene) ──────────────────────────────────
// Ported from htgtprompts2026's /add-room: Claude reads a room photo into scene sheet
// columns (/api/scenes/analyze), you edit them, and /api/scenes/add appends the row.

const ADD_SCENE_FIELDS = [
  ['room_name', 'Scene name', 1],
  ['room_details', 'Room details', 3],
  ['furniture_types', 'Furniture types', 1],
  ['materials', 'Materials', 2],
  ['lighting', 'Lighting', 2],
  ['camera', 'Camera', 1],
  ['color_grade', 'Color grade', 1],
  ['negative_styling_rules', 'Avoid', 2],
  ['hero_object_placement_logic', 'Layout', 6],
  ['realism_constraints', 'Realism', 2],
];

// Re-encode as a JPEG no larger than 1536px, so the request stays small and the format is
// one Claude accepts. Resolves null when the browser can't decode the file (e.g. HEIC in Chrome).
function resizeImageDataUrl(dataUrl, maxDim = 1536) {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function TagPicker({ label, options, value, onChange }) {
  const selected = value.split(',').map((t) => t.trim()).filter(Boolean);
  const has = (o) => selected.some((t) => t.toLowerCase() === o.toLowerCase());
  const toggle = (o) => onChange((has(o) ? selected.filter((t) => t.toLowerCase() !== o.toLowerCase()) : [...selected, o]).join(', '));
  return (
    <div>
      <p className="text-xs font-medium text-stone-500 mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            onClick={() => toggle(o)}
            className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${has(o) ? 'bg-stone-900 text-white border-stone-900' : 'bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100'}`}
          >
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Image rules (☰ → Image Rules) ────────────────────────────────────────────

function ImageRulesModal({ onClose }) {
  const [rules, setRules] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState({ text: '', when: '' });

  async function call(body) {
    setError(null);
    try {
      const res = body
        ? await fetch('/api/image-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch('/api/image-rules');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Request failed');
      setRules(data.rules);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  }

  useEffect(() => { call(); }, []);

  async function add() {
    const ok = await call({ action: 'add', text: draft.text, when: draft.when.split(',').map((w) => w.trim()).filter(Boolean) });
    if (ok) setDraft({ text: '', when: '' });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Image Rules</h2>
            <p className="text-xs text-stone-500 mt-0.5">Standing instructions added to every image prompt at render time, mostly learned from rejected images. A rule with trigger words only applies when the prompt mentions one of them. Stored in prompts/image-rules.md.</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1 flex flex-col gap-4">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!rules && !error && <p className="text-sm text-stone-400">Loading…</p>}
          {rules && (
            <div className="divide-y divide-stone-100">
              {rules.length === 0 && <p className="text-sm text-stone-400 italic">No rules yet. Reject an image and choose “Reject and suggest a rule”.</p>}
              {rules.map((r) => (
                <div key={r.text} className="flex items-start gap-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-stone-800">{r.text}</p>
                    <p className="text-[11px] text-stone-400 mt-0.5">{r.when.length ? `When the prompt mentions: ${r.when.join(', ')}` : 'Every prompt'}</p>
                  </div>
                  <button
                    onClick={() => call({ action: 'delete', text: r.text })}
                    className="shrink-0 text-xs text-stone-400 hover:text-red-600"
                    title="Delete this rule"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="border-t border-stone-100 pt-3 flex flex-col gap-2">
            <p className="text-xs font-medium text-stone-600">Add a rule</p>
            <textarea
              value={draft.text}
              onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
              rows={2}
              placeholder="e.g. Mirrors hang level and centered over the console."
              className="text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-violet-300"
            />
            <div className="flex gap-2">
              <input
                value={draft.when}
                onChange={(e) => setDraft((d) => ({ ...d, when: e.target.value }))}
                placeholder="Trigger words, comma separated (blank = always)"
                className="flex-1 text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-300"
              />
              <button
                onClick={add}
                disabled={!draft.text.trim()}
                className="text-sm font-medium px-4 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Story video (☰ → Story Video) ──────────────────────────────────────────
// Mirrors STORY_MAX_SECONDS and the crossfade length in lib/storyVideo.js
const STORY_MAX_SECONDS = 60;
const STORY_FADE = 0.6;
const storyLength = (count, seconds) => count * seconds - Math.max(0, count - 1) * STORY_FADE;

/** Pick past renders, stitch them into one Story video (POST /api/stories/video), download or post it. */
/** ☰ → Pin Analytics: every pin on the account with its 90 day and lifetime metrics (lib/pinAnalytics.js). */
const PA_COLUMNS = [
  { key: 'thumb', label: '', sort: null },
  { key: 'title', label: 'Pin', sort: (r) => (r.title || r.description).toLowerCase() },
  { key: 'linkPath', label: 'Link path', sort: (r) => r.linkPath },
  { key: 'board', label: 'Board', sort: (r) => r.board },
  { key: 'created', label: 'Created', sort: (r) => r.created },
  { key: 'ageDays', label: 'Age', sort: (r) => r.ageDays },
  { key: 'type', label: 'Type', sort: (r) => r.type },
  { key: 'product', label: 'Product', sort: (r) => r.product },
  { key: 'saved', label: 'Saved', sort: (r) => r.saved },
  { key: 'aiDisclosure', label: 'AI', sort: (r) => r.aiDisclosure },
  { key: 'app', label: 'App', sort: (r) => r.app },
  { key: 'i90', label: '90d impr.', sort: (r) => r.m90?.impression, num: true },
  { key: 'c90', label: '90d pin clicks', sort: (r) => r.m90?.pin_click, num: true },
  { key: 'o90', label: '90d outbound', sort: (r) => r.m90?.outbound_click, num: true },
  { key: 's90', label: '90d saves', sort: (r) => r.m90?.save, num: true },
  { key: 'iL', label: 'Life impr.', sort: (r) => r.life?.impression, num: true },
  { key: 'cL', label: 'Life pin clicks', sort: (r) => r.life?.pin_click, num: true },
  { key: 'oL', label: 'Life outbound', sort: (r) => r.life?.outbound_click, num: true },
  { key: 'tooNew', label: 'Too new', sort: (r) => r.tooNew },
];

function PinAnalyticsModal({ onClose }) {
  const [cache, setCache] = useState(undefined); // undefined loading, null never pulled
  const [status, setStatus] = useState(null); // { running, progress, error }
  const [error, setError] = useState(null);
  const [sort, setSort] = useState({ key: 'created', dir: -1 });
  const [f, setF] = useState({ zero90: false, board: '', product: '', origin: '', app: '', from: '', to: '' });

  const load = useCallback(async () => {
    try {
      const d = await (await fetch('/api/pinterest/analytics')).json();
      setCache(d.cache);
      setStatus(d.status);
    } catch (err) {
      setError(err.message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Poll while a pull runs, then reload the cache
  useEffect(() => {
    if (!status?.running) return;
    const t = setInterval(async () => {
      const d = await (await fetch('/api/pinterest/analytics?status=1')).json().catch(() => null);
      if (!d) return;
      setStatus(d.status);
      if (!d.status.running) load();
    }, 1500);
    return () => clearInterval(t);
  }, [status?.running, load]);

  async function refresh() {
    setError(null);
    const d = await (await fetch('/api/pinterest/analytics', { method: 'POST' })).json();
    setStatus(d.status);
  }

  const rows = cache?.rows ?? [];
  const boards = [...new Set(rows.map((r) => r.board).filter(Boolean))].sort();
  const shown = rows.filter((r) =>
    (!f.zero90 || r.m90?.impression === 0) &&
    (!f.board || r.board === f.board) &&
    (!f.product || r.product === (f.product === 'yes')) &&
    (!f.origin || r.saved === (f.origin === 'saved')) &&
    (!f.app || r.app === (f.app === 'yes')) &&
    (!f.from || r.created.slice(0, 10) >= f.from) &&
    (!f.to || r.created.slice(0, 10) <= f.to));
  const col = PA_COLUMNS.find((c) => c.key === sort.key);
  const sorted = [...shown].sort((a, b) => {
    const x = col.sort(a), y = col.sort(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; // blanks (no data) last either way
    if (y == null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  });

  // Summary: zero impressions out of pins that have metrics; null metrics are "no data"
  const stat = (list) => {
    const has90 = list.filter((r) => r.m90);
    const hasLife = list.filter((r) => r.life);
    const z90 = has90.filter((r) => r.m90.impression === 0).length;
    const zL = hasLife.filter((r) => r.life.impression === 0).length;
    const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '–');
    return { total: list.length, z90, z90p: pct(z90, has90.length), zL, zLp: pct(zL, hasLife.length), noData: list.length - has90.length };
  };
  const groups = [
    ['All pins', rows],
    ['Product pins', rows.filter((r) => r.product)],
    ['Not product', rows.filter((r) => !r.product)],
    ['Created', rows.filter((r) => !r.saved)],
    ['Saved (repins)', rows.filter((r) => r.saved)],
  ];

  const num = (v) => (v == null ? '' : v.toLocaleString());
  const cell = (r, key) => {
    switch (key) {
      case 'thumb': return r.thumbnail ? <img src={r.thumbnail} alt="" className="w-10 h-10 object-cover rounded" loading="lazy" /> : null;
      case 'title': return (
        <div className="max-w-xs">
          <a href={r.pinUrl} target="_blank" rel="noreferrer" className="text-stone-800 hover:underline line-clamp-1">{r.title || '(untitled)'}</a>
          <p className="text-stone-400 line-clamp-1" title={r.description}>{r.description}</p>
        </div>
      );
      case 'linkPath': return r.link ? <a href={r.link} target="_blank" rel="noreferrer" className="hover:underline break-all" title={r.link}>{r.linkPath || r.link}</a> : '';
      case 'created': return r.created.slice(0, 10);
      case 'product': case 'saved': case 'app': case 'tooNew': return r[key] ? '✓' : '';
      case 'i90': return num(r.m90?.impression);
      case 'c90': return num(r.m90?.pin_click);
      case 'o90': return num(r.m90?.outbound_click);
      case 's90': return num(r.m90?.save);
      case 'iL': return num(r.life?.impression);
      case 'cL': return num(r.life?.pin_click);
      case 'oL': return num(r.life?.outbound_click);
      default: return r[key] ?? '';
    }
  };
  const sel = 'text-xs border border-stone-200 rounded-lg px-2 py-1 bg-white';
  const btn = 'text-xs px-3 py-1.5 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-50 disabled:opacity-50';
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-[96rem] max-h-[92vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Pin Analytics</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Every pin on the account with its 90 day and lifetime numbers from Pinterest (read only). Blank means Pinterest has no data for that pin, not zero.
              {cache && <> Pulled {new Date(cache.fetched_at).toLocaleString()} · {cache.pinCount} pins.</>}
            </p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>

        <div className="px-5 py-3 border-b border-stone-100 flex flex-wrap items-center gap-2">
          <button onClick={refresh} disabled={status?.running} className={btn}>
            {status?.running ? `${status.progress?.stage ?? 'Working'}… ${status.progress?.pins ? `${status.progress.pins} pins` : ''}` : '↻ Refresh from Pinterest'}
          </button>
          <a href="/api/pinterest/analytics?format=csv" className={`${btn} ${cache ? '' : 'pointer-events-none opacity-50'}`}>Export CSV</a>
          <span className="w-px h-5 bg-stone-200 mx-1" />
          <label className="flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
            <input type="checkbox" checked={f.zero90} onChange={(e) => set('zero90', e.target.checked)} className="rounded border-stone-300" />
            Zero 90d impressions
          </label>
          <select value={f.board} onChange={(e) => set('board', e.target.value)} className={sel}>
            <option value="">All boards</option>
            {boards.map((b) => <option key={b}>{b}</option>)}
          </select>
          <select value={f.product} onChange={(e) => set('product', e.target.value)} className={sel}>
            <option value="">Product + not</option><option value="yes">Product pins</option><option value="no">Not product</option>
          </select>
          <select value={f.origin} onChange={(e) => set('origin', e.target.value)} className={sel}>
            <option value="">Saved + created</option><option value="created">Created</option><option value="saved">Saved (repins)</option>
          </select>
          <select value={f.app} onChange={(e) => set('app', e.target.value)} className={sel}>
            <option value="">Any poster</option><option value="yes">Posted by this app</option><option value="no">Not from the app</option>
          </select>
          <input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} className={sel} title="Created from" />
          <span className="text-xs text-stone-400">to</span>
          <input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} className={sel} title="Created to" />
          <span className="text-xs text-stone-400 ml-auto">{cache ? `${sorted.length} of ${rows.length}` : ''}</span>
        </div>
        {(error || status?.error || status?.progress?.note) && (
          <p className={`px-5 pt-2 text-xs ${error || status?.error ? 'text-red-600' : 'text-amber-700'}`}>{error || status?.error || status?.progress?.note}</p>
        )}

        {cache && (
          <div className="px-5 pt-3 grid grid-cols-2 md:grid-cols-5 gap-2">
            {groups.map(([label, list]) => {
              const st = stat(list);
              return (
                <div key={label} className="rounded-lg border border-stone-200 px-3 py-2">
                  <p className="text-[11px] text-stone-500">{label}</p>
                  <p className="text-lg font-semibold text-stone-900 tabular-nums">{st.total}</p>
                  <p className="text-[11px] text-stone-600 tabular-nums">0 impr. 90d: {st.z90} ({st.z90p})</p>
                  <p className="text-[11px] text-stone-600 tabular-nums">0 impr. lifetime: {st.zL} ({st.zLp})</p>
                  {st.noData > 0 && <p className="text-[11px] text-stone-400 tabular-nums">{st.noData} with no data</p>}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto px-5 py-3">
          {cache === undefined && <p className="text-sm text-stone-400">Loading…</p>}
          {cache === null && !status?.running && <p className="text-sm text-stone-500">Nothing pulled yet. Click Refresh from Pinterest.</p>}
          {cache && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="text-left text-stone-400">
                  {PA_COLUMNS.map((c) => (
                    <th key={c.key} className={`py-1 pr-3 font-medium whitespace-nowrap ${c.num ? 'text-right' : ''}`}>
                      {c.sort ? (
                        <button onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : c.num ? -1 : 1 }))} className="hover:text-stone-700">
                          {c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                        </button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id} className="border-t border-stone-100 align-top">
                    {PA_COLUMNS.map((c) => (
                      <td key={c.key} className={`py-1 pr-3 ${c.num ? 'text-right tabular-nums' : 'text-stone-600'}`}>{cell(r, c.key)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/** ☰ → Pin Log: every pin by board and date with what was posted, for pasting into a sheet or a chat. */
function PinLogModal({ onClose }) {
  const [data, setData] = useState(null); // { rows, warning }
  const [error, setError] = useState(null);
  const [all, setAll] = useState(false); // also pins made on Pinterest itself
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    fetch(`/api/pinterest/log${all ? '?all=1' : ''}`)
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : setData(d)))
      .catch((err) => setError(err.message));
  }, [all]);
  useEffect(load, [load]);

  async function copyTsv() {
    try {
      const text = await (await fetch(`/api/pinterest/log?format=tsv${all ? '&all=1' : ''}`)).text();
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setError(err.message);
    }
  }

  async function refreshMetrics() {
    setRefreshing(true);
    setRefreshNote(null);
    try {
      const r = await (await fetch('/api/pinterest/log', { method: 'POST' })).json();
      setRefreshNote(r.error && !r.refreshed
        ? r.error
        : `Updated ${r.refreshed} pins${r.remaining ? `, ${r.remaining} left (click again${r.error ? ' in an hour, rate limited' : ''})` : ''}`);
      load();
    } catch (err) {
      setRefreshNote(err.message);
    } finally {
      setRefreshing(false);
    }
  }

  const rows = data?.rows ?? [];
  const boards = [];
  for (const r of rows) {
    const last = boards[boards.length - 1];
    if (last?.name === r.board) last.rows.push(r);
    else boards.push({ name: r.board, rows: [r] });
  }
  const btn = 'text-xs px-3 py-1.5 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-50 disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-6xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Pin Log</h2>
            <p className="text-xs text-stone-500 mt-0.5">Every pin by board and date: the copy, link, pattern, how the render was made, and its latest numbers. No images. Copy it to paste into a spreadsheet or a chat.</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>

        <div className="px-5 py-3 border-b border-stone-100 flex flex-wrap items-center gap-2">
          <button onClick={copyTsv} disabled={!rows.length} className={btn}>{copied ? '✓ Copied' : 'Copy for spreadsheet'}</button>
          <a href={`/api/pinterest/log?format=csv${all ? '&all=1' : ''}`} className={btn}>Download CSV</a>
          <button onClick={refreshMetrics} disabled={refreshing} className={btn}>{refreshing ? 'Updating numbers…' : '↻ Update numbers'}</button>
          <label className="flex items-center gap-1.5 text-xs text-stone-600 ml-2 cursor-pointer">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="rounded border-stone-300" />
            Include pins made on Pinterest
          </label>
          <span className="text-xs text-stone-400 ml-auto">{data ? `${rows.length} pins · ${boards.length} boards` : ''}</span>
        </div>
        {(refreshNote || data?.warning) && (
          <p className="px-5 pt-2 text-xs text-amber-700">{[refreshNote, data?.warning].filter(Boolean).join(' · ')}</p>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!data && !error && <p className="text-sm text-stone-400">Loading pins…</p>}
          {boards.map((b) => (
            <div key={b.name || '(no board)'} className="mb-5">
              <h3 className="text-sm font-semibold text-stone-800 mb-1">{b.name || '(no board)'} <span className="font-normal text-stone-400">· {b.rows.length}</span></h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-stone-400">
                    <th className="py-1 pr-3 font-medium whitespace-nowrap">Date</th>
                    <th className="py-1 pr-3 font-medium">Title</th>
                    <th className="py-1 pr-3 font-medium">Pattern</th>
                    <th className="py-1 pr-3 font-medium">Style</th>
                    <th className="py-1 pr-3 font-medium whitespace-nowrap">⚡</th>
                    <th className="py-1 pr-3 font-medium text-right">Impr.</th>
                    <th className="py-1 pr-3 font-medium text-right">Saves</th>
                    <th className="py-1 font-medium text-right">Clicks</th>
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r) => (
                    <tr key={r.pinId} className="border-t border-stone-100 align-top">
                      <td className="py-1 pr-3 text-stone-500 whitespace-nowrap">{r.date}</td>
                      <td className="py-1 pr-3"><a href={r.pinUrl} target="_blank" rel="noreferrer" className="text-stone-800 hover:underline">{r.title || '(untitled)'}</a>{r.source !== 'app' && <span className="ml-1 text-stone-400">· Pinterest</span>}</td>
                      <td className="py-1 pr-3 text-stone-500">{r.pattern}</td>
                      <td className="py-1 pr-3 text-stone-500">{r.style}</td>
                      <td className="py-1 pr-3 text-stone-500" title={r.surreal || undefined}>{r.scrollStop === 'yes' ? '⚡' : ''}{r.surreal ? '🪐' : ''}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.impressions}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.saves}</td>
                      <td className="py-1 text-right tabular-nums">{r.clicks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function StoryVideoModal({ onClose }) {
  const [all, setAll] = useState(null); // renders from GET /api/stories/video
  const [error, setError] = useState(null);
  const [cropped, setCropped] = useState(true); // also offer 2:3 and 4:5 renders, center-cropped
  const [keptOnly, setKeptOnly] = useState(false);
  const [style, setStyle] = useState('');
  const [seconds, setSeconds] = useState(3);
  const [picked, setPicked] = useState([]); // render ids, in video order
  const [video, setVideo] = useState(null); // { id, url, duration }
  const [making, setMaking] = useState(false);
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState(null); // { permalink }

  useEffect(() => {
    fetch('/api/stories/video')
      .then((r) => r.json())
      .then((data) => (data.error ? setError(data.error) : setAll(data.renders)))
      .catch((err) => setError(err.message));
  }, []);

  const byId = new Map((all ?? []).map((r) => [r.id, r]));
  const styles = [...new Set((all ?? []).map((r) => r.style).filter(Boolean))].sort();
  const shown = (all ?? []).filter((r) =>
    (cropped || r.aspect === '9:16') && (!keptOnly || r.rating === 'keep') && (!style || r.style === style));
  const maxImages = Math.max(1, Math.floor((STORY_MAX_SECONDS - STORY_FADE) / (seconds - STORY_FADE)));
  const length = storyLength(picked.length, seconds);
  const tooLong = picked.length > maxImages;

  // Any change to the picks or timing makes the last video stale
  const change = (fn) => { fn(); setVideo(null); setPosted(null); setError(null); };
  const toggle = (id) => change(() => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])));
  const move = (i, d) => change(() => setPicked((p) => {
    const next = [...p];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    return next;
  }));

  async function make() {
    setMaking(true);
    setError(null);
    try {
      const res = await fetch('/api/stories/video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: picked, seconds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Making the video failed');
      setVideo(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setMaking(false);
    }
  }

  async function post() {
    setPosting(true);
    setError(null);
    try {
      const res = await fetch('/api/instagram/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: video.id }),
      });
      const data = await res.json();
      if (res.status === 409) { setPosted({ permalink: data.permalink }); return; }
      if (!res.ok) throw new Error(data.error ?? 'Posting the Story failed');
      setPosted(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setPosting(false);
    }
  }

  const chip = (on) => `text-xs px-2.5 py-1 rounded-full border transition-colors ${on ? 'bg-stone-900 border-stone-900 text-white' : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={() => !making && !posting && onClose()} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Story Video</h2>
            <p className="text-xs text-stone-500 mt-0.5">Pick past renders in the order you want them. Each gets a slow zoom, they crossfade, and the video carries the “link in bio” label like every Story. Up to {STORY_MAX_SECONDS} seconds.</p>
          </div>
          <button onClick={onClose} disabled={making || posting} className="text-stone-400 hover:text-stone-700 disabled:opacity-50" aria-label="Close">✕</button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Picker */}
          <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => setCropped(false)} className={chip(!cropped)}>9:16 only</button>
              <button onClick={() => setCropped(true)} className={chip(cropped)}>Also 2:3 and 4:5, cropped</button>
              <button onClick={() => setKeptOnly((k) => !k)} className={chip(keptOnly)}>👍 Kept only</button>
              <select value={style} onChange={(e) => setStyle(e.target.value)} className="text-xs text-stone-700 border border-stone-200 rounded-full px-2.5 py-1 bg-white">
                <option value="">All styles</option>
                {styles.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {!all && !error && <p className="text-sm text-stone-400">Loading renders…</p>}
            {all && !shown.length && <p className="text-sm text-stone-400">No renders match. Make some 9:16 images, or include the cropped 2:3 and 4:5 ones.</p>}
            <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2">
              {shown.map((r) => {
                const n = picked.indexOf(r.id) + 1;
                return (
                  <button
                    key={r.id}
                    onClick={() => toggle(r.id)}
                    className={`relative rounded-lg overflow-hidden bg-stone-100 border-2 text-left ${n ? 'border-pink-500' : 'border-transparent hover:border-stone-300'}`}
                    style={{ aspectRatio: '9/16' }}
                    title={[r.style, r.roomType || r.combinationName, r.aspect].filter(Boolean).join(' · ')}
                  >
                    <img src={`/api/stories/video?thumb=${r.id}`} alt="" loading="lazy" className="w-full h-full object-cover" />
                    {n > 0 && <span className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-pink-500 text-white text-xs font-semibold flex items-center justify-center">{n}</span>}
                    <span className="absolute bottom-0 inset-x-0 px-1.5 py-1 bg-gradient-to-t from-black/70 to-transparent text-[10px] text-white truncate">
                      {r.rating === 'keep' && '👍 '}{r.checkFailed && '⚠ '}{r.style}{r.aspect !== '9:16' && ` · ${r.aspect}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Order + result */}
          <div className="md:w-80 shrink-0 border-t md:border-t-0 md:border-l border-stone-100 overflow-y-auto px-5 py-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-stone-500">Seconds per image</label>
              <select value={seconds} onChange={(e) => change(() => setSeconds(Number(e.target.value)))} className="text-xs border border-stone-200 rounded-lg px-2 py-1 bg-white">
                {[2, 3, 4, 5].map((s) => <option key={s} value={s}>{s}s</option>)}
              </select>
            </div>
            <p className={`text-xs ${tooLong ? 'text-red-600' : 'text-stone-500'}`}>
              {picked.length ? `${picked.length} image${picked.length === 1 ? '' : 's'} · ${length.toFixed(1)}s` : 'Click images to add them.'}
              {tooLong && ` · at ${seconds}s each a Story fits ${maxImages}`}
            </p>
            {picked.length > 0 && (
              <ol className="flex flex-col gap-1.5">
                {picked.map((id, i) => {
                  const r = byId.get(id);
                  return (
                    <li key={id} className="flex items-center gap-2 text-xs text-stone-700">
                      <span className="w-4 text-stone-400 text-right">{i + 1}</span>
                      <img src={`/api/stories/video?thumb=${id}`} alt="" className="w-7 h-12 object-cover rounded" />
                      <span className="flex-1 min-w-0 truncate">{r ? [r.style, r.roomType || r.combinationName].filter(Boolean).join(' · ') : id}</span>
                      <button onClick={() => move(i, -1)} disabled={i === 0} className="px-1 text-stone-400 hover:text-stone-800 disabled:opacity-30" aria-label="Earlier">↑</button>
                      <button onClick={() => move(i, 1)} disabled={i === picked.length - 1} className="px-1 text-stone-400 hover:text-stone-800 disabled:opacity-30" aria-label="Later">↓</button>
                      <button onClick={() => toggle(id)} className="px-1 text-stone-400 hover:text-red-600" aria-label="Remove">✕</button>
                    </li>
                  );
                })}
              </ol>
            )}
            <button
              onClick={make}
              disabled={!picked.length || tooLong || making}
              className="w-full text-sm font-medium py-2 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 transition-colors"
            >
              {making ? 'Making the video…' : video ? 'Make it again' : 'Make video'}
            </button>
            {error && <p className="text-xs text-red-600">{error}</p>}
            {video && (
              <div className="flex flex-col gap-2">
                <video src={video.url} controls autoPlay loop muted playsInline className="w-full rounded-lg bg-black" style={{ aspectRatio: '9/16' }} />
                <a href={`${video.url}&download=1`} className="w-full text-center text-sm font-medium py-2 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-50">Download video</a>
                {posted ? (
                  <a href={posted.permalink || 'https://www.instagram.com/'} target="_blank" rel="noopener noreferrer" className="w-full text-center text-sm font-medium py-2 rounded-lg bg-pink-50 text-pink-800 border border-pink-200 hover:bg-pink-100">
                    Posted to Instagram Story · View
                  </a>
                ) : (
                  <button
                    onClick={post}
                    disabled={posting}
                    className="w-full text-sm font-medium py-2 rounded-lg bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-2 transition-opacity"
                  >
                    <InstagramIcon className="w-4 h-4" />
                    {posting ? 'Posting… (up to a minute)' : 'Post Instagram Story'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Info tip: the ⓘ next to each mode, explaining how it works on hover/tap ──

function InfoTip({ title, children }) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const ref = useRef(null);

  function show() {
    const r = ref.current?.getBoundingClientRect();
    setAlignRight(!!r && r.left + 300 > window.innerWidth - 16); // flip near the right edge
    setOpen(true);
  }

  return (
    <span ref={ref} className="relative inline-flex" onMouseEnter={show} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        onFocus={show}
        onBlur={() => setOpen(false)}
        // Inside a <label> a click would also toggle the checkbox
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); open ? setOpen(false) : show(); }}
        className="w-3.5 h-3.5 rounded-full border border-stone-300 text-[9px] leading-none font-semibold text-stone-400 hover:text-stone-700 hover:border-stone-500 flex items-center justify-center"
        aria-label={`How ${title} works`}
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute top-full mt-2 z-40 w-72 whitespace-normal text-left rounded-xl border border-stone-200 bg-white shadow-lg p-3 text-[11px] leading-relaxed text-stone-600 font-normal normal-case tracking-normal ${alignRight ? 'right-0' : '-left-2'}`}
        >
          <span className="block text-xs font-semibold text-stone-900 mb-1">{title}</span>
          {children}
        </span>
      )}
    </span>
  );
}

const TipLine = ({ children }) => <span className="block mt-1 pl-2.5 -indent-2.5">· {children}</span>;

// ─── Surreal sets (☰ → Surreal Sets) ─────────────────────────────────────────

const EMPTY_SET = { name: '', styles: [], setting: '', region: '', placement: '', life: '', lighting: '', color_grade: '', camera: '', materials: '' };

function SurrealSetsModal({ onClose, onTrySet }) {
  const [lib, setLib] = useState(null); // { sets, standings, ideas, fields, styles }
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(null); // the set being written or edited, null when the form is closed
  const [editing, setEditing] = useState(null); // name of the set being edited, so a rename replaces it
  const [photo, setPhoto] = useState(null); // { dataUrl, base64 }
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState(null); // name of the expanded set in the list
  const [ideaId, setIdeaId] = useState(null); // the idea being edited in the form, added on save
  const [showRetired, setShowRetired] = useState(false);

  async function call(body) {
    setError(null);
    try {
      const res = body
        ? await fetch('/api/surreal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch('/api/surreal');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Request failed');
      if (data.sets) setLib((l) => ({ ...l, ...data }));
      return data;
    } catch (err) {
      setError(err.message);
      return null;
    }
  }

  useEffect(() => { call(); }, []);

  // While Claude researches the day's ideas, poll for them
  const researching = !!lib?.ideas?.running;
  useEffect(() => {
    if (!researching) return;
    const t = setInterval(async () => {
      try {
        const data = await (await fetch('/api/surreal?ideas=1')).json();
        if (data.ideas) setLib((l) => ({ ...l, ideas: data.ideas }));
      } catch {}
    }, 5000);
    return () => clearInterval(t);
  }, [researching]);

  const standings = lib?.standings;
  const statsFor = (name) => standings?.rows.find((r) => r.name === name);
  // Adding a set at the cap retires the weakest tested one
  const retireOnAdd = standings && standings.rows.length >= standings.cap ? standings.weakest : null;

  async function addIdea(idea, set) {
    const data = await call({ action: 'addIdea', id: idea.id, ...(set && { set }), ...(retireOnAdd && { retire: retireOnAdd }) });
    if (data) { setDraft(null); setIdeaId(null); }
  }

  function pickPhoto(file) {
    if (!file?.type?.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = await resizeImageDataUrl(e.target.result);
      if (!dataUrl) { setError(`This browser can't read ${file.name}. Save it as a JPEG or PNG and try again.`); return; }
      setPhoto({ dataUrl, base64: dataUrl.split(',')[1] });
    };
    reader.readAsDataURL(file);
  }

  async function readPhoto() {
    setReading(true);
    const data = await call({ action: 'fromPhoto', imageBase64: photo.base64, mediaType: 'image/jpeg' });
    if (data) { setDraft(data.set); setEditing(null); }
    setReading(false);
  }

  async function save() {
    if (ideaId) {
      const idea = lib.ideas.ideas.find((i) => i.id === ideaId);
      if (idea) return addIdea(idea, draft);
    }
    if (editing && editing !== draft.name) await call({ action: 'delete', name: editing });
    const data = await call({ action: 'save', set: draft });
    if (data) { setDraft(null); setEditing(null); setPhoto(null); }
  }

  const toggleStyle = (st) => setDraft((d) => ({ ...d, styles: d.styles.includes(st) ? d.styles.filter((x) => x !== st) : [...d.styles, st] }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Surreal Sets</h2>
            <p className="text-xs text-stone-500 mt-0.5">Surreal but liveable homes for 🪐 Surreal mode, each shaped by one natural feature: each card furnishes one of these with its products instead of a sheet room. Sets from kept images come up more often; no style tags means any style. Stored in prompts/surreal-sets.md.</p>
            <p className="text-xs text-stone-500 mt-1">Coastal sets: Claude researches 3 new ideas a day. Try one to render an example, Add the good ones (new sets come up 3× as often until they have {standings?.minRenders ?? 6} renders), and at {standings?.cap ?? 12} Coastal sets each addition retires the weakest tested one, scored on keeps, rejects, render checks, and pin saves and clicks.</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1 flex flex-col gap-5">
          {error && <p className="text-sm text-red-600">{error}</p>}

          {/* The day's Coastal ideas */}
          {lib?.ideas && !draft && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium text-stone-700">New Coastal ideas</p>
                <span className="text-[11px] text-stone-400">
                  {researching
                    ? 'Researching…'
                    : lib.ideas.nextBatchAt > Date.now()
                    ? `next 3 in ${Math.ceil((lib.ideas.nextBatchAt - Date.now()) / 3600000)}h`
                    : ''}
                </span>
                <span className="flex-1" />
                <button
                  onClick={() => call({ action: 'ideas' })}
                  disabled={researching}
                  className="text-xs text-stone-500 hover:text-stone-800 disabled:opacity-40"
                >
                  Get 3 more now
                </button>
              </div>
              {lib.ideas.error && <p className="text-[11px] text-red-600">Last research failed: {lib.ideas.error}</p>}
              {lib.ideas.ideas.length === 0 && !researching && <p className="text-[11px] text-stone-400">No ideas waiting.</p>}
              {lib.ideas.ideas.map((idea) => (
                <div key={idea.id} className="rounded-lg bg-white border border-stone-200 p-2.5 flex gap-3">
                  {idea.example?.imageUrl && (
                    <a href={idea.example.imageUrl} target="_blank" rel="noreferrer" className="shrink-0">
                      <img src={idea.example.imageUrl} alt="" className="w-20 h-28 object-cover rounded-md border border-stone-200" />
                    </a>
                  )}
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <p className="text-sm font-medium text-stone-800">{idea.set.name}</p>
                    {idea.why && <p className="text-[11px] text-sky-800">{idea.why}</p>}
                    <p className={`text-xs text-stone-500 ${open === idea.id ? '' : 'line-clamp-3'}`}>{idea.set.setting}</p>
                    {open === idea.id && (
                      <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 text-[11px]">
                        {(lib.fields || []).filter((f) => f.key !== 'setting' && idea.set[f.key]).map((f) => (
                          <Fragment key={f.key}>
                            <dt className="text-stone-400">{f.label}</dt>
                            <dd className="text-stone-600">{idea.set[f.key]}</dd>
                          </Fragment>
                        ))}
                      </dl>
                    )}
                    {idea.example && (
                      <p className="text-[11px] text-stone-400">
                        Example {idea.example.rating === 'keep' ? '· 👍 kept' : idea.example.rating === 'reject' ? '· 👎 rejected' : ''}
                        {idea.example.check ? (idea.example.check.pass ? ' · ✓ check passed' : ' · ✕ check failed') : ''}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
                      <button onClick={() => onTrySet?.(idea.set.name)} className="text-xs font-medium px-2.5 py-1 rounded-md bg-violet-600 text-white hover:bg-violet-500">
                        {idea.example ? 'Try again' : 'Try it'}
                      </button>
                      <button onClick={() => addIdea(idea)} className="text-xs font-medium px-2.5 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-700">
                        Add{retireOnAdd ? `, retiring ${retireOnAdd}` : ''}
                      </button>
                      <button onClick={() => { setDraft({ ...EMPTY_SET, ...idea.set }); setIdeaId(idea.id); setEditing(null); setPhoto(null); }} className="text-xs text-stone-500 hover:text-stone-800">Edit</button>
                      <button onClick={() => setOpen(open === idea.id ? null : idea.id)} className="text-xs text-stone-500 hover:text-stone-800">{open === idea.id ? 'Less' : 'Details'}</button>
                      <button onClick={() => call({ action: 'tossIdea', id: idea.id })} className="text-xs text-stone-400 hover:text-red-600">Toss</button>
                      {idea.sources?.map((u) => (
                        <a key={u} href={u} target="_blank" rel="noreferrer" className="text-[11px] text-sky-700 hover:underline truncate max-w-[160px]">{u.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</a>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* From a photo, or by hand */}
          {!draft && (
            <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3 flex flex-col gap-2">
              <p className="text-xs font-medium text-stone-700">Add from a photo</p>
              <p className="text-[11px] text-stone-500">Drop in a surreal image you love. Claude writes it up as a liveable home (not its furniture, which becomes your products), with lived-in details, for you to edit before saving.</p>
              <div className="flex items-center gap-3">
                {photo && <img src={photo.dataUrl} alt="" className="w-20 h-20 object-cover rounded-lg border border-stone-200" />}
                <label className="text-xs font-medium px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:bg-stone-50 cursor-pointer">
                  {photo ? 'Change photo' : 'Choose photo'}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(e.target.files?.[0])} />
                </label>
                {photo && (
                  <button
                    onClick={readPhoto}
                    disabled={reading}
                    className="text-xs font-medium px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    {reading ? 'Reading…' : 'Write up this set'}
                  </button>
                )}
                <span className="flex-1" />
                <button
                  onClick={() => { setDraft({ ...EMPTY_SET }); setEditing(null); }}
                  className="text-xs text-stone-500 hover:text-stone-800"
                >
                  or write one
                </button>
              </div>
            </div>
          )}

          {draft && (
            <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3 flex flex-col gap-2">
              <div className="flex items-center gap-3">
                {photo && <img src={photo.dataUrl} alt="" className="w-14 h-14 object-cover rounded-lg border border-stone-200" />}
                <input
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="Set name, e.g. Chalk cliff villa"
                  className="flex-1 text-sm font-medium text-stone-800 border border-stone-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-300"
                />
              </div>
              {(lib?.fields || []).map((f) => (
                <label key={f.key} className="flex flex-col gap-0.5">
                  <span className="text-[10px] font-medium text-stone-500 uppercase tracking-wide">{f.label}</span>
                  <textarea
                    value={draft[f.key] || ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    rows={f.key === 'setting' ? 3 : f.key === 'materials' ? 1 : 2}
                    className="text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-300"
                  />
                </label>
              ))}
              <div className="flex flex-wrap gap-1">
                {(lib?.styles || []).map((st) => (
                  <button
                    key={st}
                    onClick={() => toggleStyle(st)}
                    className={`text-[10px] px-1.5 py-0.5 rounded-full border ${draft.styles.includes(st) ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-stone-200 text-stone-500 hover:border-stone-400'}`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2 mt-1">
                <button onClick={() => { setDraft(null); setEditing(null); setIdeaId(null); }} className="text-xs text-stone-500 hover:text-stone-800 px-2">Cancel</button>
                <button
                  onClick={save}
                  disabled={!draft.name.trim() || !draft.setting.trim()}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40"
                >
                  {editing ? 'Save changes' : ideaId && retireOnAdd ? `Add set, retiring ${retireOnAdd}` : 'Add set'}
                </button>
              </div>
            </div>
          )}

          {/* Library */}
          {!lib && !error && <p className="text-sm text-stone-400">Loading…</p>}
          {lib && (
            <div>
              <p className="text-xs font-semibold text-stone-500 uppercase tracking-wide mb-1">Sets <span className="font-normal normal-case text-stone-400">· {lib.sets.filter((s) => !s.retired).length}{standings ? ` · ${standings.rows.length} of ${standings.cap} Coastal` : ''}</span></p>
              <div className="divide-y divide-stone-100">
                {lib.sets.filter((s) => !s.retired).map((set) => {
                  const st = statsFor(set.name);
                  return (
                  <div key={set.name} className="py-2">
                    <div className="flex items-start gap-3">
                      <button onClick={() => setOpen(open === set.name ? null : set.name)} className="flex-1 min-w-0 text-left">
                        <p className="text-sm font-medium text-stone-800">
                          {set.name}
                          {set.benchmark && <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800" title="New ideas are written to match this set's realism">★ benchmark</span>}
                          {st?.trial && <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-700">trial · {st.renders}/{standings.minRenders}</span>}
                          {standings?.weakest === set.name && <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">weakest</span>}
                        </p>
                        <p className={`text-xs text-stone-500 mt-0.5 ${open === set.name ? '' : 'line-clamp-2'}`}>{set.setting}</p>
                        {set.styles.length > 0 && <p className="text-[11px] text-stone-400 mt-0.5">{set.styles.join(', ')}</p>}
                        {st && (
                          <p className="text-[11px] text-stone-400 mt-0.5">
                            {st.renders} renders · {st.keep} kept · {st.reject} rejected
                            {st.checkPass != null && ` · ${Math.round(st.checkPass * 100)}% pass check`}
                            {st.pins > 0 && ` · ${st.pins} pins, ${st.saves} saves, ${st.clicks} clicks`}
                          </p>
                        )}
                      </button>
                      <button
                        onClick={() => onTrySet?.(set.name)}
                        className="shrink-0 text-xs text-stone-400 hover:text-violet-700"
                        title="Render one Coastal card with this set"
                      >
                        Try
                      </button>
                      <button
                        onClick={() => { setDraft({ ...EMPTY_SET, ...set }); setEditing(set.name); setPhoto(null); }}
                        className="shrink-0 text-xs text-stone-400 hover:text-stone-800"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => call({ action: 'retire', name: set.name })}
                        className="shrink-0 text-xs text-stone-400 hover:text-amber-700"
                        title="Stop using this set (kept in the file, can be restored)"
                      >
                        Retire
                      </button>
                      <button
                        onClick={() => call({ action: 'delete', name: set.name })}
                        className="shrink-0 text-xs text-stone-400 hover:text-red-600"
                        title="Delete this set"
                      >
                        Delete
                      </button>
                    </div>
                    {open === set.name && (
                      <dl className="mt-2 grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 text-[11px]">
                        {lib.fields.filter((f) => f.key !== 'setting' && set[f.key]).map((f) => (
                          <Fragment key={f.key}>
                            <dt className="text-stone-400">{f.label}</dt>
                            <dd className="text-stone-600">{set[f.key]}</dd>
                          </Fragment>
                        ))}
                      </dl>
                    )}
                  </div>
                  );
                })}
              </div>
              {lib.sets.some((s) => s.retired) && (
                <div className="mt-3">
                  <button onClick={() => setShowRetired((v) => !v)} className="text-xs text-stone-500 hover:text-stone-800">
                    {showRetired ? '▾' : '▸'} Retired · {lib.sets.filter((s) => s.retired).length}
                  </button>
                  {showRetired && (
                    <div className="divide-y divide-stone-100 mt-1">
                      {lib.sets.filter((s) => s.retired).map((set) => (
                        <div key={set.name} className="py-1.5 flex items-center gap-3">
                          <p className="flex-1 min-w-0 text-xs text-stone-500 truncate">{set.name} <span className="text-stone-400">· retired {set.retired}</span></p>
                          <button onClick={() => call({ action: 'restore', name: set.name })} className="shrink-0 text-xs text-stone-400 hover:text-stone-800">Restore</button>
                          <button onClick={() => call({ action: 'delete', name: set.name })} className="shrink-0 text-xs text-stone-400 hover:text-red-600">Delete</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Signature details (☰ → Signature Details) ───────────────────────────────

function TwistsModal({ onClose }) {
  const [lib, setLib] = useState(null); // { twists, categories, styles }
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState({ text: '', category: 'Unexpected object', styles: new Set() });
  const [photo, setPhoto] = useState(null); // { dataUrl, base64 }
  const [reading, setReading] = useState(false);
  const [candidates, setCandidates] = useState(null); // [{ text, category, styles: Set, added }]

  async function call(body) {
    setError(null);
    try {
      const res = body
        ? await fetch('/api/twists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch('/api/twists');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Request failed');
      if (data.twists) setLib((l) => ({ ...l, ...data }));
      return data;
    } catch (err) {
      setError(err.message);
      return null;
    }
  }

  useEffect(() => { call(); }, []);

  async function add(entry) {
    return call({ action: 'add', text: entry.text, category: entry.category, styles: [...entry.styles] });
  }

  function pickPhoto(file) {
    if (!file?.type?.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = await resizeImageDataUrl(e.target.result);
      if (!dataUrl) { setError(`This browser can't read ${file.name}. Save it as a JPEG or PNG and try again.`); return; }
      setPhoto({ dataUrl, base64: dataUrl.split(',')[1] });
      setCandidates(null);
    };
    reader.readAsDataURL(file);
  }

  async function readPhoto() {
    setReading(true);
    const data = await call({ action: 'fromPhoto', imageBase64: photo.base64, mediaType: 'image/jpeg' });
    if (data) setCandidates(data.candidates.map((c) => ({ ...c, styles: new Set(c.styles) })));
    setReading(false);
  }

  const toggleIn = (set, v) => { const next = new Set(set); next.has(v) ? next.delete(v) : next.add(v); return next; };
  const StyleChips = ({ selected, onToggle }) => (
    <div className="flex flex-wrap gap-1">
      {(lib?.styles || []).map((st) => (
        <button
          key={st}
          onClick={() => onToggle(st)}
          className={`text-[10px] px-1.5 py-0.5 rounded-full border ${selected.has(st) ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-stone-200 text-stone-500 hover:border-stone-400'}`}
        >
          {st}
        </button>
      ))}
    </div>
  );
  const groups = lib ? [...new Set(lib.twists.map((t) => t.category))] : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Signature Details</h2>
            <p className="text-xs text-stone-500 mt-0.5">The one unexpected element each new room gets. Lines from kept images come up more often; no style tags means any style. Stored in prompts/twists.md.</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1 flex flex-col gap-5">
          {error && <p className="text-sm text-red-600">{error}</p>}

          {/* From a photo */}
          <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3 flex flex-col gap-2">
            <p className="text-xs font-medium text-stone-700">Add from a photo</p>
            <p className="text-[11px] text-stone-500">Drop in a room you love. Claude names what makes it memorable and writes it as lines you can add.</p>
            <div className="flex items-center gap-3">
              {photo && <img src={photo.dataUrl} alt="" className="w-20 h-20 object-cover rounded-lg border border-stone-200" />}
              <label className="text-xs font-medium px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-600 hover:bg-stone-50 cursor-pointer">
                {photo ? 'Change photo' : 'Choose photo'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(e.target.files?.[0])} />
              </label>
              {photo && (
                <button
                  onClick={readPhoto}
                  disabled={reading}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {reading ? 'Reading…' : 'Find signature details'}
                </button>
              )}
            </div>
            {candidates?.length === 0 && <p className="text-[11px] text-stone-500">Nothing stood out in this photo.</p>}
            {candidates?.map((c, i) => (
              <div key={i} className="bg-white rounded-lg border border-stone-200 p-2 flex flex-col gap-1.5">
                <textarea
                  value={c.text}
                  onChange={(e) => setCandidates((cs) => cs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  rows={2}
                  disabled={c.added}
                  className="text-xs text-stone-800 border border-stone-200 rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-300"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={c.category}
                    onChange={(e) => setCandidates((cs) => cs.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}
                    disabled={c.added}
                    className="text-[11px] border border-stone-200 rounded-md px-1.5 py-0.5"
                  >
                    {(lib?.categories || []).map((k) => <option key={k}>{k}</option>)}
                  </select>
                  <span className="flex-1" />
                  {c.added
                    ? <span className="text-[11px] text-emerald-600">{c.added === 'dup' ? 'Already in library' : '✓ Added'}</span>
                    : (
                      <button
                        onClick={async () => {
                          const data = await add(c);
                          if (data) setCandidates((cs) => cs.map((x, j) => (j === i ? { ...x, added: data.added ? 'yes' : 'dup' } : x)));
                        }}
                        disabled={!c.text.trim()}
                        className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40"
                      >
                        Add
                      </button>
                    )}
                </div>
                {!c.added && <StyleChips selected={c.styles} onToggle={(st) => setCandidates((cs) => cs.map((x, j) => (j === i ? { ...x, styles: toggleIn(x.styles, st) } : x)))} />}
              </div>
            ))}
          </div>

          {/* Add by hand */}
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium text-stone-600">Write one</p>
            <textarea
              value={draft.text}
              onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
              rows={2}
              placeholder="e.g. A tall arched mirror leans on the floor against the wall, reflecting the window."
              className="text-sm text-stone-800 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-violet-300"
            />
            <div className="flex items-center gap-2">
              <select
                value={draft.category}
                onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                className="text-sm border border-stone-200 rounded-lg px-2 py-1.5"
              >
                {(lib?.categories || []).map((k) => <option key={k}>{k}</option>)}
              </select>
              <span className="flex-1" />
              <button
                onClick={async () => { const data = await add(draft); if (data) setDraft((d) => ({ ...d, text: '', styles: new Set() })); }}
                disabled={!draft.text.trim()}
                className="text-sm font-medium px-4 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40"
              >
                Add
              </button>
            </div>
            <StyleChips selected={draft.styles} onToggle={(st) => setDraft((d) => ({ ...d, styles: toggleIn(d.styles, st) }))} />
          </div>

          {/* Library */}
          {!lib && !error && <p className="text-sm text-stone-400">Loading…</p>}
          {lib && groups.map((g) => (
            <div key={g}>
              <p className="text-xs font-semibold text-stone-500 uppercase tracking-wide mb-1">{g} <span className="font-normal normal-case text-stone-400">· {lib.twists.filter((t) => t.category === g).length}</span></p>
              <div className="divide-y divide-stone-100">
                {lib.twists.filter((t) => t.category === g).map((t) => (
                  <div key={t.text} className="flex items-start gap-3 py-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-stone-800">{t.text}</p>
                      {t.styles.length > 0 && <p className="text-[11px] text-stone-400 mt-0.5">{t.styles.join(', ')}</p>}
                    </div>
                    <button
                      onClick={() => call({ action: 'delete', text: t.text })}
                      className="shrink-0 text-xs text-stone-400 hover:text-red-600"
                      title="Delete this line"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Scene coverage (☰ → Scene Coverage) ──────────────────────────────────────

// One untagged scene: pick product styles (suggestions preselected) and write them to col K
function RetagRow({ scene }) {
  const [picked, setPicked] = useState(() => new Set(scene.suggested));
  const [status, setStatus] = useState(null); // 'saving' | 'saved' | { error }
  const toggle = (style) => setPicked((set) => {
    const next = new Set(set);
    next.has(style) ? next.delete(style) : next.add(style);
    return next;
  });

  async function save() {
    setStatus('saving');
    try {
      const styleTags = [...picked].reduce((list, style) => addTag(list, style), scene.styles);
      const res = await fetch('/api/sync-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rowIndex: scene.row, scene: { style_tags: styleTags } }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Sync failed');
      setStatus('saved');
    } catch (err) {
      setStatus({ error: err.message });
    }
  }

  return (
    <div className="py-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-stone-800 truncate">{scene.name}</p>
          <p className="text-[11px] text-stone-500 truncate">{scene.roomType} · tagged {scene.styles || 'nothing'}</p>
          {scene.fills.length > 0 && (
            <p className="text-[11px] text-violet-700 mt-0.5">Suggested tags fill {scene.fills.length} gap{scene.fills.length === 1 ? '' : 's'}: {scene.fills.join(', ')}</p>
          )}
        </div>
        <button
          onClick={save}
          disabled={picked.size === 0 || status === 'saving' || status === 'saved'}
          className={`shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg transition-colors ${
            status === 'saved' ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-40'
          }`}
        >
          {status === 'saved' ? 'Saved' : status === 'saving' ? 'Saving…' : 'Add tags'}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {STYLE_NAMES.map((style) => (
          <button
            key={style}
            onClick={() => toggle(style)}
            disabled={status === 'saved'}
            className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${
              picked.has(style) ? 'bg-violet-600 border-violet-600 text-white' : 'border-stone-200 text-stone-500 hover:border-stone-400'
            }`}
          >
            {style}
          </button>
        ))}
      </div>
      {status?.error && <p className="text-[11px] text-red-600 mt-1">{status.error}</p>}
    </div>
  );
}

function SceneCoverageModal({ state, onClose, onRefresh, onAddScene }) {
  const [tab, setTab] = useState('gaps');
  const { loading, error, data } = state;
  const cellClass = (cell) => {
    if (!cell?.viable) return cell?.scenes ? 'bg-stone-100 text-stone-500' : 'text-stone-200';
    if (cell.scenes === 0) return 'bg-red-100 text-red-700 font-semibold';
    if (cell.scenes === 1) return 'bg-amber-100 text-amber-800';
    return 'bg-emerald-100 text-emerald-800';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">Scene Coverage</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Scene templates per design style and room type{data ? ` (${data.totalScenes} scenes)` : ''}. A gap is a room the catalog can build in that style with fewer than 2 scenes tagged for it. Those rooms borrow another style's layout, so they look alike.
              </p>
            </div>
            <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {data && [['gaps', `Gaps to fill (${data.gaps.length})`], ['grid', 'Grid'], ['retag', `Retag scenes (${data.untagged.length})`], ['results', `Scene results (${data.sceneResults.length})`]].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${tab === key ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
              >
                {label}
              </button>
            ))}
            <button
              onClick={onRefresh}
              disabled={loading}
              className="ml-auto text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-100 text-stone-600 hover:bg-stone-200 disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-5 py-4 flex-1">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {loading && !data && <p className="text-sm text-stone-400">Reading the scene sheet and catalog…</p>}

          {data && tab === 'gaps' && (
            <div className="divide-y divide-stone-100">
              {data.gaps.length === 0 && <p className="text-sm text-stone-400 italic">Every buildable style and room type has at least 2 scenes.</p>}
              {data.gaps.slice(0, 40).map((g) => (
                <div key={`${g.style}-${g.roomType}`} className="flex items-center gap-3 py-2.5">
                  <span className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full shrink-0 ${g.scenes === 0 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
                    {g.scenes === 0 ? 'No scenes' : '1 scene'}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-stone-800">{g.style} · {g.roomType}</p>
                    <p className="text-[11px] text-stone-500 truncate">{g.products} in-stock {g.style} products · builds as {g.viableCombinations.join(', ')}</p>
                  </div>
                  <button
                    onClick={() => onAddScene({ style: g.style, roomType: g.roomType })}
                    className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500"
                  >
                    Add scene
                  </button>
                </div>
              ))}
            </div>
          )}

          {data && tab === 'grid' && (
            <div className="overflow-x-auto">
              <table className="text-[11px] border-collapse">
                <thead>
                  <tr>
                    <th className="sticky left-0 bg-white text-left font-medium text-stone-500 pr-3 pb-2">Style (products)</th>
                    {data.roomTypes.map((r) => (
                      <th key={r.roomType} className="font-medium text-stone-500 px-1 pb-2 align-bottom">
                        <span className="block whitespace-nowrap [writing-mode:vertical-rl] rotate-180 mx-auto">{r.roomType} ({r.scenes})</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.styles.map((st) => (
                    <tr key={st.style}>
                      <td className="sticky left-0 bg-white pr-3 py-0.5 whitespace-nowrap text-stone-700">{st.style} <span className="text-stone-400">({st.products})</span></td>
                      {data.roomTypes.map((r) => {
                        const cell = data.cells[st.style]?.[r.roomType];
                        return (
                          <td key={r.roomType} className="p-0.5">
                            <button
                              onClick={() => cell?.viable && cell.scenes < 2 && onAddScene({ style: st.style, roomType: r.roomType })}
                              title={`${st.style} · ${r.roomType}: ${cell?.scenes ?? 0} scene${cell?.scenes === 1 ? '' : 's'}${cell?.viable ? '' : ' (catalog can’t build this room in this style)'}`}
                              className={`w-7 h-6 rounded text-center tabular-nums ${cellClass(cell)}`}
                            >
                              {cell?.viable || cell?.scenes ? cell.scenes : '·'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-stone-400 mt-3">Red: buildable, no scenes. Amber: buildable, 1 scene. Green: 2 or more. Gray: the catalog can’t build that room in that style yet. Click a red or amber cell to add a scene for it.</p>
            </div>
          )}

          {data && tab === 'retag' && (
            <div>
              <p className="text-xs text-stone-500 mb-1">These scenes are tagged only with styles no product carries (Moody, Mediterranean, Minimalist…), so a room's style never picks them; they only show up as a last resort. Adding the product styles they fit writes to the sheet's styles column (K) and keeps the existing tags. Suggestions are preselected. The published sheet can take a few minutes to catch up.</p>
              <div className="divide-y divide-stone-100">
                {data.untagged.length === 0 && <p className="text-sm text-stone-400 italic py-2">Every scene has at least one product style.</p>}
                {data.untagged.map((scene) => <RetagRow key={scene.row} scene={scene} />)}
              </div>
            </div>
          )}

          {data && tab === 'results' && (
            <div>
              <p className="text-xs text-stone-500 mb-3">
                Keep and reject ratings from the cards (publishing counts as keep). Pinned renders with the most saves and clicks count as up to 2 extra keeps. Scenes with more keeps get picked more often, ones with more rejects less often.
                {data.pinRefresh?.pinned > 0 && ` Pinterest: ${data.pinRefresh.pinned} pinned render${data.pinRefresh.pinned === 1 ? '' : 's'}, ${data.pinRefresh.refreshed} updated just now${data.pinRefresh.skipped ? ` (${data.pinRefresh.skipped})` : ''}.`}
              </p>
              {data.sceneResults.length === 0 && <p className="text-sm text-stone-400 italic">No rated renders yet. Use 👍 Keep and 👎 Reject on card images.</p>}
              <div className="divide-y divide-stone-100">
                {data.sceneResults.map((r) => (
                  <div key={r.row} className="flex items-center gap-3 py-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-stone-800 truncate">{r.name || `Row ${r.row}`}</p>
                      <p className="text-[11px] text-stone-500 truncate">{r.roomType} · {r.styles}</p>
                    </div>
                    {r.pins > 0 && (
                      <span className="text-xs text-rose-700 tabular-nums" title={`${r.pins} pin${r.pins === 1 ? '' : 's'}`}>{r.saves} saves · {r.clicks} clicks</span>
                    )}
                    <span className="text-xs text-emerald-700 tabular-nums">👍 {r.keep}</span>
                    <span className="text-xs text-red-600 tabular-nums">👎 {r.reject}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Add a tag to a comma list unless it's already there (any case)
function addTag(list, tag) {
  const tags = String(list || '').split(',').map((t) => t.trim()).filter(Boolean);
  return tags.some((t) => t.toLowerCase() === tag.toLowerCase()) ? tags.join(', ') : [tag, ...tags].join(', ');
}

function AddSceneModal({ roomTypes, styles, preset = null, onClose }) {
  const [image, setImage] = useState(null); // { dataUrl, base64, mediaType, name }
  const [fields, setFields] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [added, setAdded] = useState(null); // room_name of the last row added

  function pickFile(file) {
    if (!file?.type?.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = await resizeImageDataUrl(e.target.result);
      if (!dataUrl) {
        setError(`This browser can't read ${file.name}. Save it as a JPEG or PNG and try again.`);
        return;
      }
      setImage({ dataUrl, base64: dataUrl.split(',')[1], mediaType: 'image/jpeg', name: file.name });
      setFields(null);
      setError(null);
      setAdded(null);
    };
    reader.readAsDataURL(file);
  }

  async function analyze() {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch('/api/scenes/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: image.base64, mediaType: image.mediaType, roomTypes, styles }),
      });
      const json = await res.json().catch(() => ({ error: res.status === 413 ? 'Image too large, try a smaller photo' : `Server error (${res.status})` }));
      if (!res.ok || json.error) throw new Error(json.error || `Server error (${res.status})`);
      // Opened from a coverage gap: make sure the row is tagged with the gap it fills
      setFields(preset
        ? { ...json.data, room_type: addTag(json.data.room_type, preset.roomType), style_tags: addTag(json.data.style_tags, preset.style) }
        : json.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  }

  async function addToSheet() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/scenes/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: fields }),
      });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'Could not add the row');
      setAdded(fields.room_name || 'Scene');
      setImage(null);
      setFields(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const setField = (key) => (value) => setFields((f) => ({ ...f, [key]: value }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-stone-900">Add Scene</h2>
            <p className="text-xs text-stone-500 mt-0.5">Upload a room photo. Claude fills in the scene columns, you edit them, and the row is added to the scene sheet.</p>
            {preset && (
              <p className="text-xs text-violet-700 bg-violet-50 rounded-lg px-2.5 py-1.5 mt-2">
                Filling the {preset.style} × {preset.roomType} gap. Use a photo of a {preset.style.toLowerCase()} {preset.roomType.toLowerCase()}; the row gets both tags.
              </p>
            )}
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
        </div>

        <div className="px-5 py-4 overflow-y-auto flex flex-col gap-4">
          {added && (
            <p className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2">
              Added “{added}” to the scene sheet. Generation picks it up within about 5 minutes, once Google republishes the sheet.
            </p>
          )}

          <label
            className={`flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 cursor-pointer text-center transition-colors ${image ? 'border-emerald-300 bg-emerald-50/40' : 'border-stone-200 bg-stone-50 hover:bg-stone-100'}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}
          >
            <span className="text-sm font-medium text-stone-700">{image ? image.name : 'Choose a room photo or drop it here'}</span>
            <span className="text-xs text-stone-400">From your camera roll or computer</span>
            <input type="file" accept="image/*" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>

          {image && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={image.dataUrl} alt="Uploaded room" className="w-full max-h-72 object-cover rounded-xl border border-stone-200" />
          )}

          {image && (
            <button
              onClick={analyze}
              disabled={analyzing}
              className="w-full text-sm font-medium px-4 py-2.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 transition-colors"
            >
              {analyzing ? 'Analyzing with Claude…' : fields ? 'Re-analyze' : 'Analyze with Claude'}
            </button>
          )}

          {error && <p className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          {fields && (
            <>
              <TagPicker label="Room types" options={roomTypes} value={fields.room_type || ''} onChange={setField('room_type')} />
              <TagPicker label="Styles" options={styles} value={fields.style_tags || ''} onChange={setField('style_tags')} />
              {ADD_SCENE_FIELDS.map(([key, label, rows]) => (
                <label key={key} className="block">
                  <span className="text-xs font-medium text-stone-500">{label}</span>
                  <textarea
                    rows={rows}
                    value={fields[key] || ''}
                    onChange={(e) => setField(key)(e.target.value)}
                    className="mt-1 w-full text-sm text-stone-800 rounded-lg border border-stone-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-stone-300 resize-y"
                  />
                </label>
              ))}
              <button
                onClick={addToSheet}
                disabled={saving || !fields.room_details?.trim()}
                className="w-full text-sm font-semibold px-4 py-2.5 rounded-lg bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50 transition-colors"
              >
                {saving ? 'Adding…' : 'Add to scene sheet'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Vendor demand dashboard (☰ → Vendor Demand) ─────────────────────────────

const VENDOR_TABS = [
  ['topCarried', 'Top sellers'],
  ['topNotCarried', "Don't carry"],
  ['runningLow', 'Running low'],
  ['soldOutSelling', 'Sold out'],
  ['byType', 'By type'],
  ['housekeeping', 'Cleanup'],
];

function VendorStat({ label, value, tone = 'text-stone-900' }) {
  return (
    <div className="text-right shrink-0">
      <p className={`text-sm font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="text-[10px] text-stone-400">{label}</p>
    </div>
  );
}

function VendorProductRow({ row, onMakeRoom, extra }) {
  const p = row.product;
  return (
    <div className="flex items-center gap-3 py-2.5">
      {p.thumbnail
        ? <img src={p.thumbnail} alt={p.title} className="w-12 h-12 object-cover rounded-md bg-stone-100 shrink-0" />
        : <div className="w-12 h-12 rounded-md bg-stone-100 shrink-0" />}
      <div className="flex-1 min-w-0">
        <a href={`https://htgtfurniture.com/products/${p.handle}`} target="_blank" rel="noopener noreferrer" className="block text-sm text-stone-800 truncate hover:underline">{p.title}</a>
        <p className="text-[11px] text-stone-500 truncate">{p.productType || 'No type'} · SKU {row.sku}{row.notes?.length ? ` · ${row.notes.join(' / ')}` : ''}</p>
      </div>
      {extra}
      <VendorStat label="units" value={`${row.unitsOut}${row.capped ? '+' : ''}`} />
      <VendorStat label="/wk" value={row.perWeek} />
      <VendorStat label="Uttermost inv" value={row.vendorStock} tone={row.vendorStock === 0 ? 'text-red-600' : row.vendorStock <= 5 ? 'text-amber-600' : 'text-stone-900'} />
      {p.qty !== row.vendorStock && (
        <VendorStat label="Your inv" value={p.qty === 999 ? '999 (override)' : p.qty} tone="text-stone-500" />
      )}
      {onMakeRoom && (
        <button
          onClick={() => onMakeRoom([{ id: p.id, title: p.title, handle: p.handle, productType: p.productType, thumbnail: p.thumbnail }])}
          disabled={!p.hasStyle || row.vendorStock === 0}
          title={!p.hasStyle ? 'Needs a design style (custom.design_style) before it can be used in rooms' : row.vendorStock === 0 ? 'Sold out at Uttermost' : 'Generate rooms featuring this product'}
          className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-violet-600 text-white hover:bg-violet-500 disabled:bg-stone-200 disabled:text-stone-500 transition-colors"
        >
          Make a room
        </button>
      )}
    </div>
  );
}

function VendorDemandModal({ state, onClose, onSync, onMakeRoom }) {
  const [tab, setTab] = useState('topCarried');
  const { loading, syncing, error, syncResult, data } = state;
  const maxType = data?.byType?.[0]?.unitsOut || 1;

  const counts = data?.ready ? {
    topCarried: data.topCarried.length,
    topNotCarried: data.topNotCarried.length,
    runningLow: data.runningLow.length,
    soldOutSelling: data.soldOutSelling.length,
    byType: data.byType.length,
    housekeeping: data.housekeeping.discontinuedActive.length + data.housekeeping.overrideHasStock.length,
  } : {};

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="px-5 pt-5 pb-3 border-b border-stone-100">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">Vendor Demand</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                {data?.ready
                  ? `Uttermost sell-through from ${data.snapshots} daily inventory feeds, ${data.from} to ${data.to}. Units are day-over-day warehouse drops across all dealers over that whole span; /wk is the last 28 days, counting only days the item had stock, and lists are ranked by it. "+" means stock sat at the 50 cap, so real sales are higher.${data.syncError ? ` Couldn't fetch newer days: ${data.syncError}` : ''}`
                  : 'Estimated Uttermost sell-through from the daily inventory feed emails.'}
              </p>
            </div>
            <button onClick={onClose} className="text-stone-400 hover:text-stone-700" aria-label="Close">✕</button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {data?.ready && VENDOR_TABS.map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${tab === key ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
              >
                {label}{counts[key] ? ` (${counts[key]})` : ''}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-3">
              {syncResult && (
                <span className="text-xs text-stone-500">
                  {syncResult.added > 0 ? `Synced ${syncResult.added} new day${syncResult.added === 1 ? '' : 's'}` : 'Already up to date'}
                </span>
              )}
              <button
                onClick={onSync}
                disabled={syncing || loading}
                className="text-xs font-medium px-3 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 transition-colors"
              >
                {syncing ? 'Syncing…' : 'Sync feed'}
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-y-auto px-5 py-4 flex-1">
          {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
          {loading && !data && <p className="text-sm text-stone-500 py-10 text-center">Reading the feed history and your Shopify catalog…</p>}
          {data && !data.ready && (
            <p className="text-sm text-stone-500 py-10 text-center">
              Not enough feed history yet ({data.snapshots} day{data.snapshots === 1 ? '' : 's'}). Click Sync feed to pull the daily files from the Apps Script archive.
            </p>
          )}

          {data?.ready && tab === 'topCarried' && (
            <div className="divide-y divide-stone-100">
              {data.topCarried.map((r) => <VendorProductRow key={r.sku} row={r} onMakeRoom={onMakeRoom} />)}
            </div>
          )}

          {data?.ready && tab === 'topNotCarried' && (
            <div className="divide-y divide-stone-100">
              <p className="text-xs text-stone-500 pb-2">Uttermost SKUs that sell across dealers but aren't on your store. Names and photos come from uttermost.com.</p>
              {data.topNotCarried.map((r) => (
                <div key={r.sku} className="flex items-center gap-3 py-2.5">
                  {r.uttermost?.image
                    ? <img src={r.uttermost.image} alt={r.uttermost.name} className="w-12 h-12 object-cover rounded-md bg-stone-100 shrink-0" />
                    : <div className="w-12 h-12 rounded-md bg-stone-100 shrink-0" />}
                  <div className="flex-1 min-w-0">
                    {r.uttermost?.url
                      ? <a href={r.uttermost.url} target="_blank" rel="noopener noreferrer" className="block text-sm text-stone-800 truncate hover:underline">{r.uttermost.name}</a>
                      : <p className="text-sm text-stone-800 truncate">{r.uttermost?.name ?? 'Name not found on uttermost.com'}</p>}
                    <p className="text-[11px] text-stone-500 truncate">
                      {r.uttermost?.category ? `${r.uttermost.category} · ` : ''}SKU {r.sku}{r.notes?.length ? ` · ${r.notes.join(' / ')}` : ''}
                    </p>
                  </div>
                  {r.uttermost?.nationalBestSeller && (
                    <span className="shrink-0 text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">National best seller</span>
                  )}
                  <VendorStat label="units" value={`${r.unitsOut}${r.capped ? '+' : ''}`} />
                  <VendorStat label="/wk" value={r.perWeek} />
                  <VendorStat label="Uttermost inv" value={r.vendorStock} tone={r.vendorStock === 0 ? 'text-red-600' : 'text-stone-900'} />
                </div>
              ))}
            </div>
          )}

          {data?.ready && tab === 'runningLow' && (
            <div className="divide-y divide-stone-100">
              <p className="text-xs text-stone-500 pb-2">Your products selling fast enough to run out at Uttermost within 21 days. Hold off on pins and ads for these until restocked.</p>
              {data.runningLow.map((r) => (
                <VendorProductRow key={r.sku} row={r} extra={<VendorStat label="days left" value={r.daysOfCover} tone="text-amber-600" />} />
              ))}
            </div>
          )}

          {data?.ready && tab === 'soldOutSelling' && (
            <div className="divide-y divide-stone-100">
              <p className="text-xs text-stone-500 pb-2">Sold out at Uttermost now, but were selling. Good candidates to promote once they're back; restock dates are shown when Uttermost lists them.</p>
              {data.soldOutSelling.map((r) => <VendorProductRow key={r.sku} row={r} />)}
            </div>
          )}

          {data?.ready && tab === 'byType' && (
            <div className="space-y-1.5">
              <p className="text-xs text-stone-500 pb-1">
                Estimated units sold by Uttermost to all dealers, {data.from} to {data.to}, for the products you carry, grouped by your Shopify product type. Sell-through, not inventory.
              </p>
              {data.byType.map((t) => (
                <div key={t.type} className="flex items-center gap-3 text-sm">
                  <span className="w-44 shrink-0 truncate text-stone-700">{t.type}</span>
                  <div className="flex-1 h-4 bg-stone-100 rounded">
                    <div className="h-4 bg-violet-500 rounded" style={{ width: `${Math.max(1, (t.unitsOut / maxType) * 100)}%` }} />
                  </div>
                  <span className="w-20 text-right tabular-nums text-stone-800">{t.unitsOut} sold</span>
                  <span className="w-16 text-right text-[11px] text-stone-400">{t.skus} SKUs</span>
                </div>
              ))}
            </div>
          )}

          {data?.ready && tab === 'housekeeping' && (
            <div className="space-y-5 text-sm">
              <div>
                <h3 className="font-medium text-stone-800">Active on your store, discontinued by Uttermost ({data.housekeeping.discontinuedActive.length})</h3>
                {data.housekeeping.discontinuedActive.map((r) => <p key={r.sku} className="text-stone-600 mt-1">{r.product.title} <span className="text-stone-400">· SKU {r.sku}</span></p>)}
              </div>
              <div>
                <h3 className="font-medium text-stone-800">999 override, but Uttermost has 10+ in stock ({data.housekeeping.overrideHasStock.length})</h3>
                <p className="text-xs text-stone-500">The override may no longer be needed.</p>
                {data.housekeeping.overrideHasStock.map((r) => <p key={r.sku} className="text-stone-600 mt-1">{r.product.title} <span className="text-stone-400">· SKU {r.sku} · Uttermost {r.vendorStock}</span></p>)}
              </div>
              <div>
                <h3 className="font-medium text-stone-800">Active SKUs missing from the feed ({data.housekeeping.activeNotInFeed.length})</h3>
                <p className="text-xs text-stone-500">Possibly renamed or retired at Uttermost; their stock can't be tracked.</p>
                <p className="text-stone-600 mt-1">{data.housekeeping.activeNotInFeed.slice(0, 40).map((r) => r.sku).join(', ')}{data.housekeeping.activeNotInFeed.length > 40 ? ', …' : ''}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PinField({ label, value, max, hint, children }) {
  const len = (value || '').length;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label className="text-xs font-medium text-stone-500">{label}</label>
        <span className={`text-[10px] ${len > max ? 'text-red-600 font-medium' : 'text-stone-400'}`}>
          {hint && <span className="mr-1">{hint} ·</span>}{len}/{max}
        </span>
      </div>
      {children}
    </div>
  );
}

// ─── Filter select / input shared styles ──────────────────────────────────────
const selectClass =
  'text-sm text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400';
const inputClass =
  'text-sm text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 placeholder:text-stone-400 w-48';

// ─── Product search picker ────────────────────────────────────────────────────
function ProductSearchPicker({ value, onChange }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const debounceRef = useRef(null);

  const fetchProducts = useCallback(async (q) => {
    setLoading(true);
    try {
      const url = q ? `/api/products/search?q=${encodeURIComponent(q)}` : '/api/products/search';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setResults(data);
        setHighlightIdx(-1);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  // Debounced search on query change
  useEffect(() => {
    if (!open) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchProducts(query), 300);
    return () => clearTimeout(debounceRef.current);
  }, [query, open, fetchProducts]);

  // Click-outside to close
  useEffect(() => {
    function handleClick(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Scroll highlighted item into view
  useEffect(() => {
    if (highlightIdx < 0 || !listRef.current) return;
    const item = listRef.current.children[highlightIdx];
    if (item) item.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx]);

  function handleOpen() {
    if (!open) {
      setOpen(true);
      setQuery('');
      setHighlightIdx(-1);
      fetchProducts('');
    }
  }

  function handleKeyDown(e) {
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => (i < results.length - 1 ? i + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => (i > 0 ? i - 1 : results.length - 1));
    } else if (e.key === 'Enter' && highlightIdx >= 0 && results[highlightIdx]) {
      e.preventDefault();
      select(results[highlightIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  }

  function select(product) {
    onChange(product);
    setQuery('');
    setOpen(false);
  }

  function clear(e) {
    e.stopPropagation();
    onChange(null);
    setQuery('');
    // Focus the input after clearing so user can immediately search again
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div ref={containerRef} className="relative">
      {value ? (
        <div className="flex items-center gap-2 text-sm text-stone-700 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1.5 h-[38px]">
          {value.thumbnail && (
            <img src={value.thumbnail + '&width=48'} alt="" className="w-6 h-6 rounded object-cover shrink-0" />
          )}
          <span className="truncate max-w-[180px] font-medium">{value.title}</span>
          {value.productType && (
            <span className="text-xs text-amber-500 truncate max-w-[80px] hidden sm:inline">{value.productType}</span>
          )}
          <button onClick={clear} className="text-amber-400 hover:text-amber-700 ml-0.5 leading-none text-base shrink-0" title="Remove product">&times;</button>
        </div>
      ) : (
        <div className="relative">
          <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-stone-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={handleOpen}
            onKeyDown={handleKeyDown}
            placeholder="Pin a product…"
            className="text-sm text-stone-700 bg-white border border-stone-200 rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 placeholder:text-stone-400 w-48"
          />
        </div>
      )}

      {open && !value && (
        <div ref={listRef} className="absolute top-full left-0 mt-1 w-80 max-h-72 overflow-y-auto bg-white border border-stone-200 rounded-xl shadow-lg z-30">
          {loading && results.length === 0 && (
            <div className="px-3 py-4 text-xs text-stone-400 text-center">Loading…</div>
          )}
          {loading && results.length > 0 && (
            <div className="px-3 py-1.5 text-[10px] text-stone-300 text-center bg-stone-50 border-b border-stone-100 sticky top-0">Updating…</div>
          )}
          {!loading && results.length === 0 && query && (
            <div className="px-3 py-4 text-xs text-stone-400 text-center">No products match &ldquo;{query}&rdquo;</div>
          )}
          {!loading && results.length === 0 && !query && (
            <div className="px-3 py-4 text-xs text-stone-400 text-center">No products found</div>
          )}
          {results.map((p, idx) => (
            <button
              key={p.id}
              onClick={() => select(p)}
              onMouseEnter={() => setHighlightIdx(idx)}
              className={`flex items-center gap-3 w-full px-3 py-2 transition-colors text-left ${
                idx === highlightIdx ? 'bg-stone-100' : 'hover:bg-stone-50'
              }`}
            >
              {p.thumbnail ? (
                <img src={p.thumbnail + '&width=64'} alt="" className="w-8 h-8 rounded object-cover shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded bg-stone-100 shrink-0 flex items-center justify-center">
                  <svg className="w-4 h-4 text-stone-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3.75 21h16.5A2.25 2.25 0 0022.5 18.75V5.25A2.25 2.25 0 0020.25 3H3.75A2.25 2.25 0 001.5 5.25v13.5A2.25 2.25 0 003.75 21z" />
                  </svg>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm text-stone-700 truncate">{p.title}</div>
                {p.productType && (
                  <div className="text-xs text-stone-400 truncate">{p.productType}</div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Tag chip input ───────────────────────────────────────────────────────────
function TagInput({ tags, onChange, placeholder }) {
  const [input, setInput] = useState('');

  function add() {
    const val = input.trim();
    if (val && !tags.includes(val)) onChange([...tags, val]);
    setInput('');
  }

  function remove(tag) {
    onChange(tags.filter((t) => t !== tag));
  }

  return (
    <div className="flex flex-wrap gap-1.5 p-2 bg-stone-50 border border-stone-200 rounded-lg min-h-[38px]">
      {tags.map((tag) => (
        <span key={tag} className="flex items-center gap-1 px-2 py-0.5 bg-stone-200 text-stone-700 text-xs rounded-md">
          {tag}
          <button onClick={() => remove(tag)} className="text-stone-400 hover:text-stone-700 leading-none">&times;</button>
        </span>
      ))}
      <input
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
        onBlur={add}
        placeholder={tags.length === 0 ? placeholder : ''}
        className="flex-1 min-w-[80px] bg-transparent text-xs text-stone-700 outline-none placeholder:text-stone-400"
      />
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

// Filter bar starting values (and what Clear returns to): 3 rooms of 1 product, Coastal + Surreal on
const DEFAULT_FILTERS = {
  designStyle: '',
  roomType: '',
  roomName: '',
  lighting: '',
  camera: '',
  count: '3',
  productCount: 1,
  looseStyle: '', // '1' = slots can use other styles' products (see buildRooms)
  coastal: '1', // '1' = Coastal mode: every room blends Coastal with its own style
  scrollStop: '', // '1' = Scroll stopper mode: dramatic light, rich grade, feed-first camera (lib/scrollStop.js)
  surreal: '1', // '1' = Surreal mode: the products in a fantasy set instead of a room (lib/surreal.js)
  featuredProducts: [null, null, null],
};
const defaultFilters = () => ({ ...DEFAULT_FILTERS, featuredProducts: [null, null, null] });

function UntaggedScenesBanner({ scenes, fill, onFill, onDismiss }) {
  const label = (field) => ({ room_name: 'name', styles: 'styles', rooms: 'room types' }[field]);
  return (
    <div className="mb-8 p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900">
      {scenes.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[16rem]">
            <span className="font-medium">
              {scenes.length} scene{scenes.length === 1 ? '' : 's'} in the sheet {scenes.length === 1 ? 'is' : 'are'} missing tags, so {scenes.length === 1 ? 'it isn\'t' : 'they aren\'t'} used.
            </span>
            <ul className="mt-1 text-amber-800">
              {scenes.map((s) => (
                <li key={s.dataRow}>
                  {s.room_name || <span className="italic">Unnamed: {s.details}…</span>} · no {s.missing.map(label).join(', ')}
                </li>
              ))}
            </ul>
          </div>
          <button
            onClick={onFill}
            disabled={fill?.running}
            className="px-4 py-2 bg-amber-900 text-white font-medium rounded-lg hover:bg-amber-800 disabled:opacity-50 transition-colors"
          >
            {fill?.running ? 'Filling in…' : 'Fill in tags'}
          </button>
        </div>
      )}
      {fill?.error && <div className="mt-2 text-red-700">{fill.error}</div>}
      {fill?.results && (
        <div className={scenes.length > 0 ? 'mt-3 pt-3 border-t border-amber-200' : ''}>
          <div className="flex items-start gap-3">
            <ul className="flex-1 space-y-0.5">
              {fill.results.map((r) => (
                <li key={r.dataRow}>
                  {r.error
                    ? <span className="text-red-700">✕ {r.room_name}: {r.error}</span>
                    : <>✓ <span className="font-medium">{r.room_name}</span>{r.written.styles && ` · ${r.written.styles}`}{r.written.rooms && ` · ${r.written.rooms}`}</>}
                </li>
              ))}
            </ul>
            <button onClick={onDismiss} className="text-amber-700 hover:text-amber-900" aria-label="Dismiss">✕</button>
          </div>
          <div className="mt-1 text-xs text-amber-700">Written to the sheet. Change any tag there if it's off.</div>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  const [mode, setMode] = useState('standard'); // 'standard' | 'fantasy' | 'pinterest'
  const [rooms, setRooms] = useState([]);
  const [roomImages, setRoomImages] = useState({}); // card uid → { url, aspect, name } of its latest image
  const [bulk, setBulk] = useState(null); // { id, aspect, total, done } while "Create all images" runs
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [styleOptions, setStyleOptions] = useState([]);
  const [roomTypeOptions, setRoomTypeOptions] = useState([]);
  const [combinationNames, setCombinationNames] = useState([]);
  const [accessoriesList, setAccessoriesList] = useState([]);
  const [roomNameOptions, setRoomNameOptions] = useState([]);
  const [generatedWith, setGeneratedWith] = useState({}); // filters used for the rooms on screen
  const [filters, setFilters] = useState(defaultFilters);

  // ── Hamburger menu ──────────────────────────────────────────────────────────
  const [menuOpen, setMenuOpen] = useState(false);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [criteria, setCriteria] = useState(null);   // null = not yet loaded
  const [criteriaSaving, setCriteriaSaving] = useState(false);
  const [criteriaSaved, setCriteriaSaved] = useState(false);
  const [criteriaError, setCriteriaError] = useState(null);
  const [accessoriesOpen, setAccessoriesOpen] = useState(false);
  const [accessoriesInput, setAccessoriesInput] = useState('');
  const [accessoriesSaving, setAccessoriesSaving] = useState(false);
  const [accessoriesSaved, setAccessoriesSaved] = useState(false);
  const [accessoriesError, setAccessoriesError] = useState(null);
  const [hashtagsOpen, setHashtagsOpen] = useState(false);
  const [hashtagsInput, setHashtagsInput] = useState('');
  const [hashtagsFilter, setHashtagsFilter] = useState('');
  const [hashtagsSaving, setHashtagsSaving] = useState(false);
  const [hashtagsSaved, setHashtagsSaved] = useState(false);
  const [hashtagsError, setHashtagsError] = useState(null);
  // Pinterest state
  const [pinterestOpen, setPinterestOpen] = useState(false);
  const [pinterestStatus, setPinterestStatus] = useState(null); // { connected, hasCredentials, valid, username, reason }
  const [pinterestBoards, setPinterestBoards] = useState([]);
  const [pinterestBoard, setPinterestBoard] = useState(''); // selected board ID
  const [pinterestLoading, setPinterestLoading] = useState(false);
  const [pinterestTokenInput, setPinterestTokenInput] = useState('');
  const [pinterestTokenError, setPinterestTokenError] = useState(null);
  // Pins saved to post later
  const [savedPinsOpen, setSavedPinsOpen] = useState(false);
  // Pin suggestions: null = closed, otherwise { loading, error, data }
  const [suggestions, setSuggestions] = useState(null);
  // Vendor demand dashboard: null = closed, otherwise { open, loading, syncing, error, syncResult, data }
  const [vendorDemand, setVendorDemand] = useState(null);
  const [addSceneOpen, setAddSceneOpen] = useState(false);
  const [addScenePreset, setAddScenePreset] = useState(null); // { style, roomType } when opened from a coverage gap
  const [coverage, setCoverage] = useState(null); // { open, loading, error, data }
  const [imageRulesOpen, setImageRulesOpen] = useState(false);
  const [twistsOpen, setTwistsOpen] = useState(false);
  const [surrealOpen, setSurrealOpen] = useState(false);
  const [trying, setTrying] = useState(null); // surreal set name being tried (card being added on top)
  const [storyVideoOpen, setStoryVideoOpen] = useState(false);
  const [pinAnalyticsOpen, setPinAnalyticsOpen] = useState(false);
  const [pinHistoryOpen, setPinHistoryOpen] = useState(false); // ☰ → Pin Log (pinLogOpen is the debug panel)
  const [savedPins, setSavedPins] = useState([]);
  const [savedPinDraft, setSavedPinDraft] = useState(null); // draft open in the review modal, has .id
  const [savedPinBusy, setSavedPinBusy] = useState(null); // 'posting' | 'saving' | null
  const [savedPinError, setSavedPinError] = useState(null);
  const [savedPinNotice, setSavedPinNotice] = useState(null); // { pinUrl } after a successful post
  // Pinterest debug log
  const [pinLogs, setPinLogs] = useState([]);
  const [pinLogOpen, setPinLogOpen] = useState(false);
  const pinLog = useCallback((level, msg, data) => {
    const entry = { ts: new Date().toLocaleTimeString(), level, msg, data: data ?? null };
    setPinLogs((prev) => [...prev.slice(-99), entry]);
    if (level === 'error') console.error(`[pin] ${msg}`, data);
    else console.log(`[pin] ${msg}`, data ?? '');
  }, []);

  const fetchSavedPins = useCallback(async () => {
    try {
      const res = await fetch('/api/pinterest/saved');
      if (res.ok) setSavedPins(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { fetchSavedPins(); }, [fetchSavedPins]);

  async function openSavedPin(pin) {
    setMenuOpen(false);
    setSavedPinError(null);
    setSavedPinNotice(null);
    setSavedPinDraft({
      id: pin.id,
      imageUrl: `/api/pinterest/saved/${pin.id}/image`,
      title: pin.title, body: pin.body, hashtags: pin.hashtags, topics: pin.topics || '', pattern: pin.pattern || null, altText: pin.altText,
      link: pin.link || '', boardId: pin.boardId || '',
      library: criteria?.pinterestHashtags ?? [], loading: false, error: null,
      products: pin.tagProducts ?? [],
    });
    // Board list and hashtag library may not be loaded yet if the Pinterest / hashtag panels were never opened
    if (pinterestBoards.length === 0 && pinterestStatus?.connected) {
      fetch('/api/pinterest/boards').then((r) => (r.ok ? r.json() : [])).then(setPinterestBoards).catch(() => {});
    }
    if (!criteria) {
      fetch('/api/config').then((r) => r.json()).then((c) => {
        setCriteria(c);
        setSavedPinDraft((d) => d && ({ ...d, library: c.pinterestHashtags ?? [] }));
      }).catch(() => {});
    }
  }

  function savedPinFields(draft) {
    const { title, body, hashtags, topics, pattern, altText, link, boardId, products } = draft;
    return { title, body, hashtags, topics, pattern, altText, link, boardId, tagProducts: products ?? [] };
  }

  async function saveSavedPinChanges(draft) {
    setSavedPinBusy('saving');
    setSavedPinError(null);
    try {
      const res = await fetch(`/api/pinterest/saved/${draft.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedPinFields(draft)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setSavedPinDraft(null);
      await fetchSavedPins();
    } catch (err) {
      setSavedPinError(err.message);
    } finally {
      setSavedPinBusy(null);
    }
  }

  async function postSavedPin(draft) {
    setSavedPinBusy('posting');
    setSavedPinError(null);
    try {
      const res = await fetch(`/api/pinterest/saved/${draft.id}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedPinFields(draft)),
      });
      const data = await res.json();
      if (!res.ok) {
        pinLog('error', `Saved pin post failed: ${data.error}`, data);
        setSavedPinError(pinErrorText(pinErrorCode(data)));
        if (data.authError) fetchPinterestStatus();
        await fetchSavedPins(); // edits were stored before posting
        return;
      }
      pinLog('info', `Saved pin posted: ${data.pinUrl}`, data);
      setSavedPinDraft(null);
      setSavedPinNotice({ pinUrl: data.pinUrl, tagSummary: pinTagSummary(data.tagging) });
      await fetchSavedPins();
    } catch (err) {
      setSavedPinError(err.message);
    } finally {
      setSavedPinBusy(null);
    }
  }

  async function deleteSavedPin(pin) {
    if (!confirm(`Delete saved pin "${pin.title || 'Untitled'}"?`)) return;
    await fetch(`/api/pinterest/saved/${pin.id}`, { method: 'DELETE' }).catch(() => {});
    await fetchSavedPins();
  }

  async function openMenu() {
    setMenuOpen(true);
    if (!criteria) {
      try {
        const res = await fetch('/api/config');
        const data = await res.json();
        setCriteria(data);
      } catch {
        setCriteria({ includeVendors: [], excludeTags: [], requireInventory: true, maxImagesPerProduct: 3 });
      }
    }
  }

  async function saveCriteria() {
    setCriteriaSaving(true);
    setCriteriaSaved(false);
    setCriteriaError(null);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(criteria),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setCriteria(data);
      setCriteriaSaved(true);
      setTimeout(() => setCriteriaSaved(false), 2500);
    } catch (err) {
      setCriteriaError(err.message);
    } finally {
      setCriteriaSaving(false);
    }
  }

  async function saveAccessories() {
    setAccessoriesSaving(true);
    setAccessoriesSaved(false);
    setAccessoriesError(null);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessories: criteria.accessories }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setCriteria((c) => ({ ...c, accessories: data.accessories }));
      setAccessoriesSaved(true);
      setTimeout(() => setAccessoriesSaved(false), 2500);
    } catch (err) {
      setAccessoriesError(err.message);
    } finally {
      setAccessoriesSaving(false);
    }
  }

  function addHashtags(text) {
    const parsed = parseHashtags(text);
    if (!parsed.length) return;
    setCriteria((c) => ({ ...c, pinterestHashtags: dedupeHashtags([...(c.pinterestHashtags ?? []), ...parsed]) }));
  }

  async function uploadHashtagFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    addHashtags(await file.text());
  }

  async function saveHashtags() {
    setHashtagsSaving(true);
    setHashtagsSaved(false);
    setHashtagsError(null);
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinterestHashtags: criteria.pinterestHashtags ?? [] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setCriteria((c) => ({ ...c, pinterestHashtags: data.pinterestHashtags }));
      setHashtagsSaved(true);
      setTimeout(() => setHashtagsSaved(false), 2500);
    } catch (err) {
      setHashtagsError(err.message);
    } finally {
      setHashtagsSaving(false);
    }
  }

  // Fetch Pinterest status on mount and when window regains focus (after OAuth redirect)
  const fetchPinterestStatus = useCallback(async () => {
    pinLog('info', 'Checking Pinterest status…');
    try {
      const res = await fetch('/api/pinterest/status?validate=1');
      const data = await res.json();
      setPinterestStatus(data);
      pinLog(data.valid === false ? 'warn' : 'info', `Status: connected=${data.connected} valid=${data.valid} user=${data.username ?? '—'} host=${data.apiHost ?? '—'}`, data);
      if (data.valid && data.canWrite === false) {
        pinLog('warn', 'Token is READ-ONLY — missing write scopes. Use OAuth "Connect to Pinterest" to get write access.');
      } else if (data.valid && data.canWrite) {
        pinLog('info', `Scopes: ${(data.scopes || []).join(', ')}`);
      }
      if (data.connected && data.valid !== false && pinterestBoards.length === 0) {
        pinLog('info', 'Fetching boards…');
        const bRes = await fetch('/api/pinterest/boards');
        if (bRes.ok) {
          const boards = await bRes.json();
          setPinterestBoards(boards);
          pinLog('info', `Loaded ${boards.length} board(s)`);
        } else {
          pinLog('error', `Boards fetch failed: ${bRes.status}`);
        }
      }
    } catch (err) {
      pinLog('error', 'Status check failed', err.message);
    }
  }, [pinterestBoards.length, pinLog]);

  useEffect(() => {
    fetchPinterestStatus();
    const onFocus = () => fetchPinterestStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchPinterestStatus]);

  useEffect(() => {
    // Retry while the scene sheet can't be read (slow Google Sheets fetch, dev server recompiling)
    let cancelled = false;
    let timer;
    async function loadOptions(attempt = 0) {
      try {
        const data = await fetch('/api/options').then((r) => r.json());
        if (cancelled) return;
        setStyleOptions(data.styles ?? []);
        setRoomTypeOptions(data.roomTypes ?? []);
        setRoomNameOptions(data.roomNames ?? []);
        setCombinationNames(data.combinationNames ?? []);
        setAccessoriesList(data.accessoriesList ?? []);
        if (data.scenesLoaded !== false) return;
        console.warn('[options] Scene sheet unavailable, retrying');
      } catch (err) {
        console.warn('[options] Load failed:', err.message);
      }
      if (!cancelled && attempt < 5) timer = setTimeout(() => loadOptions(attempt + 1), 3000 * (attempt + 1));
    }
    loadOptions();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  // Sheet rows missing a name, styles, or room types are never picked: offer a one-click fill
  const [untaggedScenes, setUntaggedScenes] = useState([]);
  const [sceneFill, setSceneFill] = useState(null); // { running } | { results } | { error }

  useEffect(() => {
    fetch('/api/scenes/autotag').then((r) => r.json())
      .then((data) => setUntaggedScenes(data.scenes ?? []))
      .catch((err) => console.warn('[autotag] Check failed:', err.message));
  }, []);

  async function fillSceneTags() {
    setSceneFill({ running: true });
    try {
      const data = await fetch('/api/scenes/autotag', { method: 'POST' }).then((r) => r.json());
      if (data.error) throw new Error(data.error);
      setSceneFill({ results: data.results });
      const failed = new Set(data.results.filter((r) => r.error).map((r) => r.dataRow));
      setUntaggedScenes((list) => list.filter((s) => failed.has(s.dataRow)));
      // New names and tags go straight into the filter dropdowns
      const options = await fetch('/api/options').then((r) => r.json());
      if (options.scenesLoaded !== false) {
        setStyleOptions(options.styles ?? []);
        setRoomTypeOptions(options.roomTypes ?? []);
        setRoomNameOptions(options.roomNames ?? []);
      }
    } catch (err) {
      setSceneFill({ error: err.message });
    }
  }

  function createAllImages(aspect) {
    setBulkMenuOpen(false);
    setBulk({ id: Date.now(), aspect, total: rooms.length, done: 0 });
  }

  // One click: a 2:3 pin image for every card that doesn't have one yet; the rest queue 2 at a time
  const needPinImage = rooms.filter((r) => roomImages[r.uid]?.aspect !== '2:3');
  function createMissingPinImages() {
    setBulk({ id: Date.now(), aspect: '2:3', total: needPinImage.length, done: 0, uids: new Set(needPinImage.map((r) => r.uid)) });
  }

  // Zip of just the rendered images (metadata stripped), saved through the browser
  async function downloadAllImages() {
    const images = rooms.map((r) => roomImages[r.uid]).filter(Boolean);
    if (images.length === 0) return;
    setZipping(true);
    try {
      const res = await fetch('/api/download-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images }),
      });
      if (!res.ok) throw new Error(await res.text());
      const skipped = Number(res.headers.get('X-Skipped') || 0);
      downloadBlob(await res.blob(), `room-images-${new Date().toISOString().slice(0, 10)}.zip`);
      if (skipped) alert(`${skipped} image${skipped === 1 ? '' : 's'} couldn't be fetched and were left out.`);
    } catch (err) {
      alert(`Download failed: ${err.message}`);
    } finally {
      setZipping(false);
    }
  }

  function setFilter(key, value) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  function clearFilters() {
    setFilters(defaultFilters());
  }

  const hasActiveFilters =
    filters.featuredProducts.some(p => p) ||
    Object.keys(DEFAULT_FILTERS).some((k) => k !== 'featuredProducts' && filters[k] !== DEFAULT_FILTERS[k]);

  async function loadSuggestions(refresh = false) {
    setSuggestions((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fetch(`/api/pinterest/suggestions${refresh ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load suggestions');
      setSuggestions({ loading: false, error: null, data });
    } catch (err) {
      setSuggestions((s) => ({ ...s, loading: false, error: err.message }));
    }
  }

  async function loadCoverage() {
    setCoverage((c) => ({ ...c, open: true, loading: true, error: null }));
    try {
      const res = await fetch('/api/scenes/coverage');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load coverage');
      setCoverage({ open: true, loading: false, error: null, data });
    } catch (err) {
      setCoverage((c) => ({ ...c, loading: false, error: err.message }));
    }
  }

  async function loadVendorDemand(refresh = false) {
    setVendorDemand((v) => ({ ...v, open: true, loading: true, error: null }));
    try {
      const res = await fetch(`/api/vendor/demand${refresh ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load vendor demand');
      setVendorDemand((v) => ({ ...v, loading: false, data }));
    } catch (err) {
      setVendorDemand((v) => ({ ...v, loading: false, error: err.message }));
    }
  }

  async function syncVendorFeed() {
    setVendorDemand((v) => ({ ...v, syncing: true, error: null, syncResult: null }));
    try {
      const res = await fetch('/api/vendor/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Sync failed');
      setVendorDemand((v) => ({ ...v, syncing: false, syncResult: data }));
      if (data.added > 0) await loadVendorDemand(true);
    } catch (err) {
      setVendorDemand((v) => ({ ...v, syncing: false, error: err.message }));
    }
  }

  function openVendorDemand() {
    setMenuOpen(false);
    if (vendorDemand?.data) setVendorDemand((v) => ({ ...v, open: true }));
    else loadVendorDemand();
  }

  function openSuggestions() {
    setMenuOpen(false);
    setSuggestions((s) => ({ ...(s ?? { loading: true }), open: true }));
    if (!suggestions?.data) loadSuggestions();
  }

  // Feature the suggested products (up to the 3 featured slots) and generate rooms around them
  function makeRoomFrom(products) {
    const slots = [...products.slice(0, 3).map(({ id, title, handle, productType, thumbnail }) => ({ id, title, handle, productType, thumbnail }))];
    while (slots.length < 3) slots.push(null);
    const next = { ...filters, featuredProducts: slots };
    setFilters(next);
    setSuggestions((s) => (s ? { ...s, open: false } : s));
    setVendorDemand((v) => (v ? { ...v, open: false } : v));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    generate(next);
  }

  // append: add the new cards above the ones on screen (Try it on a surreal set idea) instead of replacing them;
  // they carry their own generatedWith so reshuffle keeps their mode
  async function generate(source = filters, { append = false, autoAspect } = {}) {
    // Appending keeps the cards on screen (loading would unmount them)
    if (!append) setLoading(true);
    setError(null);
    if (!append) {
      setRooms([]);
      setRoomImages({});
      setBulk(null);
    }

    const activeFilters = Object.fromEntries(
      Object.entries(source).filter(([k, v]) => {
        if (k === 'featuredProducts') return false; // handled below
        return String(v).trim();
      })
    );
    const nonEmptyHandles = source.featuredProducts.filter(p => p).map(p => p.handle);
    if (nonEmptyHandles.length > 0) activeFilters.featuredProducts = nonEmptyHandles;
    if (mode !== 'standard') activeFilters.mode = mode;
    const used = { featuredHandles: nonEmptyHandles, lighting: activeFilters.lighting, camera: activeFilters.camera, mode: activeFilters.mode, looseStyle: !!activeFilters.looseStyle, coastal: !!activeFilters.coastal, scrollStop: !!activeFilters.scrollStop, surreal: !!activeFilters.surreal, surrealSet: activeFilters.surrealSet };
    if (!append) setGeneratedWith(used);

    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: activeFilters }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Unknown error');
      // Stable ids: shot packs insert cards mid-list, and index keys would remount the cards after them
      const fresh = data.map((r) => ({ ...r, uid: crypto.randomUUID(), ...(append && { generatedWith: used }), ...(autoAspect && { autoAspect }) }));
      setRooms((prev) => (append ? [...fresh, ...prev] : fresh));
    } catch (err) {
      setError(err.message);
    } finally {
      if (!append) setLoading(false);
    }
  }

  // Surreal Sets → Try it: one Coastal surreal card with that set (or idea), added on top, rendering a 2:3 right away
  async function trySurrealSet(name) {
    setSurrealOpen(false);
    setTrying(name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await generate({ ...filters, coastal: '1', surreal: '1', count: '1', surrealSet: name }, { append: true, autoAspect: '2:3' });
    setTrying(null);
  }

  return (
    <>
    <main className="max-w-7xl mx-auto px-6 py-12">
      {/* Header */}
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-stone-900">
            HTGT Room Ideas
          </h1>
          <p className="mt-2 text-stone-500 text-sm">
            Generates cohesive room vignettes from your Uttermost catalog — one per design style — with Higgsfield-ready prompts and reference images.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mode toggle */}
          <button
            onClick={() => setMode((m) => m === 'standard' ? 'fantasy' : m === 'fantasy' ? 'pinterest' : 'standard')}
            className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
              mode === 'pinterest'
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : mode === 'fantasy'
                ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            {mode === 'pinterest' ? (
              <PinterestIcon className="w-4 h-4" />
            ) : mode === 'fantasy' ? (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
              </svg>
            ) : null}
            {mode === 'pinterest' ? 'Pinterest Mode' : mode === 'fantasy' ? 'Fantasy Mode' : 'Standard Mode'}
          </button>
          <InfoTip title="Modes (click the button to switch)">
            <TipLine><b className="font-medium text-stone-800">Standard:</b> the normal run; rooms can be published to the Shopify store.</TipLine>
            <TipLine><b className="font-medium text-stone-800">Fantasy:</b> scenes come only from sheet rows tagged &ldquo;Fantasy&rdquo; in column K (styles). For fantasy sets that don&rsquo;t need the sheet, use 🪐 Surreal in the filters.</TipLine>
            <TipLine><b className="font-medium text-stone-800">Pinterest:</b> Shopify publishing is off; Create Image offers 2:3, 4:5, and 9:16, and pins can be saved locally, saved for later, or posted.</TipLine>
          </InfoTip>

          {/* Hamburger menu */}
          <div className="relative">
            <button
              onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
              className="flex flex-col justify-center items-center w-9 h-9 rounded-lg bg-stone-100 hover:bg-stone-200 transition-colors gap-1"
              aria-label="Menu"
            >
              <span className="block w-4 h-0.5 bg-stone-600 rounded-full" />
              <span className="block w-4 h-0.5 bg-stone-600 rounded-full" />
              <span className="block w-4 h-0.5 bg-stone-600 rounded-full" />
            </button>

            {menuOpen && (
              <>
                {/* Backdrop */}
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />

                {/* Dropdown */}
                <div className="absolute right-0 top-11 z-20 w-80 bg-white rounded-2xl shadow-lg border border-stone-200 overflow-hidden">
                  {/* Criteria row */}
                  <button
                    onClick={() => setCriteriaOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left"
                  >
                    <span className="text-sm font-medium text-stone-700">Query Criteria</span>
                    <svg
                      className={`w-4 h-4 text-stone-400 transition-transform ${criteriaOpen ? 'rotate-180' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Criteria panel */}
                  {criteriaOpen && criteria && (
                    <div className="border-t border-stone-100 px-4 py-4 space-y-4">
                      <p className="text-xs text-stone-400">
                        Controls which Shopify products are pulled when building rooms. Changes take effect on the next Generate.
                      </p>

                      {/* Vendors */}
                      <div>
                        <label className="block text-xs font-medium text-stone-500 mb-1.5">
                          Include vendors
                        </label>
                        <TagInput
                          tags={criteria.includeVendors ?? []}
                          onChange={(v) => setCriteria((c) => ({ ...c, includeVendors: v }))}
                          placeholder="Type vendor name, press Enter…"
                        />
                        <p className="text-xs text-stone-400 mt-1">Leave empty to include all vendors.</p>
                      </div>

                      {/* Excluded tags */}
                      <div>
                        <label className="block text-xs font-medium text-stone-500 mb-1.5">
                          Exclude tags
                        </label>
                        <TagInput
                          tags={criteria.excludeTags ?? []}
                          onChange={(v) => setCriteria((c) => ({ ...c, excludeTags: v }))}
                          placeholder="Type tag, press Enter…"
                        />
                      </div>

                      {/* Require inventory */}
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-xs font-medium text-stone-500">Require inventory</p>
                          <p className="text-xs text-stone-400">Skip products with zero stock</p>
                        </div>
                        <button
                          onClick={() => setCriteria((c) => ({ ...c, requireInventory: !c.requireInventory }))}
                          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                            criteria.requireInventory ? 'bg-stone-800' : 'bg-stone-300'
                          }`}
                        >
                          <span className={`inline-block h-4 w-4 mt-0.5 rounded-full bg-white shadow transition-transform ${
                            criteria.requireInventory ? 'translate-x-4' : 'translate-x-0.5'
                          }`} />
                        </button>
                      </div>

                      {/* Max images */}
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-xs font-medium text-stone-500">Max images per product</p>
                          <p className="text-xs text-stone-400">Used in download ZIP and Higgsfield prompt</p>
                        </div>
                        <input
                          type="number"
                          min="1"
                          max="10"
                          value={criteria.maxImagesPerProduct ?? 3}
                          onChange={(e) => setCriteria((c) => ({ ...c, maxImagesPerProduct: parseInt(e.target.value, 10) || 1 }))}
                          className="w-14 text-sm text-center text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-1 focus:ring-stone-400"
                        />
                      </div>

                      {/* How it works */}
                      <div className="border-t border-stone-100 pt-4 space-y-2">
                        <p className="text-[10px] font-semibold text-stone-500 uppercase tracking-wide">How room building works</p>
                        <div className="text-[11px] text-stone-400 space-y-1.5 leading-relaxed">
                          <p><span className="font-medium text-stone-500">1. Product pull:</span> All products matching the vendor, tag, and inventory filters above are fetched from Shopify. Products must also have a <code className="bg-stone-100 px-1 rounded text-[10px]">custom.design_style</code> metafield or they are skipped.</p>
                          <p><span className="font-medium text-stone-500">2. Style grouping:</span> Products are grouped by their design style (e.g. Coastal, Modern). Each room is built from products that share a style.</p>
                          <p><span className="font-medium text-stone-500">3. Combination matching:</span> Each room follows a product type combination from <code className="bg-stone-100 px-1 rounded text-[10px]">config.json</code> (e.g. &ldquo;Entryway&rdquo; = Console Tables + Mirrors + Table Lamps). The combo defines which <code className="bg-stone-100 px-1 rounded text-[10px]">productType</code> slots to fill. If no products exist for a required type in a given style, that combo is skipped.</p>
                          <p><span className="font-medium text-stone-500">4. Scoring:</span> Multiple candidate sets are sampled, then scored by shared styles and materials between products. A top-tier set is picked randomly so rooms are cohesive but vary each run.</p>
                          <p><span className="font-medium text-stone-500">5. Uniqueness:</span> Each product appears in at most one room per generate. Once assigned, it is excluded from subsequent rooms.</p>
                        </div>
                      </div>

                      {/* Save */}
                      {criteriaError && (
                        <p className="text-xs text-red-600">{criteriaError}</p>
                      )}
                      <button
                        onClick={saveCriteria}
                        disabled={criteriaSaving}
                        className={`w-full text-sm font-medium py-2 rounded-lg transition-colors ${
                          criteriaSaved
                            ? 'bg-green-100 text-green-800'
                            : 'bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait'
                        }`}
                      >
                        {criteriaSaved ? 'Saved' : criteriaSaving ? 'Saving…' : 'Save Criteria'}
                      </button>
                    </div>
                  )}

                  {/* Loading state */}
                  {criteriaOpen && !criteria && (
                    <div className="border-t border-stone-100 px-4 py-4 text-xs text-stone-400">
                      Loading…
                    </div>
                  )}

                  {/* Accessories row */}
                  <button
                    onClick={() => setAccessoriesOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Accessories</span>
                    <svg
                      className={`w-4 h-4 text-stone-400 transition-transform ${accessoriesOpen ? 'rotate-180' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Accessories panel */}
                  {accessoriesOpen && criteria && (
                    <div className="border-t border-stone-100 px-4 py-4 space-y-3">
                      <p className="text-xs text-stone-400">
                        Each generate randomly picks 1–2 from this list and appends them to the scene description.
                      </p>

                      {/* Existing entries */}
                      <div className="space-y-1.5 max-h-52 overflow-y-auto">
                        {(criteria.accessories ?? []).map((item, i) => (
                          <div key={i} className="flex items-start gap-2 group">
                            <p className="flex-1 text-xs text-stone-600 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 font-mono leading-relaxed">
                              {item}
                            </p>
                            <button
                              onClick={() => setCriteria((c) => ({
                                ...c,
                                accessories: c.accessories.filter((_, j) => j !== i),
                              }))}
                              className="shrink-0 mt-1.5 text-stone-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
                              title="Remove"
                            >
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          </div>
                        ))}
                        {(criteria.accessories ?? []).length === 0 && (
                          <p className="text-xs text-stone-300 italic">No accessories yet.</p>
                        )}
                      </div>

                      {/* Add new */}
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={accessoriesInput}
                          onChange={(e) => setAccessoriesInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && accessoriesInput.trim()) {
                              setCriteria((c) => ({
                                ...c,
                                accessories: [...(c.accessories ?? []), accessoriesInput.trim()],
                              }));
                              setAccessoriesInput('');
                            }
                          }}
                          placeholder="A white Porsche GT3 is visible through the windows."
                          className="flex-1 text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 font-mono placeholder:text-stone-400"
                        />
                        <button
                          onClick={() => {
                            if (accessoriesInput.trim()) {
                              setCriteria((c) => ({
                                ...c,
                                accessories: [...(c.accessories ?? []), accessoriesInput.trim()],
                              }));
                              setAccessoriesInput('');
                            }
                          }}
                          className="shrink-0 text-xs font-medium px-3 py-2 rounded-lg bg-stone-200 text-stone-600 hover:bg-stone-300 transition-colors"
                        >
                          Add
                        </button>
                      </div>

                      {/* Save */}
                      {accessoriesError && (
                        <p className="text-xs text-red-600">{accessoriesError}</p>
                      )}
                      <button
                        onClick={saveAccessories}
                        disabled={accessoriesSaving}
                        className={`w-full text-sm font-medium py-2 rounded-lg transition-colors ${
                          accessoriesSaved
                            ? 'bg-green-100 text-green-800'
                            : 'bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait'
                        }`}
                      >
                        {accessoriesSaved ? 'Saved' : accessoriesSaving ? 'Saving…' : 'Save Accessories'}
                      </button>
                    </div>
                  )}

                  {/* Pin suggestions row */}
                  <button
                    onClick={openSuggestions}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Pin Suggestions</span>
                    <span className="text-[10px] text-stone-400">What to pin next</span>
                  </button>

                  {/* Add scene row */}
                  <button
                    onClick={() => { setAddSceneOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Add Scene</span>
                    <span className="text-[10px] text-stone-400">From a room photo</span>
                  </button>

                  {/* Scene coverage row */}
                  <button
                    onClick={() => { setMenuOpen(false); coverage?.data ? setCoverage((c) => ({ ...c, open: true })) : loadCoverage(); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Scene Coverage</span>
                    <span className="text-[10px] text-stone-400">Gaps and results</span>
                  </button>

                  {/* Image rules row */}
                  <button
                    onClick={() => { setImageRulesOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Image Rules</span>
                    <span className="text-[10px] text-stone-400">Learned from rejects</span>
                  </button>

                  {/* Pin analytics row */}
                  <button
                    onClick={() => { setPinAnalyticsOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Pin Analytics</span>
                    <span className="text-[10px] text-stone-400">Every pin's numbers</span>
                  </button>

                  {/* Pin log row */}
                  <button
                    onClick={() => { setPinHistoryOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Pin Log</span>
                    <span className="text-[10px] text-stone-400">By board and date</span>
                  </button>

                  {/* Story video row */}
                  <button
                    onClick={() => { setStoryVideoOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Story Video</span>
                    <span className="text-[10px] text-stone-400">Stitch past renders</span>
                  </button>

                  {/* Signature details row */}
                  <button
                    onClick={() => { setTwistsOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Signature Details</span>
                    <span className="text-[10px] text-stone-400">The surprise in each room</span>
                  </button>

                  {/* Surreal sets row */}
                  <button
                    onClick={() => { setSurrealOpen(true); setMenuOpen(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Surreal Sets</span>
                    <span className="text-[10px] text-stone-400">Surreal homes for 🪐 mode</span>
                  </button>

                  {/* Scenes sheet row (published, read-only view of the scene library) */}
                  <a
                    href="https://docs.google.com/spreadsheets/d/e/2PACX-1vTjHCJEc5XQvvRp46F_aDH0trJc1AAYaW1SZsnKcGI7WFcgBVrgMlWfvnj4MsSU-33xjL-VZE7XRmQk/pubhtml"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">View Scenes</span>
                    <span className="text-[10px] text-stone-400">Scene sheet ↗</span>
                  </a>

                  {/* Vendor demand row */}
                  <button
                    onClick={openVendorDemand}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700">Vendor Demand</span>
                    <span className="text-[10px] text-stone-400">Uttermost sell-through</span>
                  </button>

                  {/* Saved pins row */}
                  <button
                    onClick={() => setSavedPinsOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700 flex items-center gap-2">
                      Saved Pins
                      {savedPins.length > 0 && (
                        <span className="text-[10px] font-medium text-white bg-rose-600 rounded-full px-1.5 py-0.5 leading-none">{savedPins.length}</span>
                      )}
                    </span>
                    <svg
                      className={`w-4 h-4 text-stone-400 transition-transform ${savedPinsOpen ? 'rotate-180' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Saved pins panel */}
                  {savedPinsOpen && (
                    <div className="border-t border-stone-100 px-4 py-3 space-y-2 max-h-96 overflow-y-auto">
                      {savedPins.length === 0 && (
                        <p className="text-xs text-stone-300 italic">No saved pins. Use “Save for later” in the pin review.</p>
                      )}
                      {savedPins.map((pin) => (
                        <div key={pin.id} className="flex gap-3 items-start group">
                          <button onClick={() => openSavedPin(pin)} className="shrink-0" title="Review & post">
                            <img
                              src={`/api/pinterest/saved/${pin.id}/image`}
                              alt={pin.altText || pin.title}
                              className="w-12 h-[72px] object-cover rounded-md bg-stone-100"
                            />
                          </button>
                          <div className="flex-1 min-w-0">
                            <button onClick={() => openSavedPin(pin)} className="block text-left w-full">
                              <p className="text-xs font-medium text-stone-700 line-clamp-2">{pin.title || 'Untitled pin'}</p>
                              <p className="text-[10px] text-stone-400 mt-0.5">
                                {pin.roomName ? `${pin.roomName} · ` : ''}{new Date(pin.savedAt).toLocaleDateString()}
                              </p>
                            </button>
                            <div className="flex gap-3 mt-1">
                              <button onClick={() => openSavedPin(pin)} className="text-[11px] font-medium text-rose-600 hover:underline">
                                Review & post
                              </button>
                              <button onClick={() => deleteSavedPin(pin)} className="text-[11px] text-stone-400 hover:text-red-500">
                                Delete
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Pinterest hashtags row */}
                  <button
                    onClick={() => setHashtagsOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700 flex items-center gap-2">
                      Pinterest Hashtags
                      {(criteria?.pinterestHashtags ?? []).length > 0 && (
                        <span className="text-[10px] font-normal text-stone-400">{criteria.pinterestHashtags.length}</span>
                      )}
                    </span>
                    <svg
                      className={`w-4 h-4 text-stone-400 transition-transform ${hashtagsOpen ? 'rotate-180' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Pinterest hashtags panel */}
                  {hashtagsOpen && criteria && (
                    <div className="border-t border-stone-100 px-4 py-4 space-y-3">
                      <p className="text-xs text-stone-400">
                        Each pin gets up to 3 specific hashtags picked from this library to match the room. Leave it empty to let Claude write its own.
                      </p>

                      {/* Add / paste */}
                      <textarea
                        value={hashtagsInput}
                        onChange={(e) => setHashtagsInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            addHashtags(hashtagsInput);
                            setHashtagsInput('');
                          }
                        }}
                        rows={2}
                        placeholder="#IndustrialDecor #LoftLiving, mid century modern…"
                        className="w-full text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 font-mono placeholder:text-stone-400 resize-none"
                      />
                      <div className="flex gap-2">
                        <button
                          onClick={() => { addHashtags(hashtagsInput); setHashtagsInput(''); }}
                          disabled={!hashtagsInput.trim()}
                          className="flex-1 text-xs font-medium px-3 py-2 rounded-lg bg-stone-200 text-stone-600 hover:bg-stone-300 disabled:opacity-50 transition-colors"
                        >
                          Add
                        </button>
                        <label className="flex-1 text-center cursor-pointer text-xs font-medium px-3 py-2 rounded-lg bg-stone-200 text-stone-600 hover:bg-stone-300 transition-colors">
                          Upload .txt / .csv
                          <input type="file" accept=".txt,.csv,text/plain,text/csv" onChange={uploadHashtagFile} className="hidden" />
                        </label>
                      </div>

                      {/* Library */}
                      {(criteria.pinterestHashtags ?? []).length > 8 && (
                        <input
                          type="text"
                          value={hashtagsFilter}
                          onChange={(e) => setHashtagsFilter(e.target.value)}
                          placeholder="Filter…"
                          className="w-full text-xs text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-stone-400 placeholder:text-stone-400"
                        />
                      )}
                      <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto">
                        {(criteria.pinterestHashtags ?? [])
                          .filter((t) => t.toLowerCase().includes(hashtagsFilter.trim().toLowerCase().replace(/^#/, '')))
                          .map((tag) => (
                            <span key={tag} className="inline-flex items-center gap-1 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-full pl-2.5 pr-1 py-0.5">
                              {tag}
                              <button
                                onClick={() => setCriteria((c) => ({
                                  ...c,
                                  pinterestHashtags: c.pinterestHashtags.filter((t) => t !== tag),
                                }))}
                                className="text-rose-300 hover:text-red-600 transition-colors"
                                title="Remove"
                              >
                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                            </span>
                          ))}
                        {(criteria.pinterestHashtags ?? []).length === 0 && (
                          <p className="text-xs text-stone-300 italic">No hashtags yet.</p>
                        )}
                      </div>
                      {(criteria.pinterestHashtags ?? []).length > 0 && (
                        <button
                          onClick={() => { if (confirm('Remove all hashtags from the library?')) setCriteria((c) => ({ ...c, pinterestHashtags: [] })); }}
                          className="text-xs text-stone-400 hover:text-red-500 transition-colors"
                        >
                          Clear all
                        </button>
                      )}

                      {/* Save */}
                      {hashtagsError && (
                        <p className="text-xs text-red-600">{hashtagsError}</p>
                      )}
                      <button
                        onClick={saveHashtags}
                        disabled={hashtagsSaving}
                        className={`w-full text-sm font-medium py-2 rounded-lg transition-colors ${
                          hashtagsSaved
                            ? 'bg-green-100 text-green-800'
                            : 'bg-stone-900 text-white hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait'
                        }`}
                      >
                        {hashtagsSaved ? 'Saved' : hashtagsSaving ? 'Saving…' : 'Save Hashtags'}
                      </button>
                    </div>
                  )}

                  {/* Pinterest row */}
                  <button
                    onClick={() => setPinterestOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-4 py-3 hover:bg-stone-50 transition-colors text-left border-t border-stone-100"
                  >
                    <span className="text-sm font-medium text-stone-700 flex items-center gap-2">
                      <PinterestIcon className="w-4 h-4 text-rose-500" />
                      Pinterest
                      {pinterestStatus?.connected && pinterestStatus?.valid !== false && (
                        <span className={`w-2 h-2 rounded-full inline-block ${pinterestStatus.canWrite === false ? 'bg-amber-500' : 'bg-green-500'}`} title={pinterestStatus.canWrite === false ? 'Read-only' : 'Connected'} />
                      )}
                      {pinterestStatus?.connected && pinterestStatus?.valid === false && (
                        <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" title="Session expired" />
                      )}
                    </span>
                    <svg
                      className={`w-4 h-4 text-stone-400 transition-transform ${pinterestOpen ? 'rotate-180' : ''}`}
                      fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Pinterest panel */}
                  {pinterestOpen && (
                    <div className="border-t border-stone-100 px-4 py-4 space-y-3">
                      {/* Expired session warning */}
                      {pinterestStatus?.connected && pinterestStatus?.valid === false && (
                        <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 px-3 py-2 rounded-lg">
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          <span>Session expired{pinterestStatus.reason ? ` (${pinterestStatus.reason})` : ''} — reconnect or paste a new token below.</span>
                        </div>
                      )}

                      {/* Connected + valid */}
                      {pinterestStatus?.connected && pinterestStatus?.valid !== false && (
                        <>
                          <div className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg ${pinterestStatus.canWrite === false ? 'text-amber-700 bg-amber-50' : 'text-green-700 bg-green-50'}`}>
                            <span className={`w-2 h-2 rounded-full ${pinterestStatus.canWrite === false ? 'bg-amber-500' : 'bg-green-500'}`} />
                            <span>
                              Connected to Pinterest{pinterestStatus.username ? ` as ${pinterestStatus.username}` : ''}
                              {pinterestStatus.canWrite === false && <><br /><strong>Read-only token</strong> — use OAuth below to get write access</>}
                            </span>
                          </div>

                          {/* Board picker */}
                          <div>
                            <label className="block text-xs font-medium text-stone-500 mb-1.5">Board</label>
                            <select
                              value={pinterestBoard}
                              onChange={(e) => setPinterestBoard(e.target.value)}
                              className="w-full text-sm text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400"
                            >
                              <option value="">Select a board…</option>
                              {pinterestBoards.map((b) => (
                                <option key={b.id} value={b.id}>{b.name}</option>
                              ))}
                            </select>
                            <button
                              onClick={async () => {
                                setPinterestLoading(true);
                                try {
                                  const res = await fetch('/api/pinterest/boards');
                                  if (res.ok) setPinterestBoards(await res.json());
                                } catch { /* ignore */ }
                                finally { setPinterestLoading(false); }
                              }}
                              disabled={pinterestLoading}
                              className="text-xs text-rose-600 hover:underline mt-1"
                            >
                              {pinterestLoading ? 'Loading boards…' : 'Refresh boards'}
                            </button>
                          </div>
                        </>
                      )}

                      {/* OAuth connect button — shown when disconnected or expired */}
                      {(!pinterestStatus?.connected || pinterestStatus?.valid === false) && pinterestStatus?.hasCredentials && (
                        <button
                          onClick={async () => {
                            setPinterestLoading(true);
                            try {
                              const res = await fetch('/api/pinterest/auth');
                              const data = await res.json();
                              if (data.authUrl) window.open(data.authUrl, '_blank');
                            } catch { /* ignore */ }
                            finally { setPinterestLoading(false); }
                          }}
                          disabled={pinterestLoading}
                          className="w-full text-sm font-medium py-2 rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                        >
                          <PinterestIcon className="w-4 h-4" />
                          {pinterestLoading ? 'Loading…' : pinterestStatus?.connected ? 'Reconnect to Pinterest' : 'Connect to Pinterest'}
                        </button>
                      )}

                      {/* No credentials hint */}
                      {!pinterestStatus?.hasCredentials && !pinterestStatus?.connected && (
                        <p className="text-xs text-stone-400">
                          Add <code className="bg-stone-100 px-1 rounded text-[10px]">PINTEREST_APP_ID</code> and <code className="bg-stone-100 px-1 rounded text-[10px]">PINTEREST_APP_SECRET</code> to <code className="bg-stone-100 px-1 rounded text-[10px]">.env.local</code> to enable OAuth, or paste a token below.
                        </p>
                      )}

                      {/* Manual token input — always available */}
                      <div className="border-t border-stone-100 pt-3">
                        <label className="block text-xs font-medium text-stone-500 mb-1.5">
                          Paste access token
                        </label>
                        <p className="text-[10px] text-stone-400 mb-1.5">
                          From the Pinterest developer dashboard. Works without OAuth app credentials.
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={pinterestTokenInput}
                            onChange={(e) => { setPinterestTokenInput(e.target.value); setPinterestTokenError(null); }}
                            placeholder="pina_…"
                            className="flex-1 text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 font-mono placeholder:text-stone-400"
                          />
                          <button
                            onClick={async () => {
                              if (!pinterestTokenInput.trim()) return;
                              setPinterestLoading(true);
                              setPinterestTokenError(null);
                              pinLog('info', 'Saving token from menu…');
                              try {
                                const res = await fetch('/api/pinterest/token', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ accessToken: pinterestTokenInput.trim() }),
                                });
                                const data = await res.json();
                                if (!res.ok) throw new Error(data.error ?? 'Save failed');
                                if (!data.valid) {
                                  pinLog('warn', `Token invalid: ${data.reason}`, data);
                                  setPinterestTokenError(`Token saved but invalid: ${data.reason || 'unknown error'}`);
                                } else {
                                  pinLog('info', `Token valid: user=${data.username ?? '—'}`, data);
                                  setPinterestTokenInput('');
                                }
                                // Refresh status either way
                                await fetchPinterestStatus();
                              } catch (err) {
                                pinLog('error', `Token save error: ${err.message}`);
                                setPinterestTokenError(err.message);
                              } finally {
                                setPinterestLoading(false);
                              }
                            }}
                            disabled={pinterestLoading || !pinterestTokenInput.trim()}
                            className="shrink-0 text-xs font-medium px-3 py-2 rounded-lg bg-stone-800 text-white hover:bg-stone-700 disabled:opacity-50 transition-colors"
                          >
                            {pinterestLoading ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                        {pinterestTokenError && (
                          <p className="text-xs text-red-600 mt-1.5">{pinterestTokenError}</p>
                        )}
                      </div>

                      {/* Disconnect — shown when connected */}
                      {pinterestStatus?.connected && (
                        <button
                          onClick={async () => {
                            try {
                              await fetch('/api/pinterest/disconnect', { method: 'POST' });
                              setPinterestStatus({ ...pinterestStatus, connected: false, valid: undefined, username: undefined });
                              setPinterestBoards([]);
                              setPinterestBoard('');
                            } catch { /* ignore */ }
                          }}
                          className="text-xs text-stone-400 hover:text-red-500 transition-colors"
                        >
                          Disconnect Pinterest
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Fantasy mode banner */}
      {mode === 'fantasy' && (
        <div className="mb-6 px-4 py-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center gap-3 text-sm text-indigo-700">
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
          </svg>
          <span>Fantasy mode — scene templates are drawn from rows tagged with &ldquo;Fantasy&rdquo; in column K (styles).</span>
        </div>
      )}

      {/* Pinterest mode banner */}
      {mode === 'pinterest' && (
        <div className="mb-6 px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-3 text-sm text-rose-700">
          <PinterestIcon className="w-4 h-4 shrink-0" />
          <span>Pinterest mode — Shopify publishing is disabled. Create Image lets you pick Pinterest (2:3), Portrait (4:5), or Story (9:16); pins can be saved locally, saved for later, or posted directly.</span>
        </div>
      )}

      {/* Featured product banner */}
      {filters.featuredProducts.some(p => p) && (
        <div className="mb-6 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-3 text-sm text-amber-700">
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
          </svg>
          <span>Featured product mode —{' '}
            {filters.featuredProducts.filter(p => p).map((p, i) => (
              <span key={i}>{i > 0 && ', '}<code className="font-mono text-xs bg-amber-100 px-1 py-0.5 rounded">{p.title}</code></span>
            ))} will appear in every generated room.</span>
        </div>
      )}

      {/* Filters */}
      <div className="mb-6 p-4 bg-white border border-stone-200 rounded-xl">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-stone-500 uppercase tracking-wide mr-1">
            Pin
          </span>

          <select
            value={filters.designStyle}
            onChange={(e) => setFilter('designStyle', e.target.value)}
            className={selectClass}
          >
            <option value="">Any style</option>
            {styleOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            value={filters.roomType}
            onChange={(e) => setFilter('roomType', e.target.value)}
            className={selectClass}
          >
            <option value="">Any room type</option>
            {roomTypeOptions.map((t, i) => (
              <option key={`${t}-${i}`} value={t}>{t}</option>
            ))}
          </select>

          <select
            value={filters.roomName}
            onChange={(e) => setFilter('roomName', e.target.value)}
            className={selectClass}
          >
            <option value="">Any scene</option>
            {roomNameOptions.map((n, i) => (
              <option key={`${n}-${i}`} value={n}>{n}</option>
            ))}
          </select>

          <input
            type="text"
            value={filters.lighting}
            onChange={(e) => setFilter('lighting', e.target.value)}
            placeholder="Lighting override…"
            className={inputClass}
          />

          <input
            type="text"
            value={filters.camera}
            onChange={(e) => setFilter('camera', e.target.value)}
            placeholder="Camera override…"
            className={inputClass}
          />

          <div className="flex items-center gap-2 ml-2 pl-3 border-l border-stone-200">
            <span className="text-xs font-medium text-stone-500 uppercase tracking-wide whitespace-nowrap">
              Featured
            </span>
            {filters.featuredProducts.map((picked, idx) => (
              <ProductSearchPicker
                key={`fp-${idx}`}
                value={picked}
                onChange={(p) => {
                  const next = [...filters.featuredProducts];
                  next[idx] = p;
                  setFilter('featuredProducts', next);
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-2 ml-2 pl-3 border-l border-stone-200">
            <span className="text-xs font-medium text-stone-500 uppercase tracking-wide whitespace-nowrap">
              # Rooms
            </span>
            <input
              type="number"
              min="1"
              max="50"
              value={filters.count}
              onChange={(e) => setFilter('count', e.target.value)}
              placeholder="Default"
              className="text-sm text-stone-700 bg-white border border-stone-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-stone-400 placeholder:text-stone-400 w-24"
            />
          </div>

          <div className="flex items-center gap-2 ml-2 pl-3 border-l border-stone-200">
            <span className="text-xs font-medium text-stone-500 uppercase tracking-wide whitespace-nowrap">
              Products
            </span>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => setFilter('productCount', n)}
                  className={`w-7 h-7 text-xs font-medium rounded-md transition-colors ${
                    filters.productCount === n
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <label
            className="flex items-center gap-1.5 ml-2 pl-3 border-l border-stone-200 text-xs text-stone-600 cursor-pointer whitespace-nowrap"
          >
            <input
              type="checkbox"
              checked={!!filters.looseStyle}
              onChange={(e) => setFilter('looseStyle', e.target.checked ? '1' : '')}
              className="rounded border-stone-300"
            />
            Any style products
            <InfoTip title="Any style products">
              <TipLine>Product slots your style has nothing for are filled with products from other design styles.</TipLine>
              <TipLine>Each product&rsquo;s ‹ › arrows list the in-style options first, then up to 15 from other styles, marked with their styles.</TipLine>
              <TipLine>Decor slots still use in-style products when there are any.</TipLine>
            </InfoTip>
          </label>

          <label
            className="flex items-center gap-1.5 ml-2 pl-3 border-l border-stone-200 text-xs text-stone-600 cursor-pointer whitespace-nowrap"
          >
            <input
              type="checkbox"
              checked={!!filters.coastal}
              onChange={(e) => setFilter('coastal', e.target.checked ? '1' : '')}
              className="rounded border-stone-300"
            />
            🌊 Coastal mode
            <InfoTip title="🌊 Coastal mode">
              <TipLine>Every room blends Coastal with its own style, e.g. Coastal Traditional.</TipLine>
              <TipLine>Products, decor, and scenes can come from either style, and the arrows offer both. Scenes tagged with both styles are favored.</TipLine>
              <TipLine>Adds coastal daylight, natural fibers, bleached wood, and a muted sea palette, with no nautical props.</TipLine>
            </InfoTip>
          </label>

          <label
            className="flex items-center gap-1.5 ml-2 pl-3 border-l border-stone-200 text-xs text-stone-600 cursor-pointer whitespace-nowrap"
          >
            <input
              type="checkbox"
              checked={!!filters.scrollStop}
              onChange={(e) => setFilter('scrollStop', e.target.checked ? '1' : '')}
              className="rounded border-stone-300"
            />
            ⚡ Scroll stopper
            <InfoTip title="⚡ Scroll stopper">
              <TipLine>Built for Pinterest, where calm, evenly lit rooms got almost no impressions.</TipLine>
              <TipLine>Swaps in dramatic light (blue hour, raking sun, lamp-lit evening, or one moody window), a rich editorial grade with one bold color, and a vertical crop made for the feed.</TipLine>
              <TipLine>The signature detail comes from the bolder sections only: architecture, color and surface, unexpected objects.</TipLine>
              <TipLine>Your Lighting and Camera filters still win. Pins are marked ⚡ in the Pin Log so you can compare results.</TipLine>
            </InfoTip>
          </label>

          <label
            className="flex items-center gap-1.5 ml-2 pl-3 border-l border-stone-200 text-xs text-stone-600 cursor-pointer whitespace-nowrap"
          >
            <input
              type="checkbox"
              checked={!!filters.surreal}
              onChange={(e) => setFilter('surreal', e.target.checked ? '1' : '')}
              className="rounded border-stone-300"
            />
            🪐 Surreal
            <InfoTip title="🪐 Surreal">
              <TipLine>Puts the products in a surreal but liveable home shaped by one natural feature: a villa carved from a chalk cliff, a living room ending at a canyon lily pond, a courtyard half-buried in a dune.</TipLine>
              <TipLine>Indoors and outdoors blend, with small traces of life (a newspaper open on the crossword, sandals by the door).</TipLine>
              <TipLine>Sets come from ☰ → Surreal Sets, where you can add your own from a photo. No two rooms in a run share a set, and sets you keep come up more often.</TipLine>
              <TipLine>No decor products, filler decor, or signature detail: the set is the surprise.</TipLine>
              <TipLine>Takes over from Scroll stopper. Best with 1 or 2 products. Pins are marked 🪐 in the Pin Log.</TipLine>
            </InfoTip>
          </label>

          {hasActiveFilters && (
            <button
              onClick={clearFilters}
              className="text-xs text-stone-400 hover:text-stone-600 transition-colors ml-1"
            >
              Clear all
            </button>
          )}
        </div>
      </div>

      {/* Generate button */}
      <div className="flex items-center gap-4 mb-10">
        <button
          onClick={() => generate()}
          disabled={loading}
          className="px-6 py-3 bg-stone-900 text-white text-sm font-medium rounded-xl hover:bg-stone-700 disabled:opacity-50 disabled:cursor-wait transition-colors"
        >
          {loading ? 'Fetching rooms…' : rooms.length > 0 ? 'Regenerate Rooms' : 'Generate Rooms'}
        </button>

        {rooms.length > 0 && !loading && (
          <span className="text-sm text-stone-400">
            {rooms.length} room{rooms.length !== 1 ? 's' : ''} generated
          </span>
        )}

        {rooms.length > 0 && !loading && (
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={createMissingPinImages}
              disabled={(!!bulk && bulk.done < bulk.total) || needPinImage.length === 0}
              title="Renders a Pinterest 2:3 image on every card that doesn't have one yet, 2 at a time; the rest wait in the queue"
              className="px-4 py-3 bg-red-600 text-white text-sm font-medium rounded-xl hover:bg-red-500 disabled:opacity-50 transition-colors"
            >
              {needPinImage.length === 0 ? 'All cards have 2:3 ✓' : `2:3 for All (${needPinImage.length})`}
            </button>
            <div className="relative">
              <button
                onClick={() => setBulkMenuOpen((o) => !o)}
                disabled={!!bulk && bulk.done < bulk.total}
                className="px-4 py-3 bg-violet-600 text-white text-sm font-medium rounded-xl hover:bg-violet-500 disabled:opacity-60 disabled:cursor-wait transition-colors"
              >
                {bulk && bulk.done < bulk.total
                  ? `Creating ${bulk.aspect} images ${bulk.done}/${bulk.total}…`
                  : 'Create All Images ▾'}
              </button>
              {bulkMenuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setBulkMenuOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 z-20 w-60 bg-white rounded-xl shadow-lg border border-stone-200 p-1.5">
                    <p className="px-2.5 pt-1 pb-2 text-[11px] text-stone-400">One image per room ({rooms.length}), 2 at a time. Replaces each card's current image.</p>
                    {IMAGE_FORMATS.map((f) => (
                      <button
                        key={f.aspect}
                        onClick={() => createAllImages(f.aspect)}
                        className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg hover:bg-violet-50 text-left transition-colors"
                      >
                        <span className="w-7 h-9 flex items-center justify-center shrink-0">
                          <span className="block border-2 border-violet-500 rounded-sm" style={{ aspectRatio: f.aspect.replace(':', '/'), height: '100%' }} />
                        </span>
                        <span className="flex-1">
                          <span className="block text-sm font-medium text-stone-800">{f.label} <span className="text-stone-400 font-normal">{f.aspect.replace(':', '×')}</span></span>
                          <span className="block text-[11px] text-stone-400">{f.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <button
              onClick={downloadAllImages}
              disabled={zipping || Object.keys(roomImages).length === 0}
              className="px-4 py-3 bg-stone-900 text-white text-sm font-medium rounded-xl hover:bg-stone-700 disabled:opacity-40 transition-colors"
            >
              {zipping ? 'Zipping…' : `Download All Images (${Object.keys(roomImages).length})`}
            </button>
          </div>
        )}
      </div>

      {/* Untagged scene rows */}
      {(untaggedScenes.length > 0 || sceneFill?.results || sceneFill?.error) && (
        <UntaggedScenesBanner
          scenes={untaggedScenes}
          fill={sceneFill}
          onFill={fillSceneTags}
          onDismiss={() => setSceneFill(null)}
        />
      )}

      {/* Error */}
      {error && (
        <div className="mb-8 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-white rounded-2xl border border-stone-200 h-96 animate-pulse" />
          ))}
        </div>
      )}

      {trying && <p className="mb-4 text-sm text-violet-700">🪐 Building a card for &ldquo;{trying}&rdquo;…</p>}

      {/* Room cards */}
      {!loading && rooms.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {rooms.map((room, i) => (
            <RoomCard key={room.uid} room={room} mode={mode} combinationNames={combinationNames} accessoriesList={accessoriesList} generatedWith={room.generatedWith ?? generatedWith} pinterestConnected={!!(pinterestStatus?.connected && pinterestStatus?.valid !== false)} pinterestBoard={pinterestBoard || null} pinterestBoards={pinterestBoards}
                onPinterestBoardsChange={setPinterestBoards} onPinSavedForLater={fetchSavedPins} onPinterestAuthError={fetchPinterestStatus} pinLog={pinLog}
              bulkRequest={bulk && (!bulk.uids || bulk.uids.has(room.uid)) ? { id: bulk.id, aspect: bulk.aspect } : null}
              onImage={(img) => setRoomImages((m) => ({ ...m, [room.uid]: img }))}
              onBulkSettled={() => setBulk((b) => b && { ...b, done: b.done + 1 })}
              onShotPack={(shots) => setRooms((list) => {
                const at = list.findIndex((r) => r.uid === room.uid) + 1;
                return [...list.slice(0, at), ...shots.map((r) => ({ ...r, uid: crypto.randomUUID() })), ...list.slice(at)];
              })}
            />
          ))}
        </div>
      )}

      {/* Pin suggestions */}
      {suggestions && suggestions.open !== false && (
        <PinSuggestionsModal
          state={suggestions}
          onClose={() => setSuggestions((s) => ({ ...s, open: false }))}
          onRefresh={() => loadSuggestions(true)}
          onMakeRoom={makeRoomFrom}
        />
      )}

      {/* Add scene from a photo */}
      {addSceneOpen && (
        <AddSceneModal
          roomTypes={roomTypeOptions}
          styles={[...new Map([...styleOptions, ...STYLE_NAMES].map((s) => [s.toLowerCase(), s])).values()].sort()}
          preset={addScenePreset}
          onClose={() => { setAddSceneOpen(false); setAddScenePreset(null); }}
        />
      )}

      {imageRulesOpen && <ImageRulesModal onClose={() => setImageRulesOpen(false)} />}
      {twistsOpen && <TwistsModal onClose={() => setTwistsOpen(false)} />}
      {surrealOpen && <SurrealSetsModal onClose={() => setSurrealOpen(false)} onTrySet={trySurrealSet} />}
      {storyVideoOpen && <StoryVideoModal onClose={() => setStoryVideoOpen(false)} />}
      {pinAnalyticsOpen && <PinAnalyticsModal onClose={() => setPinAnalyticsOpen(false)} />}
      {pinHistoryOpen && <PinLogModal onClose={() => setPinHistoryOpen(false)} />}

      {/* Scene coverage grid */}
      {coverage?.open && !addSceneOpen && (
        <SceneCoverageModal
          state={coverage}
          onClose={() => setCoverage((c) => ({ ...c, open: false }))}
          onRefresh={loadCoverage}
          onAddScene={(preset) => { setAddScenePreset(preset); setAddSceneOpen(true); }}
        />
      )}

      {/* Vendor demand dashboard */}
      {vendorDemand?.open && (
        <VendorDemandModal
          state={vendorDemand}
          onClose={() => setVendorDemand((v) => ({ ...v, open: false }))}
          onSync={syncVendorFeed}
          onMakeRoom={makeRoomFrom}
        />
      )}

      {/* Saved pin review modal */}
      {savedPinDraft && (
        <PinReviewModal
          draft={savedPinDraft}
          onChange={setSavedPinDraft}
          boards={pinterestBoards}
          onBoardsChange={setPinterestBoards}
          busy={savedPinBusy}
          error={savedPinError}
          onClose={() => { setSavedPinDraft(null); setSavedPinError(null); }}
          onPost={() => postSavedPin(savedPinDraft)}
          onSave={() => saveSavedPinChanges(savedPinDraft)}
          saveLabel="Save changes"
        />
      )}
      {savedPinNotice && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 bg-stone-900 text-white text-sm rounded-xl shadow-lg px-4 py-3 flex items-center gap-3">
          <PinterestIcon className="w-4 h-4 text-rose-400" />
          <span>Pin posted.{savedPinNotice.tagSummary ? ` ${savedPinNotice.tagSummary}` : ''}</span>
          <a href={savedPinNotice.pinUrl} target="_blank" rel="noopener noreferrer" className="text-rose-300 hover:underline">View</a>
          <button onClick={() => setSavedPinNotice(null)} className="text-stone-400 hover:text-white" aria-label="Dismiss">✕</button>
        </div>
      )}

      {/* Empty state */}
      {!loading && rooms.length === 0 && !error && (
        <div className="text-center py-24 text-stone-300">
          <p className="text-lg">Click Generate Rooms to get started</p>
        </div>
      )}
    </main>

      {/* Pinterest debug log panel — fixed bottom-right */}
      {pinLogs.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
          <button
            onClick={() => setPinLogOpen((o) => !o)}
            className="ml-auto flex items-center gap-1.5 text-[10px] font-mono bg-stone-800 text-stone-300 px-3 py-1.5 rounded-t-lg hover:bg-stone-700 transition-colors"
          >
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${pinLogs[pinLogs.length - 1]?.level === 'error' ? 'bg-red-400' : pinLogs[pinLogs.length - 1]?.level === 'warn' ? 'bg-amber-400' : 'bg-green-400'}`} />
            Pinterest Log ({pinLogs.length})
            <span className="ml-1">{pinLogOpen ? '▼' : '▲'}</span>
          </button>
          {pinLogOpen && (
            <div className="bg-stone-900 border border-stone-700 rounded-b-lg rounded-tl-lg max-h-64 overflow-y-auto p-2 space-y-0.5">
              {pinLogs.map((entry, i) => (
                <div key={i} className={`text-[10px] font-mono leading-relaxed ${
                  entry.level === 'error' ? 'text-red-400' : entry.level === 'warn' ? 'text-amber-400' : 'text-stone-400'
                }`}>
                  <span className="text-stone-600">{entry.ts}</span>{' '}
                  <span>{entry.msg}</span>
                  {entry.data && typeof entry.data === 'object' && (
                    <details className="inline ml-1">
                      <summary className="inline cursor-pointer text-stone-600 hover:text-stone-400">data</summary>
                      <pre className="mt-0.5 text-[9px] text-stone-500 whitespace-pre-wrap break-all">{JSON.stringify(entry.data, null, 2)}</pre>
                    </details>
                  )}
                  {entry.data && typeof entry.data === 'string' && (
                    <span className="text-stone-600 ml-1">({entry.data})</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
