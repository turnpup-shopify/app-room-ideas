import { NextResponse } from 'next/server';
import { pinLogRows, pinLogTsv, pinLogCsv, refreshPinLogMetrics, PIN_LOG_COLUMNS } from '../../../../lib/pinLog.js';

/**
 * GET /api/pinterest/log           → { columns, rows, warning? }
 * GET /api/pinterest/log?format=csv → pin-log-YYYY-MM-DD.csv download
 * GET /api/pinterest/log?format=tsv → tab separated text
 * Add &all=1 to include pins made on Pinterest itself (default: pins posted from the app).
 * POST /api/pinterest/log           → refresh metrics for up to 40 app pins { refreshed, remaining, error? }
 */
export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    const format = params.get('format');
    const { rows: all, warning } = await pinLogRows();
    const rows = params.get('all') === '1' ? all : all.filter((r) => r.source === 'app');
    if (format === 'csv') {
      return new Response(pinLogCsv(rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="pin-log-${new Date().toLocaleDateString('en-CA')}.csv"`,
        },
      });
    }
    if (format === 'tsv') return new Response(pinLogTsv(rows), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    return NextResponse.json({ columns: PIN_LOG_COLUMNS, rows, warning });
  } catch (err) {
    console.error('[pinterest/log]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST() {
  try {
    return NextResponse.json(await refreshPinLogMetrics());
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
