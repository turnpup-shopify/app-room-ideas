import { pickTwist } from './twists.js';

// Scroll stopper mode: the regular pipeline makes calm, evenly lit catalog rooms, and on Pinterest
// those got almost no impressions. The pins that did travel (Nov 2026) had warm lamp-lit or raking
// light, deep shadows, and one bold object or color you see first. This swaps the scene's lighting,
// color grade, and camera for that look (a filter the user set still wins) and picks the signature
// detail from the bolder library categories. The fields stay in the scene, so the card's prompt
// shows them and they can be edited like any other scene value.

const LIGHTING = [
  "Blue hour: the windows are deep blue outside and every lamp in the room is switched on and glowing warm, the hero piece lit by the nearest one.",
  'Low golden sun rakes in from one side, throwing long hard-edged shadows across the floor; the hero piece sits half in the light.',
  'Evening: the room falls into soft shadow and warm pools of lamp light fall on the featured pieces; lamps are visibly lit.',
  "A single tall window lights the room on an overcast day: moody, directional light, deep shadow in the corners, the hero piece in the brightest spot.",
];

const COLOR_GRADE =
  'Rich editorial grade: deep shadows, warm highlights, saturated but true color, like a magazine spread. ' +
  'One bold accent color, from the products or a painted surface, pops against a deeper backdrop. Never washed out, flat, or beige on beige.';

const CAMERA =
  'Vertical composition made for a phone feed: the hero piece fills about a third of the frame, slightly off center, ' +
  'with a softly blurred foreground edge (a door frame, a plant, the arm of a chair) for depth and one strong line leading the eye to it. ' +
  'Eye level or a little lower, 35 to 50mm look.';

const AVOID = 'flat even daylight across the whole room, an all white or all beige palette, bare empty walls, symmetrical catalog staging';

// Light is left out: the lighting line already sets it, and a second light effect would fight it
const TWIST_CATEGORIES = ['Color and surface', 'Unexpected object', 'Architecture'];

/** True when the filters ask for scroll stopper mode. */
export function isScrollStop(filters = {}) {
  return !!filters.scrollStop && filters.scrollStop !== 'false';
}

/**
 * Restyle a built scene for scroll stopper mode, in place.
 * @param {Object} scene - from buildPrompt, after any style profile swap
 * @param {Object} overrides - the run's filters (lighting/camera/colorGrade set by the user are kept)
 * @param {string} style - the room's product style, for the signature detail
 * @param {Set<string>} twistAvoid - details already given to other rooms in this run
 */
export function applyScrollStop(scene, overrides, style, twistAvoid) {
  if (!overrides.lighting) scene.lighting = LIGHTING[Math.floor(Math.random() * LIGHTING.length)];
  if (!overrides.colorGrade) scene.color_grade = COLOR_GRADE;
  if (!overrides.camera) scene.camera = CAMERA;
  scene.negative_styling_rules = [String(scene.negative_styling_rules || '').trim().replace(/[.;,]$/, ''), AVOID].filter(Boolean).join('; ');
  if (scene.twist) {
    twistAvoid.delete(scene.twist);
    const bold = pickTwist(style, twistAvoid, TWIST_CATEGORIES);
    if (bold) scene.twist = bold;
    twistAvoid.add(scene.twist);
  }
  // These fields no longer match the sheet row; /api/sync-scene refuses to write them back
  scene.scroll_stop = true;
}
