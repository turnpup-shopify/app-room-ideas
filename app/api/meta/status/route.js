import { NextResponse } from 'next/server';
import { missingConfig, listAdSets, listPages, authInfo, setPage } from '../../../../lib/meta.js';

/**
 * GET /api/meta/status
 * { configured, missing, auth: { connected, expired, userName, expiresAt, pageId, canLogin, source },
 *   pages: [{ id, name }], adSets: [{ id, name, status, campaign }], error? }
 */
export async function GET() {
  let auth = authInfo();
  const result = { auth, pages: [], adSets: [] };
  try {
    if (auth.connected && !process.env.META_PAGE_ID) {
      result.pages = await listPages();
      // One page: use it without asking
      if (!auth.pageId && result.pages.length === 1) {
        setPage(result.pages[0].id);
        auth = result.auth = authInfo();
      }
    }
    if (auth.connected && process.env.META_AD_ACCOUNT_ID) result.adSets = await listAdSets();
  } catch (err) {
    console.error('[/api/meta/status]', err);
    result.error = err.message;
  }
  const missing = missingConfig();
  return NextResponse.json({ ...result, configured: missing.length === 0, missing });
}
