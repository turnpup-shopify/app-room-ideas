import { NextResponse } from 'next/server';
import { storyCandidates, frameFor, thumbFor, saveVideo, readVideo } from '../../../../lib/storyFrames.js';
import { imagesToStory, maxStoryImages, storyDuration, STORY_MAX_SECONDS } from '../../../../lib/storyVideo.js';

/**
 * GET /api/stories/video → { renders, maxSeconds }   Renders that can go in a stitched Story, newest first.
 * GET /api/stories/video?id=<videoId>[&download=1] → the MP4.
 * GET /api/stories/video?thumb=<renderId> → a 480px JPEG of the render.
 */
export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const thumb = params.get('thumb');
  if (thumb) {
    try {
      return new Response(await thumbFor(thumb), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
    } catch (err) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
  }
  const id = params.get('id');
  if (id) {
    const video = readVideo(id);
    if (!video) return NextResponse.json({ error: 'Unknown video' }, { status: 404 });
    const headers = { 'Content-Type': 'video/mp4', 'Content-Length': String(video.length) };
    if (params.get('download')) headers['Content-Disposition'] = `attachment; filename="htgt-story-${id.slice(0, 8)}.mp4"`;
    return new Response(video, { headers });
  }
  return NextResponse.json({ renders: storyCandidates(), maxSeconds: STORY_MAX_SECONDS });
}

/**
 * POST /api/stories/video  { ids: [renderId…], seconds }
 * Stitches the renders, in order, into one Story MP4 with the link-in-bio label. → { id, url, duration }
 */
export const maxDuration = 300;

export async function POST(request) {
  try {
    const { ids = [], seconds = 3 } = await request.json();
    const secs = Math.min(8, Math.max(2, Number(seconds) || 3));
    if (!ids.length) return NextResponse.json({ error: 'Pick at least one image.' }, { status: 400 });
    if (ids.length > maxStoryImages(secs)) {
      return NextResponse.json({ error: `At ${secs}s each, a Story fits ${maxStoryImages(secs)} images.` }, { status: 400 });
    }
    const frames = [];
    for (const id of ids) frames.push(await frameFor(id));
    const id = saveVideo(await imagesToStory(frames, { seconds: secs }));
    console.log(`[/api/stories/video] Stitched ${ids.length} renders into ${id}`);
    return NextResponse.json({ id, url: `/api/stories/video?id=${id}`, duration: storyDuration(ids.length, secs) });
  } catch (err) {
    console.error('[/api/stories/video]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
