// Accessory products: real in-stock decor (vases, sculptures, plants…) styled into each room on
// top of its furniture combination, so the decor in the render is shoppable too. They travel as
// ordinary room products (flagged `accessory`), so they get reference images, room back-links,
// and Pinterest product tags like the furniture.

// Product type → styling slot. A room gets at most one product per slot. No pillows: the only
// place for one is a seat, and prompts/image-rules.md keeps seats clear of decor.
export const ACCESSORY_SLOTS = {
  'Vases': 'vessel',
  'Bowls': 'vessel',
  'Decorative Containers': 'vessel',
  'Sculptures': 'object',
  'Table Accessories': 'object',
  'Bookends': 'object',
  'Boxes': 'object',
  'Home Accessories': 'object',
  'Home Decor': 'object',
  'Candle Holders': 'candle',
  'Trays': 'tray',
  'Artificial Plants': 'botanical',
  'Faux Plants': 'botanical',
  'Plants': 'botanical',
  'Trees': 'botanical',
};


const DEFAULT_COUNT = 2;
const MAX_ALTERNATIVES = 10;
// Taller than this, or sold as a floor piece, it stands on the floor, not on a table; a room gets one
// floor piece at most. Matches styledWith() in lib/promptBuilder.js
const FLOOR_HEIGHT_IN = 24;
const isFloorPiece = (p) => /\bfloor\b/i.test(p.title || '') || (heightInches(p.dimensions) ?? 0) > FLOOR_HEIGHT_IN;

