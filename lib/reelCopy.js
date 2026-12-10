import Anthropic from '@anthropic-ai/sdk';
import { readPrompt, replyText, scrub } from './pinCopy.js';

// Instagram caps captions at 2200 characters and 30 hashtags; the guide keeps them far shorter
export const REEL_CAPTION_MAX = 2200;
const HOOK_MAX = 90;

const MODEL = process.env.REEL_COPY_MODEL || process.env.PIN_COPY_MODEL || 'claude-sonnet-5-5';

/** Reel caption guide plus the no-ai-slop skill, read on each call so edits apply without a restart. */
function reelSystemPrompt() {
  const text =
    'You write Instagram Reel captions for HTGT Furniture. Follow the caption guide below. ' +
    'Apply every word and pattern rule from the no-ai-slop skill to what you write. That skill is written for editing a draft: ' +
    'ignore its parts about asking the user questions, preserving a writer\'s voice, and returning a "What changed" section. ' +
    'Where the two disagree, the caption guide wins.\n\n' +
    `<caption_guide>\n${readPrompt('instagram-reel-guide.md')}\n</caption_guide>\n\n` +
    `<no_ai_slop>\n${readPrompt('no-ai-slop.md')}\n</no_ai_slop>\n\n` +
    `<no_ai_slop_checklist>\n${readPrompt('no-ai-slop-eval.md')}\n</no_ai_slop_checklist>`;
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

function checkCaption(c) {
  const problems = [];
  if (!c.text) problems.push('Missing text.');
  const hook = String(c.text || '').split(/(?<=[.?])\s/)[0];
  if (hook.length > HOOK_MAX) problems.push(`The first sentence is ${hook.length} characters; keep it to ${HOOK_MAX}.`);
  if (/[—–;:!]|\s-\s/.test(c.text || '')) problems.push('Remove dashes, semicolons, colons, and exclamation marks.');
  if (/https?:\/\//.test(c.text || '')) problems.push('No URLs; say "at the link in our bio".');
  const tags = c.hashtags || [];
  if (tags.length < 3 || tags.length > 5) problems.push(`Use 3 to 5 hashtags, not ${tags.length}.`);
  return problems;
}

const hashtagLine = (tags) => tags.map((t) => `#${String(t).replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase()}`).filter((t) => t.length > 1).join(' ');

/**
 * Draft a Reel caption (sentences, then a hashtag line) for a 9:16 room image.
 * Uses Claude (sees the image when given) when ANTHROPIC_API_KEY is set; otherwise a template.
 * @param {{ style: string, roomType: string, products: Array<{title, handle?, productType?, materials?, dimensions?}>, heroHandle?: string, image?: { base64: string, mediaType: string } }} opts
 * @returns {Promise<{ caption: string }>}
 */
export async function generateReelCaption({ style, roomType, products = [], heroHandle, image }) {
  const room = roomType || 'room';
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (apiKey && products.length) {
    const productList = products.map((p, i) => `${i}. ` + [p.title, p.productType, p.materials && `materials: ${p.materials}`, p.dimensions && `dimensions: ${p.dimensions}`].filter(Boolean).join(' | ')).join('\n');
    const messages = [{
      role: 'user',
      content: [
        ...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } }] : []),
        { type: 'text', text:
          `Write the caption for one Instagram Reel made from this ${style} ${room} image.\n\n` +
          (image ? 'Describe only what is visible in the image. Take materials, finishes, and sizes from the product data.\n\n' : '') +
          `Products in the room:\n${productList}\n\n` +
          (heroHandle ? `The hero product has handle "${heroHandle}".\n\n` : 'Pick ONE hero product: the most prominent piece in the image.\n\n') +
          'Return JSON only, no code fences, with keys:\n' +
          '- "text": the caption sentences (guide sections 1 and 2), no hashtags.\n' +
          '- "hashtags": array of 3 to 5 hashtags without the # (guide section 3).\n' },
      ],
    }];
    try {
      const client = new Anthropic({ apiKey });
      let json = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const message = await client.messages.create({ model: MODEL, max_tokens: 3000, system: reelSystemPrompt(), messages });
        const raw = replyText(message);
        json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
        const problems = checkCaption(json);
        if (!problems.length) break;
        console.warn(`[reelCopy] Draft ${attempt + 1} broke rules:`, problems);
        messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `Fix these and return the full JSON again:\n- ${problems.join('\n- ')}` });
      }
      if (json?.text) return { caption: `${scrub(json.text)}\n\n${hashtagLine((json.hashtags || []).slice(0, 5))}`.trim() };
    } catch (err) {
      console.warn('[reelCopy] Claude caption failed, using fallback:', err.message);
    }
  }

  // Fallback template
  const hero = (heroHandle && products.find((p) => p.handle === heroHandle)) || products.find((p) => p.materials) || products[0] || {};
  const heroType = (hero.productType || 'furniture').toLowerCase().replace(/s$/, '');
  const material = String(hero.materials || '').split(/[,;]/)[0].trim().toLowerCase();
  const styleLc = style.toLowerCase();
  const roomLc = room.toLowerCase().split(',')[0].trim();
  return {
    caption: `A ${styleLc} ${roomLc} built around ${material ? `a ${material} ${heroType}` : `the ${hero.title || heroType}`}.\n` +
      `Shop the ${heroType} at the link in our bio.\n\n${hashtagLine([`${styleLc}${roomLc}`, `${styleLc}decor`, heroType])}`,
  };
}
