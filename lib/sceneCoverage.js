// Scene coverage: which design style × room type pairs have scene templates (sheet cols K × L),
// and which gaps matter. A gap matters when the catalog can actually build that room in that
// style (every product type in one of the room type's combinations has an in-stock product of
// the style); those rooms currently render on another style's scene with the style profile
// swapped in, so their layouts repeat.

import { sceneRoomTypeFor } from './promptBuilder.js';
import { STYLE_NAMES } from './styleProfiles.js';

const listHas = (value, wanted) => (value || '').split(',').some((v) => v.trim().toLowerCase() === wanted.toLowerCase());

/**
 * @param {Array}  scenes   - fetchScenes() rows
 * @param {Array}  products - fetchProducts() result
 * @param {Object} config   - config.json
 * @returns {{ styles, roomTypes, cells, gaps }}
 *   styles:    [{ style, products, scenes }] most products first
 *   roomTypes: [{ roomType, combinations, scenes }] room types reachable from a combination
 *   cells:     { [style]: { [roomType]: { scenes, viable } } }
 *   gaps:      [{ style, roomType, scenes, products, viableCombinations, priority }] most urgent first
 */
export function buildCoverage(scenes, products, config) {
  // Room types the generator actually produces, via the combination → scene room type mapping
  const combosByRoomType = new Map();
  for (const combo of config.productTypeCombinations || []) {
    const type = sceneRoomTypeFor(combo.name, scenes);
    if (!type) continue;
    if (!combosByRoomType.has(type)) combosByRoomType.set(type, []);
    combosByRoomType.get(type).push(combo);
  }

  // Display name for each lowercase room type, as written in the sheet
  const sheetName = new Map();
  for (const s of scenes) {
    for (const t of (s.rooms || '').split(',').map((v) => v.trim()).filter(Boolean)) {
      if (!sheetName.has(t.toLowerCase())) sheetName.set(t.toLowerCase(), t);
    }
  }

  const typesByStyle = new Map();
  const productCount = new Map();
  for (const p of products) {
    for (const style of p.designStyles) {
      if (!typesByStyle.has(style)) typesByStyle.set(style, new Set());
      typesByStyle.get(style).add(p.productType);
      productCount.set(style, (productCount.get(style) || 0) + 1);
    }
  }

  const styles = STYLE_NAMES
    .map((style) => ({
      style,
      products: productCount.get(style) || 0,
      scenes: scenes.filter((s) => listHas(s.styles, style)).length,
    }))
    .sort((a, b) => b.products - a.products);

  const roomTypes = [...combosByRoomType.entries()]
    .map(([type, combos]) => ({
      roomType: sheetName.get(type) || type,
      combinations: combos.length,
      scenes: scenes.filter((s) => listHas(s.rooms, type)).length,
    }))
    .sort((a, b) => b.scenes - a.scenes || a.roomType.localeCompare(b.roomType));

  const cells = {};
  const gaps = [];
  for (const { style, products: count } of styles) {
    cells[style] = {};
    const types = typesByStyle.get(style) || new Set();
    for (const { roomType } of roomTypes) {
      const combos = combosByRoomType.get(roomType.toLowerCase()) || [];
      const viableCombinations = combos.filter((c) => c.types.every((t) => types.has(t))).map((c) => c.name);
      const sceneCount = scenes.filter((s) => listHas(s.rooms, roomType) && listHas(s.styles, style)).length;
      cells[style][roomType] = { scenes: sceneCount, viable: viableCombinations.length > 0 };
      if (viableCombinations.length > 0 && sceneCount < 2) {
        gaps.push({
          style,
          roomType,
          scenes: sceneCount,
          products: count,
          viableCombinations,
          // Empty cells first, then styles with more stock and room types with more ways to build them
          priority: Math.round((sceneCount === 0 ? 2 : 1) * Math.log2(count + 1) * Math.sqrt(viableCombinations.length) * 10) / 10,
        });
      }
    }
  }
  gaps.sort((a, b) => b.priority - a.priority);

  return { styles, roomTypes, cells, gaps };
}
