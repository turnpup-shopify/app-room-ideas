import { NextResponse } from 'next/server';
import { generateReelCaption } from '../../../../lib/reelCopy.js';
import { fetchCleanImage, resizeImageBuffer } from '../../../../lib/cleanImage.js';

/**
 * POST /api/instagram/copy
 * Body: { imageUrl, style, roomType, products, heroHandle }
 * Drafts an Instagram Reel caption (sentences plus a hashtag line).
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
        console.warn('[/api/instagram/copy] Could not load the image for Claude:', err.message);
      }
    }
    return NextResponse.json(await generateReelCaption({ style, roomType, products: products || [], heroHandle, image }));
  } catch (err) {
    console.error('[/api/instagram/copy]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
