import { NextResponse } from 'next/server';
import { setPage } from '../../../../lib/meta.js';

/** POST /api/meta/page  Body: { pageId }. Saves the Facebook Page ads run as. */
export async function POST(request) {
  const { pageId } = await request.json();
  if (!pageId) return NextResponse.json({ error: 'pageId is required' }, { status: 400 });
  setPage(String(pageId));
  return NextResponse.json({ ok: true });
}
