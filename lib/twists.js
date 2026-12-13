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
 * @param {string[]} [categories] - only these library sections (scroll stopper mode)
 */
export function pickTwist(style, avoid = new Set(), categories = null) {
  const all = readTwists();
  const recent = recentTwists().map((t) => lineFor(t, all)?.text ?? t);
  const recentSet = new Set(recent);
  const avoided = new Set([...avoid].map((t) => lineFor(t, all)?.text ?? t));
  const recentCategories = recent.slice(-3).map((t) => all.find((x) => x.text === t)?.category).filter(Boolean);
  const pool = all.filter((t) => fitsStyle(t, style) && !avoided.has(t.text) && (!categories || categories.includes(t.category)));
  if (pool.length === 0) return '';
  const pick = weightedPick(pool, (t) =>
    lineWeight(t.text) * (recentSet.has(t.text) ? 0.1 : 1) * (recentCategories.includes(t.category) ? 0.5 : 1));
  return fillChoices(pick.text);
}

// A line can offer choices, "{dark chocolate brown|deep burgundy}", one picked per render. Renders log
// the filled-in text, so recent use, the run's avoid set, and keep/reject weights map back to the line.
const CHOICE = /\{([^{}]+)\}/g;

function fillChoices(text) {
  return text.replace(CHOICE, (_, opts) => { const o = opts.split('|'); return o[Math.floor(Math.random() * o.length)].trim(); });
}

function variants(text) {
  const m = CHOICE.exec(text);
  CHOICE.lastIndex = 0;
  if (!m) return [text];
  return m[1].split('|').flatMap((o) => variants(text.slice(0, m.index) + o.trim() + text.slice(m.index + m[0].length)));
}

/** The library line a logged detail came from (its own text, or a filled-in choice line). */
function lineFor(text, all) {
  return all.find((t) => t.text === text) || all.find((t) => CHOICE.test(t.text) && (CHOICE.lastIndex = 0, variants(t.text).includes(text)));
}

function lineWeight(text) {
  const v = variants(text);
  return v.length === 1 ? twistWeight(text) : v.reduce((sum, x) => sum + twistWeight(x), 0) / v.length;
}

export const CATEGORIES = ['Architecture', 'Light', 'Color and surface', 'Unexpected object', 'Life in the room', 'Outside the window'];

/**
 * Add a line at the end of its category's section (created if missing; default "Invented (kept)").
 * Returns false if the same text is already in the library.
 */
export function addTwist(text, styles = [], category = INVENTED) {
  const clean = String(text || '').replace(/\s+/g, ' ').replace(/\(styles:[^)]*\)/i, '').trim();
  if (!clean) throw new Error('Text is required');
  if (readTwists().some((t) => t.text.toLowerCase() === clean.toLowerCase())) return false;
  const line = `- ${clean}${styles.length ? ` (styles: ${styles.join(', ')})` : ''}`;
  const lines = readFile().replace(/\s*$/, '').split('\n');
  const header = lines.findIndex((l) => l.trim().toLowerCase() === `## ${category}`.toLowerCase());
  if (header === -1) {
    lines.push('', `## ${category}`, line);
  } else {
    let end = lines.findIndex((l, i) => i > header && /^## /.test(l));
    if (end === -1) end = lines.length;
    while (end > header + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, line);
  }
  fs.writeFileSync(TWISTS_FILE, `${lines.join('\n')}\n`);
  return true;
}

/** Delete the line with this text. Returns false if it wasn't found. */
export function deleteTwist(text) {
  const lines = readFile().split('\n');
  const kept = lines.filter((line) => line.match(LINE)?.[1].trim() !== text);
  if (kept.length === lines.length) return false;
  fs.writeFileSync(TWISTS_FILE, kept.join('\n'));
  return true;
}

/**
 * Claude reads a room photo the user loves and writes down what makes it memorable, as 1 to 3
 * candidate lines in the library's format, for the user to pick from.
 * @returns {Promise<{ text: string, category: string, styles: string[] }[]>}
 */
export async function twistsFromPhoto({ imageBase64, mediaType = 'image/jpeg', styleNames = [] }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  if (!imageBase64) throw new Error('imageBase64 is required');
  const examples = [...readTwists()].sort(() => Math.random() - 0.5).slice(0, 10);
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
            `This is a room photo someone loves. We render furniture vignettes and give each one a "signature detail": the single unexpected thing that makes it memorable. ` +
            `Find what in this photo is surprising or memorable (not the furniture itself, which we replace with our products) and write it as signature details we could reuse in other rooms.\n\n` +
            `Examples of the format and tone:\n${examples.map((t) => `- ${t.text}`).join('\n')}\n\n` +
            `Write 1 to 3 candidates, the strongest first. Each:\n` +
            `- One sentence, concrete and visual (materials, colors, where it is), under 30 words, written so it works in a different room than this one.\n` +
            `- Never on a seat, never on or covering the main furniture. No people, readable text, logos, or brand names.\n` +
            `- "category": one of ${CATEGORIES.join(', ')}.\n` +
            `- "styles": the design styles it suits, from: ${styleNames.join(', ')}. [] if it suits almost any style.\n` +
            `Return only JSON: [{"text": string, "category": string, "styles": string[]}]`,
        },
      ],
    }],
  });
  const json = JSON.parse(replyText(message).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  const allowed = new Map(styleNames.map((n) => [n.toLowerCase(), n]));
  return (Array.isArray(json) ? json : [])
    .map((c) => ({
      text: String(c.text || '').trim(),
      category: CATEGORIES.find((k) => k.toLowerCase() === String(c.category || '').toLowerCase()) || 'Unexpected object',
      styles: (Array.isArray(c.styles) ? c.styles : []).map((st) => allowed.get(String(st).toLowerCase())).filter(Boolean),
    }))
    .filter((c) => c.text)
    .slice(0, 3);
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

