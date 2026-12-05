import { exchangeCode } from '../../../../lib/meta.js';

/** GET /api/meta/callback: Facebook Login redirect. Saves a long-lived token to meta-auth.json. */
export async function GET(request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  if (!code) {
    return page('Connection failed', url.searchParams.get('error_description') || url.searchParams.get('error') || 'No authorization code received', 400);
  }
  try {
    await exchangeCode(code, `${url.origin}/api/meta/callback`, url.searchParams.get('state'));
    return page('Facebook connected', 'You can close this tab and go back to the app.', 200);
  } catch (err) {
    console.error('[/api/meta/callback]', err);
    return page('Connection failed', err.message, 500);
  }
}

function page(title, message, status) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const html = `<!DOCTYPE html><html><head><title>${esc(title)}</title></head>
<body style="font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #fafaf9;">
  <div style="text-align: center; max-width: 420px; padding: 2rem;">
    <div style="font-size: 3rem; margin-bottom: 1rem;">${status === 200 ? '&#10003;' : '&#10007;'}</div>
    <h1 style="font-size: 1.25rem; color: #1c1917; margin-bottom: 0.5rem;">${esc(title)}</h1>
    <p style="color: #78716c; font-size: 0.875rem;">${esc(message)}</p>
  </div>${status === 200 ? '<script>setTimeout(() => window.close(), 1500)</script>' : ''}
</body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html' } });
}
