import { NextResponse } from 'next/server';
import { disconnect } from '../../../../lib/meta.js';

/** POST /api/meta/disconnect: forget the saved Facebook login (meta-auth.json). */
export async function POST() {
  disconnect();
  return NextResponse.json({ ok: true });
}
