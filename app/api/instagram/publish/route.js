import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { authInfo, publishStory } from '../../../../lib/meta.js';
import { fetchCleanImage } from '../../../../lib/cleanImage.js';
import { stillToStory } from '../../../../lib/storyVideo.js';

// Stories already posted, by source image (gitignored), so a render isn't posted twice
const POSTED_FILE = path.join(process.cwd(), 'instagram-posted.json');
const readPosted = () => { try { return JSON.parse(fs.readFileSync(POSTED_FILE, 'utf8')); } catch { return []; } };

/**
 * POST /api/instagram/publish
 * Body: { imageUrl }
 * Cleans the 9:16 render, turns it into an 8 second video, and posts it as a Story. Returns { mediaId, permalink, username }.
 * 409 when this image was already posted.
 */
export const maxDuration = 300;

export async function POST(request) {
  if (!authInfo().connected) return NextResponse.json({ error: 'Connect Facebook first.' }, { status: 400 });
  try {
    const { imageUrl } = await request.json();
    if (!imageUrl) return NextResponse.json({ error: 'Image is required.' }, { status: 400 });

    const earlier = readPosted().find((r) => r.sourceImageUrl === imageUrl);
    if (earlier) return NextResponse.json({ error: 'This image is already on Instagram.', permalink: earlier.permalink }, { status: 409 });

    const { buffer } = await fetchCleanImage(imageUrl);
    const video = await stillToStory(buffer);
    const result = await publishStory({ video });
    fs.writeFileSync(POSTED_FILE, JSON.stringify([...readPosted(), { ...result, type: 'story', sourceImageUrl: imageUrl, postedAt: new Date().toISOString() }], null, 2));
    console.log(`[/api/instagram/publish] Posted Story ${result.mediaId}`);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/instagram/publish]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
