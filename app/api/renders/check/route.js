import { NextResponse } from 'next/server';
import { checkRender } from '../../../../lib/imageCheck.js';

/**
 * POST /api/renders/check
 * { imageUrl, prompt, products: [{ title, productType, images, accessory }] }
 *   → { pass, issues: [{ type, severity, detail }], summary }
 * Claude checks a new render against the product photos and the image rules (lib/imageCheck.js).
 */
export async function POST(request) {
  try {
    const body = await request.json();
    if (!body.imageUrl) return NextResponse.json({ error: 'imageUrl is required' }, { status: 400 });
    const started = Date.now();
    const result = await checkRender(body);
    console.log(`[renders/check] ${result.pass ? 'pass' : 'fail'}, ${result.issues.length} issue(s), ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[/api/renders/check]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
