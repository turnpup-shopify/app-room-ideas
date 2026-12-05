import Anthropic from '@anthropic-ai/sdk';
import { readPrompt, replyText, scrub, productPageUrl } from './pinCopy.js';

// Facebook feed limits from prompts/facebook-ad-guide.md (Meta truncates past these)
export const AD_PRIMARY_MAX = 125;
export const AD_HEADLINE_MAX = 40;
export const AD_DESCRIPTION_MAX = 30;

const MODEL = process.env.AD_COPY_MODEL || process.env.PIN_COPY_MODEL || 'claude-sonnet-5-5';

/** HTGT ad guide plus the no-ai-slop skill, read on each call so edits apply without a restart. */
function adSystemPrompt() {
  const text =
    'You write Facebook and Instagram ad copy for HTGT Furniture. Follow the ad guide below. ' +
    'Apply every word and pattern rule from the no-ai-slop skill to what you write. That skill is written for editing a draft: ' +
    'ignore its parts about asking the user questions, preserving a writer\'s voice, and returning a "What changed" section. ' +
    'Where the two disagree, the ad guide wins.\n\n' +
    `<ad_guide>\n${readPrompt('facebook-ad-guide.md')}\n</ad_guide>\n\n` +
    `<no_ai_slop>\n${readPrompt('no-ai-slop.md')}\n</no_ai_slop>\n\n` +
    `<no_ai_slop_checklist>\n${readPrompt('no-ai-slop-eval.md')}\n</no_ai_slop_checklist>`;
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

function checkAd(ad) {
  const problems = [];
  if (!ad.primaryText || !ad.headline) problems.push('Missing primaryText or headline.');
  if (ad.primaryText?.length > AD_PRIMARY_MAX) problems.push(`primaryText is ${ad.primaryText.length} characters; keep it to ${AD_PRIMARY_MAX}.`);
  if (ad.headline?.length > AD_HEADLINE_MAX) problems.push(`headline is ${ad.headline.length} characters; keep it to ${AD_HEADLINE_MAX}.`);
  if (ad.description?.length > AD_DESCRIPTION_MAX) problems.push(`description is ${ad.description.length} characters; keep it to ${AD_DESCRIPTION_MAX}.`);
  if (/[—–;:!]|\s-\s/.test(`${ad.primaryText} ${ad.headline} ${ad.description}`)) problems.push('Remove dashes, semicolons, colons, and exclamation marks.');
  return problems;
}

/**
 * Draft primary text / headline / description for a 4:5 room ad, linking to the hero product.
 * Uses Claude (sees the image when given) when ANTHROPIC_API_KEY is set; otherwise a template.
 * @param {{ style: string, roomType: string, products: Array<{title, handle?, productType?, materials?, dimensions?}>, heroHandle?: string, image?: { base64: string, mediaType: string } }} opts
 * @returns {Promise<{ primaryText: string, headline: string, description: string, link: string }>}
 */
export async function generateAdCopy({ style, roomType, products = [], heroHandle, image }) {
  const room = roomType || 'room';
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (apiKey && products.length) {
    const productList = products.map((p, i) => `${i}. ` + [p.title, p.productType, p.materials && `materials: ${p.materials}`, p.dimensions && `dimensions: ${p.dimensions}`].filter(Boolean).join(' | ')).join('\n');
    const messages = [{
      role: 'user',
      content: [
        ...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } }] : []),
        { type: 'text', text:
          `Write the copy for one Facebook feed ad using this ${style} ${room} image.\n\n` +
          (image ? 'Describe only what is visible in the image. Take materials, finishes, and sizes from the product data.\n\n' : '') +
          `Products in the room:\n${productList}\n\n` +
          (heroHandle ? `The ad links to the product with handle "${heroHandle}". That product is the hero.\n\n` : 'Pick ONE hero product: the most prominent piece in the image.\n\n') +
          'Return JSON only, no code fences, with keys:\n' +
          '- "heroIndex": number of the hero product in the list.\n' +
          `- "primaryText": guide section 1, at most ${AD_PRIMARY_MAX} characters.\n` +
          `- "headline": guide section 2, at most ${AD_HEADLINE_MAX} characters.\n` +
          `- "description": guide section 3, at most ${AD_DESCRIPTION_MAX} characters.\n` },
      ],
    }];
    try {
      const client = new Anthropic({ apiKey });
      let json = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const message = await client.messages.create({ model: MODEL, max_tokens: 3000, system: adSystemPrompt(), messages });
        const raw = replyText(message);
        json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
        const problems = checkAd(json);
        if (!problems.length) break;
        console.warn(`[adCopy] Draft ${attempt + 1} broke rules:`, problems);
        messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `Fix these and return the full JSON again:\n- ${problems.join('\n- ')}` });
      }
      if (json?.primaryText && json?.headline) {
        const hero = (heroHandle && products.find((p) => p.handle === heroHandle)) || products[Number(json.heroIndex)] || products[0];
        return {
          primaryText: scrub(json.primaryText),
          headline: scrub(json.headline),
          description: scrub(json.description || ''),
          link: productPageUrl(hero?.handle),
        };
      }
    } catch (err) {
      console.warn('[adCopy] Claude ad copy failed, using fallback:', err.message);
    }
  }

  // Fallback template
  const hero = (heroHandle && products.find((p) => p.handle === heroHandle)) || products.find((p) => p.materials) || products[0] || {};
  const heroType = (hero.productType || 'furniture').toLowerCase().replace(/s$/, '');
  const material = String(hero.materials || '').split(/[,;]/)[0].trim().toLowerCase();
  const styleLc = style.toLowerCase();
  const roomLc = room.toLowerCase();
  return {
    primaryText: `A ${styleLc} ${roomLc} built around ${material ? `a ${material} ${heroType}` : `the ${hero.title || heroType}`}.`,
    headline: (hero.title || `${style} ${heroType}`).slice(0, AD_HEADLINE_MAX),
    description: `${style} ${roomLc}`.slice(0, AD_DESCRIPTION_MAX),
    link: productPageUrl(hero.handle),
  };
}
