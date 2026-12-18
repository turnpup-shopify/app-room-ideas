import { randomUUID } from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { readSets, saveSet, retireSet, setStandings, SET_FIELDS, AVOID } from './surreal.js';
import { readIdeas, writeIdeas } from './surrealIdeaStore.js';
import { renders } from './renderLog.js';

// Daily Coastal surreal set ideas. Opening ☰ → Surreal Sets starts a batch when the last one is
// 20+ hours old: Claude searches the web for real coastal places, architecture, and what's doing
// well on Pinterest, and writes 3 new sets in the library's format, steered by how the current
// sets score and away from ideas already tossed. Nothing renders until Try it on an idea; Add puts
// it in the library on trial (see setStandings / pickSet in lib/surreal.js).
const MODEL = process.env.SURREAL_MODEL || 'claude-sonnet-5-5';
const BATCH_EVERY = 20 * 60 * 60 * 1000;
const PER_BATCH = 3;

// Next can load separate copies of this module per route, so the running job lives on globalThis
const job = (globalThis.__surrealIdeasJob ||= { running: false, error: null });

export function ideasState() {
  const { lastBatchAt, ideas } = readIdeas();
  const log = renders();
  // The newest render of each idea, so a tried idea shows its example
  const example = (name) => {
    const r = log.filter((e) => e.surreal === name).at(-1);
    return r ? { imageUrl: r.imageUrl, rating: r.rating, check: r.check ? { pass: r.check.pass, issues: r.check.issues.length } : null } : null;
  };
  return {
    lastBatchAt,
    nextBatchAt: lastBatchAt ? lastBatchAt + BATCH_EVERY : 0,
    running: job.running,
    error: job.error,
    ideas: ideas.filter((i) => i.status === 'new').reverse().map((i) => ({ ...i, example: example(i.set.name) })),
  };
}

/** Start a batch in the background if one is due (or forced) and none is running. */
export function startBatch(force = false) {
  if (job.running) return false;
  if (!force && Date.now() - readIdeas().lastBatchAt < BATCH_EVERY) return false;
  if (!process.env.ANTHROPIC_API_KEY) { job.error = 'ANTHROPIC_API_KEY is not set'; return false; }
  job.running = true;
  job.error = null;
  draftIdeas()
    .then((drafts) => {
      const data = readIdeas();
      data.lastBatchAt = Date.now();
      for (const d of drafts) data.ideas.push({ id: randomUUID(), at: Date.now(), status: 'new', ...d });
      writeIdeas(data);
    })
    .catch((err) => { console.error('[surrealIdeas]', err); job.error = err.message; })
    .finally(() => { job.running = false; });
  return true;
}

/**
 * Put an idea in the library (on trial), optionally retiring a set to make room.
 * @param {Object} [edited] - the set as edited in the modal, else the idea's own
 */
export function addIdea(id, { retire, set: edited } = {}) {
  const data = readIdeas();
  const idea = data.ideas.find((i) => i.id === id);
  if (!idea) throw new Error('Idea not found');
  const set = { ...idea.set, ...(edited || {}) };
  if (readSets().some((s) => s.name.toLowerCase() === set.name.toLowerCase() && s.name !== idea.set.name)) {
    throw new Error(`A set named "${set.name}" already exists`);
  }
  saveSet({ ...set, styles: set.styles?.length ? set.styles : ['Coastal'] });
  if (retire) retireSet(retire);
  idea.status = 'added';
  idea.set = set;
  writeIdeas(data);
}

export function tossIdea(id) {
  const data = readIdeas();
  const idea = data.ideas.find((i) => i.id === id);
  if (!idea) return false;
  idea.status = 'tossed';
  writeIdeas(data);
  return true;
}

