import JSZip from 'jszip';
import { fetchCleanImage } from '../../../lib/cleanImage.js';

const CONCURRENCY = 4;

/**
 * POST /api/download-images
 * Body: { images: [{ url, name }] }
 * Returns a ZIP of just the rendered images, each metadata-stripped JPEG named <name>.jpg.
 * Images that can't be fetched are left out; the count is in the X-Skipped header.
 */
export async function POST(request) {
  try {
    const { images } = await request.json();
    if (!Array.isArray(images) || images.length === 0) {
      return new Response('images is required', { status: 400 });
    }

    const zip = new JSZip();
    const usedNames = new Set();
    let skipped = 0;
    let next = 0;

    async function worker() {
      while (next < images.length) {
        const { url, name } = images[next++];
        try {
          const { buffer } = await fetchCleanImage(url);
          const base = (name || 'room-image').replace(/[^a-z0-9-_]+/gi, '-');
          let file = `${base}.jpg`;
          for (let n = 2; usedNames.has(file); n++) file = `${base}-${n}.jpg`;
          usedNames.add(file);
          zip.file(file, buffer);
        } catch (err) {
          skipped++;
          console.warn(`[download-images] Skipped ${url}: ${err.message}`);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, images.length) }, worker));

    if (usedNames.size === 0) return new Response('None of the images could be fetched', { status: 502 });

    const content = await zip.generateAsync({ type: 'nodebuffer' });
    return new Response(content, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="room-images.zip"',
        'X-Skipped': String(skipped),
      },
    });
  } catch (err) {
    console.error('[/api/download-images]', err);
    return new Response(err.message, { status: 500 });
  }
}