// Wall clocks, wall decor, and other hung pieces filed under accessory types: they need wall
// space, and described as tabletop decor the model leans them against a seat
function isWallPiece(product) {
  if (/\b(wall|mirror|canvas|print|plaque|tapestry)\b/i.test(product.title || '')) return true;
  // Flat, wide, and tall (a long low tray or centerpiece is also shallow, but short)
  const d = String(product.dimensions || '');
  const num = (axis) => parseFloat(d.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:"|”|in\\.?)?\\s*${axis}\\b`, 'i'))?.[1]);
  return num('D') <= 4 && num('W') >= 18 && num('H') >= 15;
}

export function accessorySlot(product) {
  return ACCESSORY_SLOTS[product.productType] || null;
}

/** Tallest height in a pdp.dimensions value ("12 W x 20 H x 5 D (in)", sets list each piece). */
// Furniture that gives decor somewhere to sit
const SURFACE_TYPE = /table|console|desk|dresser|sideboard|buffet|credenza|cabinet|chest|nightstand|bookcase|shel(f|ves)|etagere/i; // never a bench: decor on a seat breaks the image rules
// Tabletop decor wider than this share of the widest surface's top won't fit on it (a 14" bowl on a 13" side table)
const TOP_SHARE = 0.75;
// With no surface in the room, decor goes on a simple low surface the model adds; keep it modest
const NO_SURFACE_MAX_W = 18;

function widthInches(dimensions) {
  const m = String(dimensions || '').match(/(\d+(?:\.\d+)?)\s*(?:"|”|in\.?)?\s*(?:W|Dia)\b/i);
  return m ? parseFloat(m[1]) : null;
}

function depthInches(dimensions) {
  const m = String(dimensions || '').match(/(\d+(?:\.\d+)?)\s*(?:"|”|in\.?)?\s*D\b/i);
  return m ? parseFloat(m[1]) : null;
}

function heightInches(dimensions) {
  const heights = [...String(dimensions || '').matchAll(/(\d+(?:\.\d+)?)\s*(?:"|”|in\.?)?\s*H\b/gi)].map((m) => parseFloat(m[1]));
  return heights.length ? Math.max(...heights) : null;
}

// Products never shown in a pin get a lift; ones pinned in the last month step back
const DAY_MS = 86400000;
export function pinScore(pins) {
  if (!pins) return 1;
  if (Date.now() - pins.lastAt < 30 * DAY_MS) return -1;
  return pins.count >= 3 ? -0.5 : 0;
}

function materialWords(materials) {
  return String(materials || '').toLowerCase().split(/[\s,/+&]+/).filter((w) => w.length > 2 && w !== 'finish' && w !== 'and');
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Pick accessory products for one room.
 *
 * Candidates share the room's style, are in stock and unused, and fill a slot the furniture
 * doesn't already cover (a Living Room Alt with a vase gets no second vessel). Each candidate
 * scores for materials the furniture
 * doesn't have (brass beside oak reads styled, a third oak piece reads flat); picks come from
 * the top half so runs differ. Products not yet in a pin score higher, recently pinned ones lower.
 *
 * @param {Object} room        - { style, blend?, combinationName, products }
 * @param {Array}  pool        - all fetched products
 * @param {Set}    usedIds     - product ids already placed in a room this run
 * @param {number} count       - accessories wanted
 * @param {Map}    pinCounts   - pinCountsByHandle() from lib/pinHistory.js
 * @param {Object} [opts]
 * @param {boolean} [opts.looseStyle] - also consider decor from other styles (scored lower, flagged offStyle)
 * @returns {{ products: Array, alternatives: Array[] }}
 */
export function pickRoomAccessories(room, pool, usedIds, count = DEFAULT_COUNT, pinCounts = new Map(), { looseStyle = false } = {}) {
  if (count <= 0) return { products: [], alternatives: [] };

  const inRoom = new Set(room.products.map((p) => p.id));
  const takenSlots = new Set(room.products.map(accessorySlot).filter(Boolean));
  const furnitureMaterials = new Set(room.products.flatMap((p) => materialWords(p.materials)));
  const surfaces = room.products.filter((p) => !accessorySlot(p) && SURFACE_TYPE.test(p.productType || '') && !/lamp|light/i.test(p.productType || ''));
  const topWidth = Math.max(0, ...surfaces.map((p) => widthInches(p.dimensions) || 0));
  const topDepth = Math.max(0, ...surfaces.map((p) => depthInches(p.dimensions) || 0));
  const fitsSurface = (p) => {
    if (isFloorPiece(p)) return true; // stands on the floor
    const w = widthInches(p.dimensions);
    if (w != null && w > (topWidth ? topWidth * TOP_SHARE : NO_SURFACE_MAX_W)) return false;
    // Deeper than the top it hangs off the front, so the model props it against the wall instead
    // (a 24" round tray on an 18" deep dresser)
    const d = depthInches(p.dimensions);
    return d == null || !topDepth || d <= topDepth;
  };

  // A Coastal-mode room takes decor from either of its styles
  const inStyle = (p) => p.designStyles.includes(room.style) || (!!room.blend && p.designStyles.includes(room.blend));
  const candidates = pool.filter((p) => {
    const slot = accessorySlot(p);
    if (!slot || takenSlots.has(slot)) return false;
    if (inRoom.has(p.id) || usedIds.has(p.id)) return false;
    if (!looseStyle && !inStyle(p)) return false;
    if (!p.images?.length) return false;
    if (isWallPiece(p)) return false;
    if (!fitsSurface(p)) return false;
    return true;
  });

  const scored = shuffle(candidates).map((p) => {
    const fresh = materialWords(p.materials).filter((w) => !furnitureMaterials.has(w));
    const offStyle = !inStyle(p);
    return { p: offStyle ? { ...p, offStyle: true } : p, score: Math.min(fresh.length, 2) + pinScore(pinCounts.get(p.handle)) + Math.random() - (offStyle ? 3 : 0) };
  });
  scored.sort((a, b) => b.score - a.score);

  const bySlot = new Map();
  for (const { p } of scored) {
    const slot = accessorySlot(p);
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot).push(p);
  }

  const products = [];
  const alternatives = [];
  let floorPieces = 0;
  // Slots with an in-style option go first; a loosened style only reaches for other styles after them
  const slotOrder = shuffle([...bySlot.keys()]).sort((a, b) => !!bySlot.get(a)[0].offStyle - !!bySlot.get(b)[0].offStyle);
  for (const slot of slotOrder) {
    if (products.length >= count) break;
    const options = bySlot.get(slot);
    const topHalf = options.slice(0, Math.max(1, Math.ceil(options.length / 2)));
    const pick = topHalf.find((p) => !isFloorPiece(p) || floorPieces === 0);
    if (!pick) continue;
    if (isFloorPiece(pick)) floorPieces++;
    products.push({ ...pick, accessory: true });
    alternatives.push(options.filter((p) => p.id !== pick.id).slice(0, looseStyle ? 15 : MAX_ALTERNATIVES).map((p) => ({ ...p, accessory: true })));
  }

  return { products, alternatives };
}
