// Rules engine
// Groups products by shared design_style and selects a room combination per style.
// Uses randomization so each run produces different results.

import { pickRoomAccessories, pinScore } from './accessories.js';
import { pinCountsByHandle } from './pinHistory.js';
import { BLEND_STYLE } from './styleProfiles.js';

/** Shuffle an array in place (Fisher-Yates) and return it. */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Score a candidate set of products.
 * Higher score = more cohesive room.
 * Scoring criteria:
 *   +1 for each shared style between any two products in the set
 *   +1 for each shared material between any two products in the set
 */
function scoreSet(products) {
  let score = 0;
  for (let i = 0; i < products.length; i++) {
    for (let j = i + 1; j < products.length; j++) {
      const a = products[i];
      const b = products[j];

      // Shared styles
      const sharedStyles = a.designStyles.filter((s) => b.designStyles.includes(s));
      score += sharedStyles.length;

      // Shared material keywords (compare lowercase words)
      const aWords = a.materials.toLowerCase().split(/[\s,/+&]+/).filter(Boolean);
      const bWords = b.materials.toLowerCase().split(/[\s,/+&]+/).filter(Boolean);
      const sharedMaterials = aWords.filter((w) => bWords.includes(w));
      score += sharedMaterials.length;
    }
  }
  return score;
}

/**
 * Given a list of products that all have the target style in their designStyles,
 * sample random valid combinations matching the given type combination.
 * Returns a randomly-chosen combo from the top-scoring tier, or null if none is possible.
 *
 * Collects all valid samples then picks randomly from the top third by score —
 * so rooms are still coherent but the same high-overlap products don't always win.
 */
const MAX_SAMPLES = 30;

const MAX_ALTERNATIVES = 10;
// With the style loosened, a slot's arrows also offer other styles' products after the in-style ones
const MAX_LOOSE_ALTERNATIVES = 15;

/** Pick weight from pin history: never pinned 2×, pinned in the last 30 days 0.5×. */
const pinWeight = (p, pinCounts) => 2 ** pinScore(pinCounts.get(p.handle));

