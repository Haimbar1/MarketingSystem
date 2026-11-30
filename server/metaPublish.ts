// Publishing organic posts to the business's Facebook Page and Instagram account (Haim, 2026-11-30).
// Moved and simplified from WhastAppSystem-: one clear path per platform, no fallback chains.
//  - Facebook: a picture is uploaded as the file itself (so no dependence on Meta fetching our link),
//    a text-only post goes to the feed.
//  - Instagram: Meta must fetch the picture from a link (our signed /api/organic/asset URL), as a JPEG
//    between 4:5 and 1.91:1 (the browser prepares it), then container → wait → media_publish.
// Everything here talks to the REAL Meta - never call it from a local test (mock fetch instead).
import { pageCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { tenantSecret } from './secrets.js';

const GRAPH = process.env.META_GRAPH_URL || 'https://graph.facebook.com/v21.0';

export type PlatformResult = { ok: boolean; id?: string; permalink?: string; error?: string };
export type Picture = { bytes: Buffer; mime: string; url: string }; // url = public signed link for Instagram

const errText = (d: any, fallback: string) => {
  const e = d?.error;
  if (!e) return fallback;
  return [e.error_user_title, e.error_user_msg || e.message, e.code ? `(#${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''].filter(Boolean).join(' · ');
};

async function form(path: string, token: string, body: Record<string, string>): Promise<{ ok: boolean; data: any }> {
  try {
    const r = await fetch(`${GRAPH}/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...body, access_token: token }), signal: AbortSignal.timeout(30000),
    });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch (e: any) { return { ok: false, data: { error: { message: e?.message || 'network' } } }; }
}

async function getJson(path: string, token: string, fields: string): Promise<any> {
  try {
    const r = await fetch(`${GRAPH}/${path}?${new URLSearchParams({ fields, access_token: token })}`, { signal: AbortSignal.timeout(15000) });
    return await r.json().catch(() => ({}));
  } catch { return {}; }
}

export async function publishToFacebook(text: string, pic: Picture | null): Promise<PlatformResult> {
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { ok: false, error: 'חסרים מזהה הדף והטוקן של פייסבוק בפורטל (מזהים וחיבורים)' };
  let id = '';
  if (pic) {
    const fd = new FormData();
    fd.append('source', new Blob([pic.bytes], { type: pic.mime }), `post.${/png/.test(pic.mime) ? 'png' : 'jpg'}`);
    fd.append('caption', text);
    fd.append('published', 'true');
    fd.append('access_token', creds.accessToken);
    try {
      const r = await fetch(`${GRAPH}/${encodeURIComponent(creds.pageId)}/photos`, { method: 'POST', body: fd, signal: AbortSignal.timeout(45000) });
      const d: any = await r.json().catch(() => ({}));
      if (!r.ok || !(d.post_id || d.id)) return { ok: false, error: errText(d, 'פייסבוק דחתה את התמונה') };
      id = String(d.post_id || d.id);
    } catch (e: any) { return { ok: false, error: e?.message || 'שגיאת רשת בהעלאה לפייסבוק' }; }
  } else {
    const r = await form(`${encodeURIComponent(creds.pageId)}/feed`, creds.accessToken, { message: text });
    if (!r.ok || !(r.data.id || r.data.post_id)) return { ok: false, error: errText(r.data, 'פייסבוק דחתה את הפוסט') };
    id = String(r.data.id || r.data.post_id);
  }
  const p = await getJson(id, creds.accessToken, 'permalink_url');
  return { ok: true, id, permalink: p?.permalink_url || undefined };
}

async function igUserId(creds: { pageId: string; accessToken: string }): Promise<string | null> {
  const entered = (await tenantSecret('INSTAGRAM_BUSINESS_ACCOUNT_ID')).trim();
  if (/^\d{5,}$/.test(entered)) return entered;
  const d = await getJson(creds.pageId, creds.accessToken, 'instagram_business_account');
  return d?.instagram_business_account?.id || null;
}

export async function publishToInstagram(caption: string, pic: Picture | null): Promise<PlatformResult> {
  if (!pic) return { ok: false, error: 'לאינסטגרם חייבת להיות תמונה' };
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { ok: false, error: 'חסרים מזהה הדף והטוקן של פייסבוק בפורטל (מזהים וחיבורים)' };
  const ig = await igUserId(creds);
  if (!ig) return { ok: false, error: 'לא נמצא חשבון אינסטגרם עסקי: חברו אותו לדף הפייסבוק, או הזינו את מזהה האינסטגרם בפורטל' };
  const c = await form(`${ig}/media`, creds.accessToken, { image_url: pic.url, caption: caption.slice(0, 2200) });
  if (!c.ok || !c.data.id) return { ok: false, error: errText(c.data, 'אינסטגרם לא קיבלה את התמונה (חייבת להיות JPG)') };
  const creation = String(c.data.id);
  for (let i = 0; i < 8; i++) {
    const s = await getJson(creation, creds.accessToken, 'status_code');
    if (s?.status_code === 'ERROR' || s?.status_code === 'EXPIRED') return { ok: false, error: 'אינסטגרם דחתה את התמונה (JPG, יחס בין 4:5 ל-1.91:1)' };
    if (s?.status_code === 'FINISHED' || !s?.status_code) break;
    await new Promise(r => setTimeout(r, 1500));
  }
  const p = await form(`${ig}/media_publish`, creds.accessToken, { creation_id: creation });
  if (!p.ok || !p.data.id) return { ok: false, error: errText(p.data, 'הפרסום באינסטגרם נכשל') };
  const l = await getJson(String(p.data.id), creds.accessToken, 'permalink');
  return { ok: true, id: String(p.data.id), permalink: l?.permalink || undefined };
}
