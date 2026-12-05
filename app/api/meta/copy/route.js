import { NextResponse } from 'next/server';
import { generateAdCopy } from '../../../../lib/adCopy.js';
import { fetchCleanImage, resizeImageBuffer } from '../../../../lib/cleanImage.js';

/**
 * POST /api/meta/copy
 * Body: { imageUrl, style, roomType, products, heroHandle }
 * Drafts Facebook ad primary text / headline / description and the hero product link.
 */
export async function POST(request) {
  try {
    const { imageUrl, style, roomType, products, heroHandle } = await request.json();
    let image;
    if (/^https?:\/\//.test(imageUrl || '')) {
      try {
        const { buffer } = await fetchCleanImage(imageUrl);
        image = { base64: (await resizeImageBuffer(buffer)).toString('base64'), mediaType: 'image/jpeg' };
      } catch (err) {
        console.warn('[/api/meta/copy] Could not load the image for Claude:', err.message);
      }
    }
    return NextResponse.json(await generateAdCopy({ style, roomType, products: products || [], heroHandle, image }));
  } catch (err) {
    console.error('[/api/meta/copy]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
