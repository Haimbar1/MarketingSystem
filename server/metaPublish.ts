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

export type PlatformResult = { ok: boolean; id?: string; permalink?: string; error?: string; pending?: boolean; container?: string };
export type Picture = { bytes: Buffer; mime: string; url: string }; // url = public signed link for Instagram
export type Video = { bytes: Buffer; mime: string; url?: string }; // url = public signed link, for Instagram to fetch
// What a post carries: one picture, 2-10 pictures (carousel) or one video.
export type Media = { kind: 'image' | 'carousel' | 'video'; images: Picture[]; video?: Video | null };

const errText = (d: any, fallback: string) => {
  const e = d?.error;
  if (!e) return fallback;
  return [e.error_user_title, e.error_user_msg || e.message, e.code ? `(#${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''].filter(Boolean).join(' · ');
};

// The upload host (rupload) answers in its own shape: { debug_info: { type, message } }, where message is
// often JSON text with the real error inside. Without this the screen showed only "the upload failed".
const uploadErrText = (d: any, status: number, fallback: string) => {
  if (d?.error) return errText(d, fallback);
  let why = String(d?.debug_info?.message || '');
  try { const inner = JSON.parse(why); why = String(inner?.error?.message || inner?.message || why); } catch { /* plain text */ }
  return `${fallback}: ${[why, d?.debug_info?.type, `HTTP ${status}`].filter(Boolean).join(' · ')}`;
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

// What is missing (Haim, 2026-12-27 - a video refused with "(#100) No permission to publish the video" and "no
// Instagram account found": "what am I missing? I already published a post"). Read-only: the token's own
// permissions, whether they cover this Page, and the Instagram account Meta shows on the Page.
const NEEDS = {
  fb: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  ig: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement'],
};
export async function publishWhy(creds: { pageId: string; accessToken: string }, platform: 'fb' | 'ig', video = false): Promise<string> {
  try {
    const [dbg, page] = await Promise.all([
      fetch(`${GRAPH}/debug_token?${new URLSearchParams({ input_token: creds.accessToken, access_token: creds.accessToken })}`, { signal: AbortSignal.timeout(10000) }).then(r => r.json()).catch(() => ({})) as Promise<any>,
      getJson(creds.pageId, creds.accessToken, 'name,instagram_business_account,connected_instagram_account'),
    ]);
    const t = dbg?.data;
    const out: string[] = [];
    if (page?.error) out.push(`קריאת הדף: ${errText(page, '')}`);
    if (t?.is_valid === false) out.push('הטוקן שבפורטל כבר לא בתוקף - צריך להפיק חדש');
    else if (Array.isArray(t?.scopes)) {
      const missing = NEEDS[platform].filter(s => !t.scopes.includes(s));
      if (missing.length) out.push(`בטוקן שבפורטל חסרות ההרשאות: ${missing.join(', ')}`);
      // a permission given only for chosen Pages; an Instagram permission lists Instagram ids, not the Page's
      const notHere = (t.granular_scopes || []).filter((g: any) => /^pages_/.test(g?.scope) && NEEDS[platform].includes(g.scope) && g.target_ids?.length && !g.target_ids.map(String).includes(creds.pageId)).map((g: any) => g.scope);
      if (notHere.length) out.push(`ההרשאות ${notHere.join(', ')} ניתנו לדפים אחרים, לא לדף הזה`);
      if (t.type && t.type !== 'PAGE') out.push('זה לא טוקן של הדף עצמו (למשתמש של הטוקן כנראה אין גישה מלאה לדף)');
      if (video && !out.length && !t.scopes.includes('publish_video')) out.push('שאר ההרשאות קיימות, חסרה publish_video - כדאי להוסיף אותה');
      if (!out.length && platform === 'fb') out.push('ההרשאות של הטוקן נראות תקינות - בדקו שלמשתמש של הטוקן יש על הדף "תוכן" (Content) או שליטה מלאה');
    } else out.push('לא הצלחנו לקרוא את הרשאות הטוקן');
    if (platform === 'ig' && page && !page.error && !page.instagram_business_account?.id) {
      out.push(page.connected_instagram_account?.id
        ? 'מחובר לדף חשבון אינסטגרם, אבל מטא לא מציגה אותו כחשבון עסקי'
        : `מטא לא מציגה חשבון אינסטגרם מחובר לדף "${page.name || creds.pageId}"`);
    }
    return ` 🔍 בדיקה: ${out.join('. ')}.`;
  } catch { return ''; }
}
const isPermission = (d: any) => [10, 190, 200].includes(Number(d?.error?.code)) || /permission/i.test(String(d?.error?.message || ''));

const noPage = 'חסרים מזהה הדף והטוקן של פייסבוק בפורטל (מזהים וחיבורים)';

async function uploadPhoto(creds: { pageId: string; accessToken: string }, pic: Picture, published: boolean, caption?: string): Promise<{ ok: boolean; id?: string; postId?: string; error?: string }> {
  const fd = new FormData();
  fd.append('source', new Blob([pic.bytes], { type: pic.mime }), `post.${/png/.test(pic.mime) ? 'png' : 'jpg'}`);
  if (caption) fd.append('caption', caption);
  fd.append('published', published ? 'true' : 'false');
  fd.append('access_token', creds.accessToken);
  try {
    const r = await fetch(`${GRAPH}/${encodeURIComponent(creds.pageId)}/photos`, { method: 'POST', body: fd, signal: AbortSignal.timeout(45000) });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok || !(d.post_id || d.id)) return { ok: false, error: errText(d, 'פייסבוק דחתה את התמונה') };
    return { ok: true, id: String(d.id), postId: String(d.post_id || d.id) };
  } catch (e: any) { return { ok: false, error: e?.message || 'שגיאת רשת בהעלאה לפייסבוק' }; }
}

export async function publishToFacebook(text: string, media: Media): Promise<PlatformResult> {
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { ok: false, error: noPage };
  let id = '';
  if (media.kind === 'video') {
    if (!media.video) return { ok: false, error: 'אין סרטון בפוסט' };
    const fd = new FormData();
    fd.append('source', new Blob([media.video.bytes], { type: media.video.mime }), 'post.mp4');
    fd.append('description', text);
    fd.append('published', 'true');
    fd.append('access_token', creds.accessToken);
    try {
      const r = await fetch(`${GRAPH}/${encodeURIComponent(creds.pageId)}/videos`, { method: 'POST', body: fd, signal: AbortSignal.timeout(55000) });
      const d: any = await r.json().catch(() => ({}));
      if (!r.ok || !d.id) return { ok: false, error: errText(d, 'פייסבוק דחתה את הסרטון') + (isPermission(d) ? await publishWhy(creds, 'fb', true) : '') };
      id = String(d.id);
    } catch (e: any) { return { ok: false, error: e?.message || 'שגיאת רשת בהעלאת הסרטון' }; }
  } else if (media.kind === 'carousel') {
    // a multi-photo post: every photo is uploaded unpublished, then one feed post attaches them in order
    const ups = await Promise.all(media.images.map(p => uploadPhoto(creds, p, false)));
    const bad = ups.findIndex(u => !u.ok);
    if (bad >= 0) return { ok: false, error: `תמונה ${bad + 1}: ${ups[bad].error}` };
    const body: Record<string, string> = { message: text };
    ups.forEach((u, i) => { body[`attached_media[${i}]`] = JSON.stringify({ media_fbid: u.id }); });
    const r = await form(`${encodeURIComponent(creds.pageId)}/feed`, creds.accessToken, body);
    if (!r.ok || !(r.data.id || r.data.post_id)) return { ok: false, error: errText(r.data, 'פייסבוק דחתה את הקרוסלה') };
    id = String(r.data.id || r.data.post_id);
  } else if (media.images[0]) {
    const u = await uploadPhoto(creds, media.images[0], true, text);
    if (!u.ok) return { ok: false, error: u.error };
    id = u.postId!;
  } else {
    const r = await form(`${encodeURIComponent(creds.pageId)}/feed`, creds.accessToken, { message: text });
    if (!r.ok || !(r.data.id || r.data.post_id)) return { ok: false, error: errText(r.data, 'פייסבוק דחתה את הפוסט') };
    id = String(r.data.id || r.data.post_id);
  }
  const p = await getJson(id, creds.accessToken, 'permalink_url');
  const link = p?.permalink_url ? (String(p.permalink_url).startsWith('/') ? `https://www.facebook.com${p.permalink_url}` : p.permalink_url) : undefined;
  return { ok: true, id, permalink: link };
}

export async function igUserId(creds: { pageId: string; accessToken: string }): Promise<string | null> {
  const entered = (await tenantSecret('INSTAGRAM_BUSINESS_ACCOUNT_ID')).trim();
  if (/^\d{5,}$/.test(entered)) return entered;
  const d = await getJson(creds.pageId, creds.accessToken, 'instagram_business_account');
  return d?.instagram_business_account?.id || null;
}

// Why Instagram refused a container ("Error: ... 2207xxx") - empty when it doesn't say.
async function containerWhy(id: string, token: string): Promise<string> {
  const s = await getJson(id, token, 'status');
  return typeof s?.status === 'string' && s.status ? ` · ${s.status}` : '';
}

// Waits for a container to be ready: 'ready' | 'error' | 'waiting' (still processing when the time is up).
async function waitContainer(id: string, token: string, seconds: number): Promise<'ready' | 'error' | 'waiting'> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const s = await getJson(id, token, 'status_code');
    if (s?.status_code === 'ERROR' || s?.status_code === 'EXPIRED') return 'error';
    if (s?.status_code === 'FINISHED' || !s?.status_code) return 'ready';
    if (Date.now() + 2000 > end) return 'waiting';
    await new Promise(r => setTimeout(r, 2000));
  }
}

