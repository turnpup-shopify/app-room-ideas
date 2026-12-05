import { NextResponse } from 'next/server';
import { missingConfig, uploadAdImage, createPausedAd } from '../../../../lib/meta.js';
import { fetchCleanImage } from '../../../../lib/cleanImage.js';

/**
 * POST /api/meta/ad
 * Body: { imageUrl, adsetId, name, link, primaryText, headline, description, cta }
 * Uploads the cleaned image and creates a PAUSED ad in the ad set. Returns { adId, creativeId, adsManagerUrl }.
 */
export async function POST(request) {
  const missing = missingConfig();
  if (missing.length) return NextResponse.json({ error: `Set ${missing.join(', ')} in .env.local` }, { status: 400 });
  try {
    const { imageUrl, adsetId, name, link, primaryText, headline, description, cta } = await request.json();
    if (!imageUrl || !adsetId || !link || !primaryText || !headline) {
      return NextResponse.json({ error: 'Image, ad set, link, primary text, and headline are required.' }, { status: 400 });
    }
    if (!/^https:\/\//.test(link)) return NextResponse.json({ error: 'Link must be an https URL.' }, { status: 400 });

    const { buffer } = await fetchCleanImage(imageUrl);
    const imageHash = await uploadAdImage(buffer);
    const result = await createPausedAd({ adsetId, name, imageHash, link, primaryText, headline, description, cta });
    console.log(`[/api/meta/ad] Created paused ad ${result.adId} in ad set ${adsetId}`);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/meta/ad]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
