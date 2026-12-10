import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { authInfo, publishReel } from '../../../../lib/meta.js';
import { fetchCleanImage } from '../../../../lib/cleanImage.js';
import { stillToReel } from '../../../../lib/reelVideo.js';
import { REEL_CAPTION_MAX } from '../../../../lib/reelCopy.js';

// Reels already posted, by source image (gitignored), so a render isn't posted twice
const POSTED_FILE = path.join(process.cwd(), 'instagram-posted.json');
const readPosted = () => { try { return JSON.parse(fs.readFileSync(POSTED_FILE, 'utf8')); } catch { return []; } };

/**
 * POST /api/instagram/publish
 * Body: { imageUrl, caption, shareToFeed }
 * Cleans the 9:16 render, turns it into an 8 second Reel, and posts it. Returns { mediaId, permalink, username }.
 * 409 when this image was already posted.
 */
export const maxDuration = 300;

export async function POST(request) {
  if (!authInfo().connected) return NextResponse.json({ error: 'Connect Facebook first.' }, { status: 400 });
  try {
    const { imageUrl, caption, shareToFeed = true } = await request.json();
    if (!imageUrl || !caption?.trim()) return NextResponse.json({ error: 'Image and caption are required.' }, { status: 400 });
    if (caption.length > REEL_CAPTION_MAX) return NextResponse.json({ error: `Caption is over ${REEL_CAPTION_MAX} characters.` }, { status: 400 });
    if ((caption.match(/#/g) || []).length > 30) return NextResponse.json({ error: 'Instagram allows at most 30 hashtags.' }, { status: 400 });

    const earlier = readPosted().find((r) => r.sourceImageUrl === imageUrl);
    if (earlier) return NextResponse.json({ error: 'This image is already on Instagram.', permalink: earlier.permalink }, { status: 409 });

    const { buffer } = await fetchCleanImage(imageUrl);
    const video = await stillToReel(buffer);
    const result = await publishReel({ video, caption: caption.trim(), shareToFeed });
    fs.writeFileSync(POSTED_FILE, JSON.stringify([...readPosted(), { ...result, sourceImageUrl: imageUrl, caption: caption.trim(), postedAt: new Date().toISOString() }], null, 2));
    console.log(`[/api/instagram/publish] Posted Reel ${result.mediaId}`);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/instagram/publish]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