async function draftIdeas() {
  const sets = readSets();
  const coastal = sets.filter((s) => s.styles.some((st) => st.toLowerCase() === 'coastal'));
  const { rows } = setStandings();
  const ranked = rows.filter((r) => !r.trial).sort((a, b) => b.score - a.score);
  const line = (r) => `${r.name} (${r.renders} renders, ${r.keep} kept, ${r.reject} rejected, ${r.saves} pin saves, ${r.clicks} pin clicks)`;
  const { ideas } = readIdeas();
  const tossed = ideas.filter((i) => i.status === 'tossed').slice(-30);
  // Retired sets count as turned down (the giant scallop shell wall read as a stage prop, not a house)
  const disliked = [...sets.filter((s) => s.retired), ...tossed.map((i) => i.set)];
  const pending = ideas.filter((i) => i.status === 'new');
  // The set the owner marked as the standard: its render was the most realistic so far
  const benchmark = sets.find((s) => s.benchmark && !s.retired);
  // Ideas kept coming back as the same warm stone, arch, and turquoise cove: name the places and
  // palettes already used so each batch goes somewhere new
  const active = sets.filter((s) => !s.retired);
  const regions = [...new Set([...active, ...pending.map((i) => i.set)].map((s) => s.region).filter(Boolean))];

  const prompt =
    `We sell furniture (HTGT Furniture) and render our real products into surreal but liveable homes for Pinterest: ` +
    `a real living space you could move into, shaped by one natural feature, indoors and outdoors blending, with small traces of someone living there. ` +
    `Never a bare fantasy landscape. We need ${PER_BATCH} new COASTAL sets.\n\n` +
    `Research first with web search: real coastal places and architecture with a dreamlike quality (sea caves, tidal islands, salt marshes, ` +
    `cliff houses, island villages, boathouses, lagoons, coastal ruins), and coastal interiors and surreal home images people save on Pinterest right now. ` +
    `Base each set on something real you found, then make it a home.\n\n` +
    `Every set must be physically possible: anything an architect could really build is fine, however unusual (an indoor pool, a wall sculpted like a wave, a shell-shaped vault, a house on stilts over water). ` +
    `What can't exist is out: a house floating in the sky or sitting among clouds with no ground under it, or anything else that breaks physics. ` +
    `The house stands on real ground, and a big view often reads best through a huge floor-to-ceiling window or tall glass doors. ` +
    `If a place you found is impossible as a home, keep its view and put a real house in front of it.\n` +
    `Spread the map: ${regions.length ? `the library already has ${regions.join('; ')}. ` : ''}` +
    `Each new set must come from a different coast that isn't on that list, and the ${PER_BATCH} must be far apart from each other in climate and culture ` +
    `(for example the Outer Hebrides, a Japanese fishing village, Cape Cod in November, a Brazilian modernist beach house, a Danish boathouse, Baja California, ` +
    `a Cornish harbor, Tasmania, the Chilean coast, a Sri Lankan tropical modernist villa, the Pacific Northwest shore, the Dalmatian islands, Zanzibar; find your own too). ` +
    `Give each its own palette taken from that place's real materials and weather (black basalt and moss, slate and rust, red cedar and gray sea, ` +
    `terrazzo and jungle green, whitewashed brick and North Sea gray), not the warm sand, white or honey stone, and turquoise water most current sets share; ` +
    `at most one of the ${PER_BATCH} may have turquoise water. Vary the time and weather too, not all golden hour or dusk.\n` +
    `Every set must still be about the furniture: one hero piece on a clear, dry, flat spot, water on one side of it at most, and nothing competing with it.\n` +
    `These come out badly and are banned: ${AVOID}.\n\n` +
    `Current sets, Coastal and other styles (don't repeat or closely echo any of these):\n${sets.filter((s) => !s.retired).map((s) => `- ${s.name}: ${s.setting}`).join('\n')}\n\n` +
    (pending.length ? `Ideas already waiting for review (also don't repeat):\n${pending.map((i) => `- ${i.set.name}: ${i.set.setting}`).join('\n')}\n\n` : '') +
    (ranked.length ? `How the tested sets perform, best first (lean toward what the best have in common):\n${ranked.map(line).join('\n')}\n\n` : '') +
    (disliked.length ? `Sets and ideas the owner turned down or retired (avoid these and anything like them):\n${disliked.map((s) => `- ${s.name}: ${s.setting}`).join('\n')}\n\n` : '') +
    (benchmark
      ? `The benchmark, the owner's favorite because its render looked like a real photograph of a real place:\n${JSON.stringify(benchmark, null, 2)}\n` +
        `Match its realism and idealism, not its look: don't reuse its white stone, plunge pool, Aegean palette, or dusk unless the real place you found has them.\n` +
        `Match its realism: a real, recognizable kind of place photographed as it is, with no impossible element; soft, even light (dusk, overcast, shade) rather than harsh sun or theatrical rays; ` +
        `a matte, muted palette; an eye level camera with a normal lens; ordinary objects someone really left out; plain built architecture. ` +
        `It is both possible and idealistic: a place that could really exist and that someone could really live in, and also the life a viewer daydreams about (the quiet terrace above the sea, the slow evening, the crossword). ` +
        `What makes it dreamlike is the place and the life, not a trick. Realism beats surprise: when in doubt, make it more like a real photo of a dream home.\n\n`
      : coastal[0] ? `Example of a finished set:\n${JSON.stringify(coastal[0], null, 2)}\n\n` : '') +
    `Fields for each set, concrete and visual, written for an image model:\n` +
    `- "name": 2 to 4 words, not an existing name.\n` +
    `- "setting": 2 to 3 sentences on the home and the coastal feature shaping it: walls, openings, stairs, built-ins, floor, water, plants, sky.\n` +
    `- "region": the real place it reads as, written to follow "Set in" (e.g. "the Outer Hebrides, Scotland"); not one already in the library.\n` +
    `- "placement": one sentence on where the hero piece sits.\n` +
    `- "life": one sentence listing 2 or 3 small lived-in traces. No cigarettes, alcohol, people, animals, or anything branded.\n` +
    `- "lighting": one sentence: direction, time of day, quality.\n` +
    `- "color_grade": one sentence: palette, contrast, mood; the hero piece keeps its own true color and stands out.\n` +
    `- "camera": one sentence: vertical frame, height, angle, what's soft in the foreground, how big the hero piece is.\n` +
    `- "materials": a short comma list of the set's surfaces.\n` +
    `- "why": one plain sentence on the real place or trend it comes from and why it should stop someone scrolling.\n` +
    `- "sources": up to 2 URLs you used.\n\n` +
    `End your reply with only JSON: {"ideas": [ ...${PER_BATCH} objects... ]}`;

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const messages = [{ role: 'user', content: prompt }];
  let message;
  // Server-side web search can pause a long turn; send it back to continue
  for (let i = 0; i < 4; i++) {
    message = await client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 8 }],
      messages,
    });
    if (message.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: message.content });
  }
  const text = replyText(message);
  const start = [...text.matchAll(/\{\s*"ideas"/g)].at(-1)?.index;
  if (start == null) throw new Error('No ideas came back; try again');
  const json = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
  const taken = new Set([...sets, ...pending.map((i) => i.set)].map((s) => s.name.toLowerCase()));
  return (Array.isArray(json.ideas) ? json.ideas : [])
    .map((raw) => {
      const set = { name: String(raw.name || '').trim(), styles: ['Coastal'] };
      for (const f of SET_FIELDS) set[f.key] = String(raw[f.key] || '').trim();
      const sources = (Array.isArray(raw.sources) ? raw.sources : []).map(String).filter((u) => /^https?:\/\//.test(u)).slice(0, 2);
      return { set, why: String(raw.why || '').trim(), sources };
    })
    .filter((d) => d.set.name && d.set.setting && !taken.has(d.set.name.toLowerCase()))
    .slice(0, PER_BATCH);
}
