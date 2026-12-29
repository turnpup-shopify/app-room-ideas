// Meta Graph API client: creates single-image link ads, always PAUSED, in an existing ad set, and
// posts Stories to the Instagram account linked to the Page.
// Auth: "Connect Facebook" in the ad modal (OAuth with META_APP_ID / META_APP_SECRET, 60-day token in
// meta-auth.json, gitignored), or a system-user token in META_ACCESS_TOKEN, which wins when set.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const API_VERSION = process.env.META_API_VERSION || 'v24.0';
const GRAPH = `https://graph.facebook.com/${API_VERSION}`;
const AUTH_FILE = path.join(process.cwd(), 'meta-auth.json');
const SCOPES = ['ads_management', 'ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'];
// OAuth state values issued by getAuthUrl, checked in the callback (global: routes can load separate module copies)
const pendingStates = (globalThis.__metaOAuthStates ??= new Set());

function readAuth() {
  try { return JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')); } catch { return null; }
}

function writeAuth(auth) {
  fs.writeFileSync(AUTH_FILE, JSON.stringify(auth, null, 2));
}

function accessToken() {
  if (process.env.META_ACCESS_TOKEN) return process.env.META_ACCESS_TOKEN;
  const auth = readAuth();
  return auth?.accessToken && (!auth.expiresAt || auth.expiresAt > Date.now()) ? auth.accessToken : null;
}

function pageId() {
  return process.env.META_PAGE_ID || readAuth()?.pageId || null;
}

/** Facebook Login URL. Uses META_LOGIN_CONFIG_ID (Facebook Login for Business) when set, else plain scopes. */
export function getAuthUrl(redirectUri) {
  if (!process.env.META_APP_ID) throw new Error('Set META_APP_ID in .env.local');
  const state = crypto.randomBytes(16).toString('hex');
  pendingStates.add(state);
  const params = new URLSearchParams({ client_id: process.env.META_APP_ID, redirect_uri: redirectUri, state, response_type: 'code' });
  if (process.env.META_LOGIN_CONFIG_ID) params.set('config_id', process.env.META_LOGIN_CONFIG_ID);
  else params.set('scope', SCOPES.join(','));
  return `https://www.facebook.com/${API_VERSION}/dialog/oauth?${params}`;
}

/** Exchange the OAuth code for a long-lived (about 60 day) user token and save it. */
export async function exchangeCode(code, redirectUri, state) {
  if (!pendingStates.delete(state)) throw new Error('Login state did not match. Start the connection again from the app.');
  const app = { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET };
  if (!app.client_id || !app.client_secret) throw new Error('Set META_APP_ID and META_APP_SECRET in .env.local');

  const short = await oauthGet({ ...app, redirect_uri: redirectUri, code });
  const long = await oauthGet({ ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
  const me = await fetch(`${GRAPH}/me?fields=name&access_token=${encodeURIComponent(long.access_token)}`).then((r) => r.json());
  writeAuth({
    ...readAuth(), // keep the chosen page across reconnects
    accessToken: long.access_token,
    expiresAt: long.expires_in ? Date.now() + long.expires_in * 1000 : null,
    userName: me.name ?? null,
    connectedAt: new Date().toISOString(),
  });
}

async function oauthGet(params) {
  const data = await fetch(`${GRAPH}/oauth/access_token?${new URLSearchParams(params)}`).then((r) => r.json());
  if (data.error || !data.access_token) throw new Error(data.error?.message || 'Facebook did not return a token');
  return data;
}

export function disconnect() {
  try { fs.unlinkSync(AUTH_FILE); } catch {}
}

/** Facebook Pages this login can run ads as. */
export async function listPages() {
  const data = await graph('me/accounts', { params: { fields: 'id,name', limit: '100' } });
  return (data.data ?? []).map((p) => ({ id: p.id, name: p.name }));
}

export function setPage(id) {
  writeAuth({ ...readAuth(), pageId: id });
}

/** Connection summary for the ad modal. */
export function authInfo() {
  const auth = readAuth();
  return {
    source: process.env.META_ACCESS_TOKEN ? 'env' : auth?.accessToken ? 'login' : null,
    connected: !!accessToken(),
    expired: !process.env.META_ACCESS_TOKEN && !!auth?.accessToken && !accessToken(),
    userName: auth?.userName ?? null,
    expiresAt: process.env.META_ACCESS_TOKEN ? null : auth?.expiresAt ?? null,
    pageId: pageId(),
    canLogin: !!(process.env.META_APP_ID && process.env.META_APP_SECRET),
  };
}

function accountId() {
  const id = String(process.env.META_AD_ACCOUNT_ID || '').trim();
  return id && (id.startsWith('act_') ? id : `act_${id}`);
}

/** What's still needed before ads can be created (empty when ready). */
export function missingConfig() {
  return [
    !process.env.META_AD_ACCOUNT_ID && 'META_AD_ACCOUNT_ID in .env.local',
    !accessToken() && 'a Facebook connection',
    !pageId() && 'a Facebook Page',
  ].filter(Boolean);
}

async function graph(path, { method = 'GET', params = {} } = {}) {
  const token = accessToken();
  if (!token) throw new Error('Facebook is not connected');
  const body = new URLSearchParams({ access_token: token });
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const res = method === 'GET'
    ? await fetch(`${GRAPH}/${path}?${body}`)
    : await fetch(`${GRAPH}/${path}`, { method, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    // error_user_msg is Meta's human explanation (policy, missing permission, bad link)
    throw new Error([e.error_user_title, e.error_user_msg || e.message || `Meta API ${res.status}`].filter(Boolean).join(': '));
  }
  return data;
}

/** Ad sets that can take a new ad (not archived or deleted), with their campaign names. */
export async function listAdSets() {
  const data = await graph(`${accountId()}/adsets`, {
    params: {
      fields: 'id,name,effective_status,campaign{name,objective}',
      effective_status: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
      limit: '200',
    },
  });
  return (data.data ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    status: s.effective_status,
    campaign: s.campaign?.name ?? '',
    objective: s.campaign?.objective ?? '',
  }));
}

/** Upload a JPEG to the ad account's image library. Returns its hash. */
export async function uploadAdImage(buffer) {
  const data = await graph(`${accountId()}/adimages`, { method: 'POST', params: { bytes: buffer.toString('base64') } });
  const hash = Object.values(data.images ?? {})[0]?.hash;
  if (!hash) throw new Error('Meta did not return an image hash');
  return hash;
}

/**
 * Create a single-image link ad, PAUSED, in an existing ad set.
 * @param {{ adsetId: string, name: string, imageHash: string, link: string, primaryText: string, headline: string, description?: string, cta?: string }} ad
 * @returns {Promise<{ adId: string, creativeId: string, adsManagerUrl: string }>}
 */
export async function createPausedAd({ adsetId, name, imageHash, link, primaryText, headline, description, cta = 'SHOP_NOW' }) {
  const instagramUserId = process.env.META_INSTAGRAM_USER_ID;
  const creative = await graph(`${accountId()}/adcreatives`, {
    method: 'POST',
    params: {
      name,
      object_story_spec: {
        page_id: pageId(),
        ...(instagramUserId ? { instagram_user_id: instagramUserId } : {}),
        link_data: {
          image_hash: imageHash,
          link,
          message: primaryText,
          name: headline,
          ...(description ? { description } : {}),
          call_to_action: { type: cta, value: { link } },
        },
      },
    },
  });
  const ad = await graph(`${accountId()}/ads`, {
    method: 'POST',
    params: { name, adset_id: adsetId, creative: { creative_id: creative.id }, status: 'PAUSED' },
  });
  const act = accountId().replace(/^act_/, '');
  return {
    adId: ad.id,
    creativeId: creative.id,
    adsManagerUrl: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${act}&selected_ad_ids=${ad.id}`,
  };
}

// ── Instagram Stories ──────────────────────────────────────────────────────────

/** The Instagram account to post as: META_INSTAGRAM_USER_ID, else the one linked to the chosen Page. */
export async function instagramAccount() {
  const id = process.env.META_INSTAGRAM_USER_ID || (pageId() && (await graph(pageId(), { params: { fields: 'instagram_business_account' } })).instagram_business_account?.id);
  if (!id) return null;
  const info = await graph(id, { params: { fields: 'username' } }).catch(() => ({}));
  return { id, username: info.username ?? null };
}

/**
 * Post an MP4 as a Story (24 hours; no caption, and the API can't add link stickers).
 * Uploads the bytes directly (resumable upload), waits for Instagram to process it, then publishes.
 * @param {{ video: Buffer }} story
 * @returns {Promise<{ mediaId: string, permalink: string|null, username: string|null }>}
 */
export async function publishStory({ video }) {
  const account = await instagramAccount();
  if (!account) throw new Error('No Instagram account found. Link an Instagram professional account to the Facebook Page, or set META_INSTAGRAM_USER_ID.');

  // rupload processes the video before answering and gives up after about 30 seconds with
  // "Request processing failed" (roughly 1 in 3 uploads). That container never finishes, so retry with a new one.
  let container;
  for (let attempt = 1; ; attempt++) {
    container = await graph(`${account.id}/media`, {
      method: 'POST',
      params: { media_type: 'STORIES', upload_type: 'resumable' },
    });
    const upload = await fetch(container.uri || `https://rupload.facebook.com/ig-api-upload/${API_VERSION}/${container.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${accessToken()}`, offset: '0', file_size: String(video.length) },
      body: video,
    });
    const uploaded = await upload.json().catch(() => ({}));
    if (upload.ok && uploaded.success !== false) break;
    const message = uploaded.debug_info?.message || uploaded.error?.message || upload.status;
    if (uploaded.debug_info?.type !== 'ProcessingFailedError' || attempt === 4) {
      throw new Error(`Instagram upload failed${attempt > 1 ? ` after ${attempt} tries` : ''}: ${message}`);
    }
    console.warn(`[instagram] upload attempt ${attempt} failed (${message}), retrying with a new container`);
  }

  // Processing usually takes 10 to 60 seconds
  const deadline = Date.now() + 5 * 60 * 1000;
  for (;;) {
    const { status_code: status, status: detail } = await graph(container.id, { params: { fields: 'status_code,status' } });
    if (status === 'FINISHED') break;
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`Instagram could not process the video: ${detail || status}`);
    if (Date.now() > deadline) throw new Error('Instagram is still processing the video. Try again in a few minutes.');
    await new Promise((r) => setTimeout(r, 4000));
  }

  const published = await graph(`${account.id}/media_publish`, { method: 'POST', params: { creation_id: container.id } });
  const media = await graph(published.id, { params: { fields: 'permalink' } }).catch(() => ({}));
  return { mediaId: published.id, permalink: media.permalink ?? null, username: account.username };
}
