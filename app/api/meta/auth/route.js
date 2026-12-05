import { NextResponse } from 'next/server';
import { getAuthUrl } from '../../../../lib/meta.js';

/** GET /api/meta/auth → { authUrl } for Facebook Login (callback: /api/meta/callback). */
export async function GET(request) {
  try {
    const redirectUri = `${new URL(request.url).origin}/api/meta/callback`;
    return NextResponse.json({ authUrl: getAuthUrl(redirectUri) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
