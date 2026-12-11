import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { authInfo, publishStory } from '../../../../lib/meta.js';
import { fetchCleanImage } from '../../../../lib/cleanImage.js';
import { stillToStory } from '../../../../lib/storyVideo.js';
import { readVideo } from '../../../../lib/storyFrames.js';

// Stories already posted, by source image (gitignored), so a render isn't posted twice
const POSTED_FILE = path.join(process.cwd(), 'instagram-posted.json');
const readPosted = () => { try { return JSON.parse(fs.readFileSync(POSTED_FILE, 'utf8')); } catch { return []; } };

/**
 * POST /api/instagram/publish
 * Body: { imageUrl } or { videoId }
 * imageUrl: cleans the 9:16 render, turns it into an 8 second video, and posts it as a Story.
 * videoId: posts a stitched Story from /api/stories/video.
 * Returns { mediaId, permalink, username }. 409 when this image or video was already posted.
 */
export const maxDuration = 300;

export async function POST(request) {
  if (!authInfo().connected) return NextResponse.json({ error: 'Connect Facebook first.' }, { status: 400 });
  try {
    const { imageUrl, videoId } = await request.json();
    if (!imageUrl && !videoId) return NextResponse.json({ error: 'Image or video is required.' }, { status: 400 });

    const earlier = readPosted().find((r) => (videoId ? r.videoId === videoId : r.sourceImageUrl === imageUrl));
    if (earlier) return NextResponse.json({ error: `This ${videoId ? 'video' : 'image'} is already on Instagram.`, permalink: earlier.permalink }, { status: 409 });

    let video;
    if (videoId) {
      video = readVideo(videoId);
      if (!video) return NextResponse.json({ error: 'That video is gone. Make it again.' }, { status: 404 });
    } else {
      const { buffer } = await fetchCleanImage(imageUrl);
      video = await stillToStory(buffer);
    }
    const result = await publishStory({ video });
    const source = videoId ? { videoId } : { sourceImageUrl: imageUrl };
    fs.writeFileSync(POSTED_FILE, JSON.stringify([...readPosted(), { ...result, type: 'story', ...source, postedAt: new Date().toISOString() }], null, 2));
    console.log(`[/api/instagram/publish] Posted Story ${result.mediaId}`);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/instagram/publish]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