async function igFinish(ig: string, token: string, creation: string): Promise<PlatformResult> {
  const p = await form(`${ig}/media_publish`, token, { creation_id: creation });
  if (!p.ok || !p.data.id) return { ok: false, error: errText(p.data, 'הפרסום באינסטגרם נכשל') };
  const l = await getJson(String(p.data.id), token, 'permalink');
  return { ok: true, id: String(p.data.id), permalink: l?.permalink || undefined };
}

// `resume` = a container a previous run made for a video Instagram was still processing.
export async function publishToInstagram(caption: string, media: Media, resume?: string): Promise<PlatformResult> {
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { ok: false, error: noPage };
  const ig = await igUserId(creds);
  if (!ig) return { ok: false, error: 'לא נמצא חשבון אינסטגרם עסקי: חברו אותו לדף הפייסבוק, או הזינו את מזהה האינסטגרם בפורטל.' + await publishWhy(creds, 'ig') };
  const token = creds.accessToken;
  caption = caption.slice(0, 2200);

  if (media.kind === 'video') {
    let creation = resume || '';
    if (!creation) {
      if (!media.video) return { ok: false, error: 'אין סרטון בפוסט' };
      const c = await form(`${ig}/media`, token, { media_type: 'REELS', upload_type: 'resumable', caption, share_to_feed: 'true' });
      if (!c.ok || !c.data.id) return { ok: false, error: errText(c.data, 'אינסטגרם לא פתחה העלאה (חסרה הרשאת instagram_content_publish?)') + (isPermission(c.data) ? await publishWhy(creds, 'ig') : '') };
      creation = String(c.data.id);
      let bad = '';
      try {
        const up = await fetch(`https://rupload.facebook.com/ig-api-upload/${GRAPH.split('/').pop()}/${creation}`, {
          method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(media.video.bytes.length), 'Content-Type': 'application/octet-stream' },
          body: new Blob([media.video.bytes]), signal: AbortSignal.timeout(20000),
        });
        const ud: any = await up.json().catch(() => ({}));
        if (!up.ok || ud.success === false) bad = uploadErrText(ud, up.status, 'העלאת הסרטון לאינסטגרם נכשלה');
      } catch (e: any) { bad = `שגיאת רשת בהעלאת הסרטון לאינסטגרם: ${e?.message || ''}`; }
      // Meta's upload host refuses good files ("Request processing failed", many developers, December 2026):
      // a new container, and Instagram fetches the video itself from our signed link.
      if (bad) {
        if (!media.video.url) return { ok: false, error: bad };
        const c2 = await form(`${ig}/media`, token, { media_type: 'REELS', video_url: media.video.url, caption, share_to_feed: 'true' });
        if (!c2.ok || !c2.data.id) return { ok: false, error: `${bad} | גם דרך קישור: ${errText(c2.data, 'אינסטגרם לא קיבלה את הסרטון')}` };
        creation = String(c2.data.id);
      }
    }
    const st = await waitContainer(creation, token, 15);
    if (st === 'error') return { ok: false, error: `אינסטגרם דחתה את הסרטון (MP4, עד 90 שניות, יחס 9:16 מומלץ)${await containerWhy(creation, token)}` };
    if (st === 'waiting') return { ok: false, pending: true, container: creation, error: 'אינסטגרם עדיין מעבדת את הסרטון - ימשיך בבדיקה הבאה' };
    return igFinish(ig, token, creation);
  }

  if (!media.images.length) return { ok: false, error: 'לאינסטגרם חייבת להיות תמונה' };
  let creation: string;
  if (media.kind === 'carousel') {
    if (media.images.length < 2) return { ok: false, error: 'בקרוסלה צריך לפחות 2 תמונות' };
    const kids: string[] = [];
    for (const [i, pic] of media.images.entries()) {
      const k = await form(`${ig}/media`, token, { image_url: pic.url, is_carousel_item: 'true' });
      if (!k.ok || !k.data.id) return { ok: false, error: `תמונה ${i + 1}: ${errText(k.data, 'אינסטגרם לא קיבלה את התמונה (חייבת להיות JPG)')}` };
      kids.push(String(k.data.id));
    }
    const c = await form(`${ig}/media`, token, { media_type: 'CAROUSEL', children: kids.join(','), caption });
    if (!c.ok || !c.data.id) return { ok: false, error: errText(c.data, 'אינסטגרם לא יצרה את הקרוסלה') };
    creation = String(c.data.id);
  } else {
    const c = await form(`${ig}/media`, token, { image_url: media.images[0].url, caption });
    if (!c.ok || !c.data.id) return { ok: false, error: errText(c.data, 'אינסטגרם לא קיבלה את התמונה (חייבת להיות JPG)') };
    creation = String(c.data.id);
  }
  if ((await waitContainer(creation, token, 15)) !== 'ready') return { ok: false, error: 'אינסטגרם דחתה את התמונה (JPG, יחס בין 4:5 ל-1.91:1)' };
  return igFinish(ig, token, creation);
}

// An Instagram story (9:16 picture). Stories have no caption and no permalink from the API.
export async function publishInstagramStory(pic: Picture): Promise<PlatformResult> {
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { ok: false, error: noPage };
  const ig = await igUserId(creds);
  if (!ig) return { ok: false, error: 'לא נמצא חשבון אינסטגרם עסקי' };
  const c = await form(`${ig}/media`, creds.accessToken, { image_url: pic.url, media_type: 'STORIES' });
  if (!c.ok || !c.data.id) return { ok: false, error: errText(c.data, 'אינסטגרם לא קיבלה את הסטורי') };
  if ((await waitContainer(String(c.data.id), creds.accessToken, 15)) !== 'ready') return { ok: false, error: 'אינסטגרם דחתה את הסטורי (JPG, 9:16)' };
  return igFinish(ig, creds.accessToken, String(c.data.id));
}
