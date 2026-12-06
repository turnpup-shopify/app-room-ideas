import fs from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { renders, weightedPick, twistWeight } from './renderLog.js';

// Signature details: one unexpected element per room (a curved plaster wall, striped afternoon
// light, a cat asleep in the sun, snow outside) so vignettes stop reading as interchangeable
// catalog shots. prompts/twists.md is the library, grouped by "## Category", one "- " line each,
// optionally scoped with "(styles: Coastal, Rustic)". buildPrompt picks one per room; a card's
// ✨ Invent asks Claude for a new one (inventTwist), and a kept invented one joins the library.
const TWISTS_FILE = path.join(process.cwd(), 'prompts', 'twists.md');
const MODEL = process.env.TWIST_MODEL || 'claude-sonnet-5-5';
const LINE = /^- (.+?)(?:\s*\(styles:\s*([^)]*)\))?\s*$/;
const INVENTED = 'Invented (kept)';
const RECENT = 20;

function readFile() {
  try {
    return fs.readFileSync(TWISTS_FILE, 'utf8');
  } catch {
    return '# Signature details\n\n';
  }
}

/** @returns {{ category: string, text: string, styles: string[] }[]} */
export function readTwists() {
  const out = [];
  let category = '';
  for (const line of readFile().split('\n')) {
    const h = line.match(/^## (.+)$/);
    if (h) { category = h[1].trim(); continue; }
    const m = category && line.match(LINE);
    if (m) out.push({ category, text: m[1].trim(), styles: (m[2] || '').split(',').map((s) => s.trim()).filter(Boolean) });
  }
  return out;
}

function fitsStyle(twist, style) {
  return twist.styles.length === 0 || twist.styles.some((s) => s.toLowerCase() === String(style || '').toLowerCase());
}

/** Signature details on the most recent renders, newest last. */
function recentTwists() {
  return renders().slice(-RECENT).map((r) => r.twist).filter(Boolean);
}

/**
 * One library line for a room in this style. Lines whose renders get kept come up more often,
 * rejected ones less, and lines (and categories) used in the last 20 renders step back so a
 * batch doesn't repeat itself.
 * @param {string} style
 * @param {Set<string>} [avoid] - lines already given to other rooms in this run
 */
export function pickTwist(style, avoid = new Set()) {
  const recent = recentTwists();
  const recentSet = new Set(recent);
  const all = readTwists();
  const recentCategories = recent.slice(-3).map((t) => all.find((x) => x.text === t)?.category).filter(Boolean);
  const pool = all.filter((t) => fitsStyle(t, style) && !avoid.has(t.text));
  if (pool.length === 0) return '';
  const pick = weightedPick(pool, (t) =>
    twistWeight(t.text) * (recentSet.has(t.text) ? 0.1 : 1) * (recentCategories.includes(t.category) ? 0.5 : 1));
  return pick.text;
}

/** Add an invented line under "Invented (kept)". Returns false if it's already in the library. */
export function addTwist(text, styles = []) {
  const clean = String(text || '').replace(/\s+/g, ' ').replace(/\(styles:[^)]*\)/i, '').trim();
  if (!clean || readTwists().some((t) => t.text.toLowerCase() === clean.toLowerCase())) return false;
  let file = readFile().replace(/\s*$/, '\n');
  if (!new RegExp(`^## ${INVENTED}$`, 'm').test(file)) file += `\n## ${INVENTED}\n`;
  const line = `- ${clean}${styles.length ? ` (styles: ${styles.join(', ')})` : ''}`;
  fs.writeFileSync(TWISTS_FILE, `${file}${line}\n`);
  return true;
}

/**
 * Claude invents a new signature detail for this room: different from the library and the recent
 * renders, believable for the style and room, and safe for product fidelity.
 * @returns {Promise<{ text: string, category: string }>}
 */
export async function inventTwist({ style, roomType, products = [], roomDetails = '' }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const library = readTwists();
  const examples = [...library].sort(() => Math.random() - 0.5).slice(0, 12);
  const recent = recentTwists();
  const client = new Anthropic({ apiKey });
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 3000,
    messages: [{
      role: 'user',
      content:
        `You art-direct AI-rendered furniture vignettes for a home store's Pinterest and site. Each room gets one "signature detail": ` +
        `the single unexpected thing that makes someone stop scrolling, like a surprising architectural feature, a striking quality of light, ` +
        `an unusual surface or color, a curious object, a trace of life, or something seen through the window.\n\n` +
        `Room: ${style} ${roomType || 'room'}.\nFeatured products: ${products.map((p) => p.title).join(', ') || '(none listed)'}.\n` +
        (roomDetails ? `Scene: ${String(roomDetails).slice(0, 600)}\n` : '') +
        `\nExamples of the tone (don't reuse these):\n${examples.map((t) => `- ${t.text}`).join('\n')}\n` +
        (recent.length ? `\nUsed recently, so go somewhere different:\n${recent.map((t) => `- ${t}`).join('\n')}\n` : '') +
        `\nWrite ONE new signature detail for this room.\n` +
        `- Surprising but believable in a real ${style} home, and photographable by an image model in one pass.\n` +
        `- One sentence, concrete and visual (materials, colors, where it is), under 30 words.\n` +
        `- Supports the featured products instead of competing with them: never on a seat, never on, covering, or restyling a featured product.\n` +
        `- No people, no readable text, logos, or brand names, nothing gimmicky or seasonal-holiday.\n` +
        `- "category": one of Architecture, Light, Color and surface, Unexpected object, Life in the room, Outside the window.\n` +
        `Return only JSON: {"text": string, "category": string}`,
    }],
  });
  const json = JSON.parse(replyText(message).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  return { text: String(json.text || '').trim(), category: String(json.category || '') };
}

