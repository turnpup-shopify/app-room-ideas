import Anthropic from '@anthropic-ai/sdk';
import { replyText } from './pinCopy.js';
import { fetchCleanImage, resizeImageBuffer } from './cleanImage.js';
import { rulesForPrompt } from './imageRules.js';

// Render check: before the user reviews a new image, Claude compares it with the products'
// reference photos and the image rules that applied to its prompt. A major issue fails the
// check, and the card can redo the render once on its own.
const MODEL = process.env.IMAGE_CHECK_MODEL || 'claude-sonnet-5-5';
const MAX_PRODUCTS = 8;
const REF_PX = 384;

async function imageBlock(buffer, max) {
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await resizeImageBuffer(buffer, max)).toString('base64') } };
}

async function referenceBlock(url) {
  const fetchUrl = url.includes('cdn.shopify.com') ? `${url}${url.includes('?') ? '&' : '?'}width=${REF_PX * 2}` : url;
  const res = await fetch(fetchUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return imageBlock(Buffer.from(await res.arrayBuffer()), REF_PX);
}

/**
 * @param {{ imageUrl: string, prompt: string, products: { title, productType, images, accessory }[] }} input
 *   prompt is the card's prompt as sent to /api/generate (before the image rules were appended)
 * @returns {Promise<{ pass: boolean, issues: { type: 'product'|'rule'|'defect', severity: 'major'|'minor', detail: string }[], summary: string }>}
 */
export async function checkRender({ imageUrl, prompt = '', products = [] }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');

  const { buffer } = await fetchCleanImage(imageUrl);
  const content = [{ type: 'text', text: 'The render to check:' }, await imageBlock(buffer, 1024)];

  // One reference photo per product, labeled so Claude can name what doesn't match
  const listed = products.filter((p) => p.images?.length).slice(0, MAX_PRODUCTS);
  const refs = await Promise.all(listed.map((p) => referenceBlock(p.images[0]).catch(() => null)));
  listed.forEach((p, i) => {
    if (!refs[i]) return;
    content.push({ type: 'text', text: `Reference photo ${i + 1}: ${p.title} (${p.productType || 'product'}${p.accessory ? ', decor accessory' : ''})` }, refs[i]);
  });

  const rules = rulesForPrompt(prompt);
  const framed = /FINAL FRAMING/.test(prompt);
  const overlay = prompt.match(/TEXT OVERLAY[\s\S]*?["“]([^"”]+)["”]/)?.[1];

  content.push({
    type: 'text',
    text:
      `This is an AI render of a furniture room for a store listing and Pinterest. Every product above is sold in the store, so it must look like its reference photo.\n\n` +
      `The prompt it was made from:\n<prompt>\n${prompt.slice(0, 6000)}\n</prompt>\n\n` +
      (rules.length ? `Rules the image had to follow:\n${rules.map((r) => `- ${r.text}`).join('\n')}\n\n` : '') +
      `Check the render and list only problems you can clearly see:\n` +
      `- "product": a product looks different from its reference photo (shape, color, material, finish, proportions, number of arms/drawers/legs), or is missing. ` +
      (framed ? `The prompt crops to one featured product, so only that product has to be in frame; the others being absent is fine. ` : `A missing decor accessory is minor; missing furniture is major. `) + `\n` +
      `- "rule": one of the rules above is broken.\n` +
      `- "defect": warped or melted geometry, duplicated objects, furniture floating or clipping through walls/floor, impossible scale, stray text or logos` +
      (overlay ? `, or the overlay text isn't exactly "${overlay}" (misspelled, cut off, extra words)` : '') + `.\n` +
      `Severity: "major" if a shopper would notice or it misrepresents a product: furniture with a different silhouette, back, arms, legs or base, missing defining details (nailheads, tufting, hardware), a different color or material (another hue, much more saturated, clearly lighter or darker, a different weave or pattern), or the wrong count of pieces in a set. ` +
      `Judge color against the reference photo only, never the prompt: product titles sometimes name a color the photo doesn't show, and the photo is what the customer buys. ` +
      `"minor" for things a reviewer could live with: a slight shade shift from the scene's light that still reads as the same color, a decor accessory that's close but not exact. ` +
      `The prompt's "Signature detail" is a deliberate surprise, not a defect; report it only if it breaks a rule or a product.\n` +
      (/^Surreal (set|home) scene:/.test(prompt) ? `This is a deliberately surreal home (a living space shaped by a landscape, indoors and outdoors blending); the setting itself is not a defect, only the products and physical defects count.\n` : '') +
      `Don't report taste, mood, or styling choices. Small changes in lighting or angle versus the reference are fine. When unsure, leave it out.\n` +
      `"detail": one short sentence naming the product or object and what's wrong.\n` +
      `"summary": one short sentence on the image overall.\n` +
      `Return only JSON: {"issues": [{"type": string, "severity": string, "detail": string}], "summary": string}`,
  });

  const client = new Anthropic({ apiKey });
  const message = await client.messages.create({ model: MODEL, max_tokens: 4000, messages: [{ role: 'user', content }] });
  const json = JSON.parse(replyText(message).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  const issues = (Array.isArray(json.issues) ? json.issues : [])
    .map((i) => ({
      type: ['product', 'rule', 'defect'].includes(i.type) ? i.type : 'defect',
      severity: i.severity === 'major' ? 'major' : 'minor',
      detail: String(i.detail || '').trim(),
    }))
    .filter((i) => i.detail);
  return { pass: !issues.some((i) => i.severity === 'major'), issues, summary: String(json.summary || '') };
}
