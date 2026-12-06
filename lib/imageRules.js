import fs from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { fetchCleanImage, resizeImageBuffer } from './cleanImage.js';

// Image rules: standing instructions for the image model, learned from rejected renders.
// prompts/image-rules.md holds one rule per "- " line, optionally scoped with "(when: a, b)".
// /api/generate appends the rules that apply to each prompt, so they reach every card at once,
// including ones already on screen. A reject on a card can propose a new rule (proposeRule),
// which the user edits and approves before it's written.
const RULES_FILE = path.join(process.cwd(), 'prompts', 'image-rules.md');
const MODEL = process.env.IMAGE_RULES_MODEL || 'claude-sonnet-5-5';
const RULE_LINE = /^- (.+?)(?:\s*\(when:\s*([^)]*)\))?\s*$/;

function readFile() {
  try {
    return fs.readFileSync(RULES_FILE, 'utf8');
  } catch {
    return '# Image rules\n\n';
  }
}

/** @returns {{ text: string, when: string[] }[]} */
export function readRules() {
  return readFile().split('\n').map((line) => line.match(RULE_LINE)).filter(Boolean).map((m) => ({
    text: m[1].trim(),
    when: (m[2] || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean),
  }));
}

function ruleLine({ text, when = [] }) {
  const clean = String(text).replace(/\s+/g, ' ').replace(/\(when:[^)]*\)/i, '').trim();
  return `- ${clean}${when.length ? ` (when: ${when.join(', ')})` : ''}`;
}

/** Append a rule. Returns false if the same text is already there. */
export function addRule(rule) {
  const text = String(rule.text || '').trim();
  if (!text) throw new Error('Rule text is required');
  if (readRules().some((r) => r.text.toLowerCase() === text.toLowerCase())) return false;
  const when = (rule.when || []).map((w) => String(w).trim().toLowerCase()).filter(Boolean);
  const file = readFile().replace(/\s*$/, '\n');
  fs.writeFileSync(RULES_FILE, `${file}${ruleLine({ text, when })}\n`);
  return true;
}

/** Delete the rule with this text. Returns false if it wasn't found. */
export function deleteRule(text) {
  const lines = readFile().split('\n');
  const kept = lines.filter((line) => line.match(RULE_LINE)?.[1].trim() !== text);
  if (kept.length === lines.length) return false;
  fs.writeFileSync(RULES_FILE, kept.join('\n'));
  return true;
}

/** Rules whose trigger words appear in the prompt (word start, so "chair" matches "chairs"). */
export function rulesForPrompt(prompt) {
  const text = String(prompt || '').toLowerCase();
  return readRules().filter((r) => r.when.length === 0 || r.when.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text)));
}

/** The prompt with the applicable rules appended as a block, and how many applied. */
export function applyImageRules(prompt) {
  const rules = rulesForPrompt(prompt);
  if (rules.length === 0) return { prompt, count: 0 };
  return {
    prompt: `${prompt}\n\nStyling rules (always follow):\n${rules.map((r) => `- ${r.text}`).join('\n')}`,
    count: rules.length,
  };
}

/**
 * Turn a reject into a proposed rule. Claude sees the render, the user's reasons, the prompt,
 * and the existing rules, and writes one general instruction for the image model (not a fix
 * for this one image), with trigger words when the problem only happens around certain products.
 * @returns {Promise<{ rule: string, when: string[], duplicateOf: string|null, note: string }>}
 */
export async function proposeRule({ reasons = [], note = '', imageUrl, prompt }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');

  const content = [];
  if (/^https?:\/\//.test(imageUrl || '')) {
    try {
      const { buffer } = await fetchCleanImage(imageUrl);
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await resizeImageBuffer(buffer)).toString('base64') } });
    } catch (err) {
      console.warn('[imageRules] Could not load the render:', err.message);
    }
  }
  const existing = readRules();
  content.push({
    type: 'text',
    text:
      `A furniture room render was rejected.\n` +
      `What's wrong, per the reviewer: ${[...reasons, note].filter(Boolean).join('; ') || '(no reason given, judge from the image)'}\n\n` +
      `The prompt that produced it:\n<prompt>\n${String(prompt || '').slice(0, 6000)}\n</prompt>\n\n` +
      `Existing rules:\n${existing.length ? existing.map((r) => ruleLine(r)).join('\n') : '(none)'}\n\n` +
      `Write ONE rule to add to every future image prompt so this kind of mistake doesn't happen again.\n` +
      `- General, not about this image: name the kind of product or placement, never this product's name or this room.\n` +
      `- An instruction the image model can follow, stated positively where possible ("seats stay empty; decor goes on tables"), one or two sentences, no jargon.\n` +
      `- "when": lowercase trigger words (singular nouns like chair, mirror, lamp) when the rule only matters around certain products; [] if it always applies.\n` +
      `- If an existing rule already covers it, set "duplicateOf" to that rule's text and write a stronger version of it in "rule" that keeps every exception, condition, and trigger word of the old one.\n` +
      `- "note": one short sentence for the reviewer on what you saw.\n` +
      `Return only JSON: {"rule": string, "when": string[], "duplicateOf": string|null, "note": string}`,
  });

  const client = new Anthropic({ apiKey });
  const message = await client.messages.create({ model: MODEL, max_tokens: 4000, messages: [{ role: 'user', content }] });
  const json = JSON.parse(replyText(message).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  return {
    rule: String(json.rule || '').trim(),
    when: Array.isArray(json.when) ? json.when.map((w) => String(w).toLowerCase().trim()).filter(Boolean) : [],
    duplicateOf: json.duplicateOf || null,
    note: String(json.note || ''),
  };
}