function weightedPick(items, weight) {
  const weights = items.map(weight);
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** Unpinned products first, with a random nudge so the order still changes between runs. */
function byPinHistory(products, pinCounts) {
  return products
    .map((p) => ({ p, k: pinScore(pinCounts.get(p.handle)) + Math.random() * 1.5 }))
    .sort((a, b) => b.k - a.k)
    .map(({ p }) => p);
}

/**
 * @param {Array}  styleProducts - unused products tagged with the room's style
 * @param {Object} combination   - { name, types }
 * @param {Object} opts
 * @param {Map}    opts.pinCounts - pinCountsByHandle(): unpinned products are picked more often
 * @param {Array}  [opts.offStyle] - unused products of other styles; set when the style is loosened.
 *   They fill slots the style has nothing for, and follow the in-style options on the arrows.
 */
function sampleBestCombo(styleProducts, combination, { pinCounts = new Map(), offStyle = null, blend = null } = {}) {
  const slots = combination.types;

  // For each slot, find matching products; a loosened style falls back to other styles for empty slots
  const candidates = slots.map((type) => {
    const inStyle = styleProducts.filter((p) => p.productType === type);
    if (inStyle.length || !offStyle) return inStyle;
    return offStyle.filter((p) => p.productType === type).map((p) => ({ ...p, offStyle: true }));
  });

  // If any slot has zero candidates, this combination is impossible
  if (candidates.some((c) => c.length === 0)) return null;

  const validCombos = [];

  for (let attempt = 0; attempt < MAX_SAMPLES; attempt++) {
    const chosen = [];
    const usedIds = new Set();
    let valid = true;

    for (const pool of candidates) {
      // Pick a candidate not already chosen in this combo, favoring products not pinned yet
      const available = pool.filter((p) => !usedIds.has(p.id));
      if (available.length === 0) { valid = false; break; }
      const pick = weightedPick(available, (p) => pinWeight(p, pinCounts));
      chosen.push(pick);
      usedIds.add(pick.id);
    }

    if (!valid) continue;

    // Rank by cohesion plus the pin lift, so of two equally cohesive rooms the fresher one wins
    const pinLift = chosen.reduce((sum, p) => sum + pinScore(pinCounts.get(p.handle)), 0);
    // A blended room (Coastal mode) should actually mix: lift sets with pieces from both styles
    const mixLift = blend
      ? (chosen.some((p) => p.designStyles.includes(blend.style)) ? 2 : 0) + (chosen.some((p) => p.designStyles.includes(blend.with)) ? 2 : 0)
      : 0;
    validCombos.push({ products: chosen, score: scoreSet(chosen), rank: scoreSet(chosen) + pinLift + mixLift, combinationName: combination.name });
  }

  if (validCombos.length === 0) return null;

  // Sort by rank, take the top third, pick randomly from that tier.
  // This keeps rooms coherent while preventing the same high-overlap products
  // from winning every single time.
  validCombos.sort((a, b) => b.rank - a.rank);
  const topTier = validCombos.slice(0, Math.max(1, Math.ceil(validCombos.length / 3)));
  const winner = topTier[Math.floor(Math.random() * topTier.length)];

  // Build per-slot alternatives: other candidates of the same type, excluding every product
  // chosen in the winning combo; unpinned first, then (loosened) other styles' products.
  const chosenIds = new Set(winner.products.map((p) => p.id));
  winner.alternatives = winner.products.map((_, slotIdx) => {
    const own = byPinHistory(candidates[slotIdx].filter((p) => !chosenIds.has(p.id)), pinCounts);
    if (!offStyle || candidates[slotIdx][0]?.offStyle) return own.slice(0, offStyle ? MAX_LOOSE_ALTERNATIVES : MAX_ALTERNATIVES);
    const others = byPinHistory(offStyle.filter((p) => p.productType === slots[slotIdx] && !chosenIds.has(p.id)), pinCounts)
      .map((p) => ({ ...p, offStyle: true }));
    return [...own.slice(0, MAX_ALTERNATIVES), ...others].slice(0, MAX_LOOSE_ALTERNATIVES);
  });

  return winner;
}

/**
 * Build rooms from products.
 *
 * Default behaviour: one room per design style (original behaviour).
 *
 * When filters.count is set: keep looping through the eligible styles,
 * each pass consuming previously-unused products, until the target count
 * is reached or no more valid combinations can be found.
 * This is what allows "10 Coastal rooms" — the same style is visited on
 * every pass, each time drawing from a shrinking pool of unused products.
 *
 * @param {Array}  products - Normalized product array from shopify.js
 * @param {Object} config   - Loaded config.json
 * @param {Object} filters  - Optional { designStyle, roomType, count, coastal }
 * @returns {Array} rooms   - Array of { style, blend?, combinationName, products, score }
 */
export function buildRooms(products, config, filters = {}) {
  const { productTypeCombinations } = config;
  const { designStyle: pinnedStyle, roomType: pinnedRoomType, count, featuredProducts } = filters;
  // Loosened style: slots the room's style can't fill use other styles' products, and every slot's
  // arrows offer them after the in-style options (flagged offStyle). The room's style still leads.
  const looseStyle = !!filters.looseStyle && filters.looseStyle !== 'false';
  // Coastal mode: every room is Coastal plus its own style (Coastal Traditional, Coastal Brutalist…).
  // Each slot draws from both styles' products, so the arrows offer both.
  const blendWith = filters.coastal && filters.coastal !== 'false' ? BLEND_STYLE : null;
  const hasFeatured = featuredProducts?.length > 0;

  const targetCount = count ? Math.max(1, parseInt(count, 10)) : null;
  const wantedProductCount = Math.min(5, Math.max(1, parseInt(filters.productCount || '3', 10)));
  // More featured products than the product count: they take turns across the rooms instead of
  // all crowding into every room (3 featured, 1 product → each room gets the next one)
  const rotateFeatured = hasFeatured && featuredProducts.length > wantedProductCount;
  const featuredUses = new Map(); // featured product id → rooms it has been given so far

  // Collect all unique styles and shuffle so different styles get first pick each run
  let allStyles = shuffle([...new Set(products.flatMap((p) => p.designStyles))]);

  // A pinned design style always wins: featured products are injected whatever their styles,
  // and one with no design_style metafield used to switch the style filter off entirely.
  if (pinnedStyle) {
    // If no products carry that style, fall back to all styles rather than returning nothing.
    const filtered = allStyles.filter((s) => s === pinnedStyle);
    if (filtered.length > 0) {
      allStyles = filtered;
    } else {
      console.warn(`[buildRooms] No products found for style "${pinnedStyle}" — ignoring style filter.`);
    }
    const offStyle = (featuredProducts || []).filter((fp) => !fp.designStyles?.includes(pinnedStyle));
    if (offStyle.length > 0) {
      console.warn(`[buildRooms] Featured products not tagged "${pinnedStyle}": ${offStyle.map((fp) => fp.title).join(', ')}`);
    }
  } else if (rotateFeatured) {
    // Taking turns, each room needs only its own featured product's style: any of theirs will do
    const featuredStyles = new Set(featuredProducts.flatMap((fp) => fp.designStyles || []));
    const filtered = allStyles.filter((s) => featuredStyles.has(s));
    if (filtered.length > 0) allStyles = filtered;
  } else if (hasFeatured) {
    // No pinned style: constrain styles to the intersection of all featured products' styles
    let featuredStyles = null;
    for (const fp of featuredProducts) {
      if (fp.designStyles?.length > 0) {
        const fpSet = new Set(fp.designStyles);
        featuredStyles = featuredStyles
          ? new Set([...featuredStyles].filter((s) => fpSet.has(s)))
          : fpSet;
      }
    }
    if (featuredStyles && featuredStyles.size > 0) {
      const filtered = allStyles.filter((s) => featuredStyles.has(s));
      if (filtered.length > 0) {
        allStyles = filtered;
      } else {
        console.warn(`[buildRooms] Featured products' shared styles don't overlap with available styles — ignoring style constraint.`);
      }
    }
  }

  const featuredIds = hasFeatured ? new Set(featuredProducts.map((p) => p.id)) : new Set();

  console.log(`Design styles (shuffled): ${allStyles.join(', ')}\n`);

  // Room types come from the scene sheet (column L), not combination names, so match loosely:
  // "Living Room" → Living Room, Living Room Alt, Living Room Sculpted. Scene-only room types
  // (Bathroom, Kitchen…) match no combination; fall back to all rather than returning nothing.
  let eligibleCombinations = [...productTypeCombinations];
  if (pinnedRoomType) {
    const wanted = pinnedRoomType.toLowerCase();
    const matched = productTypeCombinations.filter((c) => c.name.toLowerCase().includes(wanted));
    if (matched.length > 0) {
      eligibleCombinations = matched;
    } else {
      console.warn(`[buildRooms] No combination matches room type "${pinnedRoomType}" — using all combinations (the room type still picks the scene).`);
    }
  }

  // Track products already assigned to a room so each room gets unique products
  const usedProductIds = new Set();
  const pinCounts = pinCountsByHandle();
  const rooms = [];

  // When a count is requested we may need multiple passes through the style list.
  // Without a count we do exactly one pass (original behaviour).
  const maxPasses = targetCount ? Math.ceil(targetCount / Math.max(allStyles.length, 1)) : 1;

  for (let pass = 0; pass < maxPasses; pass++) {
    const roomsAtStartOfPass = rooms.length;

    for (const style of allStyles) {
      if (targetCount && rooms.length >= targetCount) break;

      // Products that include this style (or the blend style), excluding any already used in another room
      const blend = blendWith && blendWith !== style ? { style, with: blendWith } : null;
      const inRoomStyle = (p) => p.designStyles.includes(style) || (!!blend && p.designStyles.includes(blend.with));
      const styleProducts = products.filter((p) => inRoomStyle(p) && !usedProductIds.has(p.id));
      const offStyle = looseStyle
        ? products.filter((p) => !inRoomStyle(p) && !usedProductIds.has(p.id))
        : null;

      // Try combinations in shuffled order; take the first valid one.
      // Previously this compared scores across all combinations and always took
      // the max — causing the same high-overlap products to win every run.
      let picked = null;
      for (const combination of shuffle([...eligibleCombinations])) {
        const candidate = sampleBestCombo(styleProducts, combination, { pinCounts, offStyle, blend });
        if (candidate) {
          picked = candidate;
          break;
        }
      }

      if (!picked) {
        console.log(`  [${style}] pass ${pass + 1} — no valid combination found (products exhausted or types missing)`);
        continue;
      }

      // Trim down to wantedProductCount if the combination has more types
      if (picked.products.length > wantedProductCount) {
        picked = {
          ...picked,
          products: picked.products.slice(0, wantedProductCount),
          alternatives: (picked.alternatives || []).slice(0, wantedProductCount),
        };
      }

      // Pad with extra style-matched products up to wantedProductCount
      if (picked.products.length < wantedProductCount) {
        const usedInCombo = new Set(picked.products.map((p) => p.id));
        const pool = shuffle(
          styleProducts.filter((p) => !usedInCombo.has(p.id) && !usedProductIds.has(p.id))
        );
        const extras = pool.slice(0, wantedProductCount - picked.products.length);
        if (extras.length > 0) {
          // Build alternatives for the extra slots — same productType from remaining pool
          const extraAlts = extras.map((extra) => {
            const allIds = new Set([...usedInCombo, ...extras.map((e) => e.id)]);
            return pool
              .filter((p) => p.productType === extra.productType && !allIds.has(p.id))
              .slice(0, MAX_ALTERNATIVES);
          });
          picked = {
            ...picked,
            products: [...picked.products, ...extras],
            alternatives: [...(picked.alternatives || []), ...extraAlts],
          };
        }
      }

      // This room's featured products: all of them, or when taking turns the ones used least so far
      // (an even split), ties going to products tagged with the room's style, then picked order
      let roomFeatured = featuredProducts || [];
      if (rotateFeatured) {
        const fitsRoom = (fp) => fp.designStyles?.includes(style) || (!!blend && fp.designStyles?.includes(blend.with));
        roomFeatured = featuredProducts
          .map((fp, i) => ({ fp, i, uses: featuredUses.get(fp.id) || 0, misfit: fitsRoom(fp) ? 0 : 1 }))
          .sort((a, b) => a.uses - b.uses || a.misfit - b.misfit || a.i - b.i)
          .slice(0, wantedProductCount)
          .map((x) => x.fp);
        for (const fp of roomFeatured) featuredUses.set(fp.id, (featuredUses.get(fp.id) || 0) + 1);
      }
      const roomFeaturedIds = new Set(roomFeatured.map((p) => p.id));

      // Inject featured products into the room
      if (hasFeatured) {
        for (const fp of roomFeatured) {
          if (picked.products.some((p) => p.id === fp.id)) continue; // already present
          // Try to replace a slot of the same productType
          const matchIdx = picked.products.findIndex(
            (p) => p.productType === fp.productType && !featuredIds.has(p.id)
          );
          if (matchIdx >= 0) {
            const displaced = picked.products[matchIdx];
            const alts = picked.alternatives || picked.products.map(() => []);
            alts[matchIdx] = [displaced, ...(alts[matchIdx] || [])].slice(0, MAX_ALTERNATIVES);
            picked.products[matchIdx] = fp;
            picked.alternatives = alts;
          } else {
            // No matching slot — prepend as an extra product
            picked.products = [fp, ...picked.products];
            picked.alternatives = [[], ...(picked.alternatives || picked.products.slice(1).map(() => []))];
          }
        }
      }

      // Final enforcement: trim to wantedProductCount (featured injection may have exceeded it)
      if (picked.products.length > wantedProductCount) {
        // Keep featured products, trim non-featured from the end
        const featured = [];
        const rest = [];
        picked.products.forEach((p, i) => {
          (roomFeaturedIds.has(p.id) ? featured : rest).push({ product: p, idx: i });
        });
        const keep = [...featured, ...rest].slice(0, wantedProductCount);
        const keepIndices = new Set(keep.map((k) => k.idx));
        const alts = picked.alternatives || picked.products.map(() => []);
        picked = {
          ...picked,
          products: picked.products.filter((_, i) => keepIndices.has(i)),
          alternatives: alts.filter((_, i) => keepIndices.has(i)),
        };
      }

      // Style the room with real accessory products (vases, sculptures, plants…) on top of the furniture.
      // Surreal mode skips them: the set is the backdrop and the furniture is the whole story.
      const surreal = !!filters.surreal && filters.surreal !== 'false';
      const accessories = surreal ? { products: [], alternatives: [] } : pickRoomAccessories(
        { style, blend: blend?.with, combinationName: picked.combinationName, products: picked.products },
        products,
        usedProductIds,
        config.accessoryProductCount ?? 2,
        pinCounts,
        { looseStyle }
      );
      if (accessories.products.length > 0) {
        picked = {
          ...picked,
          products: [...picked.products, ...accessories.products],
          alternatives: [...(picked.alternatives || picked.products.map(() => [])), ...accessories.alternatives],
        };
      }

      // Mark these products as used (skip featured products so they persist across all rooms)
      for (const p of picked.products) {
        if (featuredIds.has(p.id)) continue;
        usedProductIds.add(p.id);
      }

      console.log(
        `  [${style}] pass ${pass + 1} → "${picked.combinationName}" (score: ${picked.score})\n` +
          picked.products.map((p) => `    - ${p.title} (${p.productType})${p.accessory ? ' [accessory]' : ''}`).join('\n')
      );

      rooms.push({
        style,
        ...(blend && { blend: blend.with }),
        combinationName: picked.combinationName,
        products: picked.products,
        alternatives: picked.alternatives || picked.products.map(() => []),
        score: picked.score,
      });
    }

    // If this pass added nothing, products are exhausted — no point continuing
    if (rooms.length === roomsAtStartOfPass) break;
  }

  // Shuffle the final rooms array so output order varies each run
  shuffle(rooms);

  console.log(`\n${rooms.length} rooms built.\n`);
  return rooms;
}
