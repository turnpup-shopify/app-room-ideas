import { NextResponse } from 'next/server';
import { readPinAnalytics, pinAnalyticsStatus, startPinAnalyticsPull, pinAnalyticsCsv } from '../../../../lib/pinAnalytics.js';

/**
 * GET  /api/pinterest/analytics            → { cache: { fetched_at, pinCount, metricKeys, rows } | null, status }
 * GET  /api/pinterest/analytics?status=1   → { status } (progress polling)
 * GET  /api/pinterest/analytics?format=csv → every row and column as CSV
 * POST /api/pinterest/analytics            → start (or resume) a pull in the background
 * Read only toward Pinterest: GET /pins and GET /boards.
 */
export async function GET(request) {
  const params = new URL(request.url).searchParams;
  if (params.get('status')) return NextResponse.json({ status: pinAnalyticsStatus() });
  const cache = readPinAnalytics();
  if (params.get('format') === 'csv') {
    if (!cache) return NextResponse.json({ error: 'Nothing pulled yet' }, { status: 404 });
    const day = cache.fetched_at.slice(0, 10);
    return new Response(pinAnalyticsCsv(cache.rows), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="pin-analytics-${day}.csv"` },
    });
  }
  return NextResponse.json({ cache, status: pinAnalyticsStatus() });
}

export async function POST() {
  const started = startPinAnalyticsPull();
  return NextResponse.json({ started, status: pinAnalyticsStatus() });
}
