// Importing what was published before this module existed (Haim, 2026-11-30): the old system's posts
// (WhastAppSystem-) and anything else on the Page / Instagram. Meta is the source of truth (the old
// system keeps only its last 200 posts, and not what was posted outside it); the old system's history
// is asked too, best effort, for each post's "idea" and to pair a Facebook post with its Instagram one.
// Pictures are copied into our own storage (a Facebook CDN link or ImgBB can expire); a video keeps only
// its still picture - the video itself stays on Facebook. Drafts are not imported. Re-running is safe:
// every post has an external key (`fb:<id>` / `ig:<id>`), a Facebook-scheduled post that went live since
// is updated, nothing is duplicated.
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { gget, metaErr } from './campaignOptimizer.js';
import { db } from './db.js';
import { igUserId } from './metaPublish.js';
import { pageCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { assetPath, ensureOrganicTables, sniffImage } from './organicPosts.js';
import { currentTenant } from './tenant.js';

const WA_URL = () => (process.env.WA_URL || 'https://whatsapp.smartesek.com').replace(/\/$/, '');
const CAP = 500;
const MAX_IMG = 4 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const FB_FIELDS = 'id,message,created_time,permalink_url,full_picture,scheduled_publish_time,attachments{type,media_type,target{id},media{image{src}},subattachments{media{image{src}},target{id}}}';
const IG_FIELDS = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type,thumbnail_url}';

type Old = { idea?: string; instagramPermalink?: string; linkUrl?: string };

// the old system's history, by Facebook post id (also by the part after "_"), or why we couldn't read it
async function oldHistory(): Promise<{ byId: Map<string, Old>; note?: string }> {
  const byId = new Map<string, Old>();
  const secret = process.env.SSO_SHARED_SECRET;
  if (!secret) return { byId, note: 'אין SSO_SHARED_SECRET - לא קראתי את ההיסטוריה של המערכת הישנה' };
  try {
    const token = jwt.sign({ typ: 'wa_session', tenantId: String(currentTenant()), email: 'marketing-import', role: 'system' }, secret, { expiresIn: '5m' });
    const r = await fetch(`${WA_URL()}/api/facebook-posts/history`, { headers: { 'x-wa-session': token }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { byId, note: `המערכת הישנה לא ענתה (${r.status}) - מיובא רק מה שנמצא בפייסבוק ובאינסטגרם, בלי "הרעיון" של כל פוסט` };
    const d: any = await r.json();
    for (const row of d.drafts || []) {
      if (!row.fbPostId) continue;
      const o: Old = { idea: row.idea, instagramPermalink: row.instagramPermalink, linkUrl: row.linkUrl };
      byId.set(String(row.fbPostId), o);
      byId.set(String(row.fbPostId).split('_').pop()!, o);
    }
    return { byId };
  } catch (e: any) { return { byId, note: `לא הצלחתי לקרוא את ההיסטוריה של המערכת הישנה (${e?.message || 'שגיאה'}) - מיובא רק מה שנמצא ב-Meta` }; }
}
const oldFor = (m: Map<string, Old>, id: string) => m.get(id) || m.get(id.split('_').pop()!);
const normLink = (u?: string) => String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase();

async function pages(path: string, token: string, params: Record<string, string>): Promise<{ rows: any[]; error?: string }> {
  const rows: any[] = [];
  let r = await gget(path, token, { limit: '100', ...params });
  for (let i = 0; i < 8; i++) {
    if (!r.ok) return { rows, error: metaErr(r.data) };
    rows.push(...(r.data.data || []));
    if (rows.length >= CAP || !r.data.paging?.next) break;
    r = await gget(r.data.paging.next, token);
  }
  return { rows: rows.slice(0, CAP) };
}

// what kind of post a Facebook post is, and its pictures' links
function fbShape(p: any): { kind: 'image' | 'carousel' | 'video'; pics: string[]; videoId?: string } {
  const a = p.attachments?.data?.[0];
  const subs: any[] = a?.subattachments?.data || [];
  if (a?.media_type === 'video' || /video/.test(String(a?.type || ''))) return { kind: 'video', pics: [p.full_picture || a?.media?.image?.src].filter(Boolean), videoId: a?.target?.id };
  if (subs.length >= 2) return { kind: 'carousel', pics: subs.map(x => x.media?.image?.src).filter(Boolean).slice(0, 10) };
  return { kind: 'image', pics: [p.full_picture || a?.media?.image?.src].filter(Boolean) };
}
function igShape(m: any): { kind: 'image' | 'carousel' | 'video'; pics: string[] } {
  if (m.media_type === 'VIDEO') return { kind: 'video', pics: [m.thumbnail_url].filter(Boolean) };
  if (m.media_type === 'CAROUSEL_ALBUM') return { kind: 'carousel', pics: (m.children?.data || []).map((c: any) => c.media_type === 'VIDEO' ? c.thumbnail_url : c.media_url).filter(Boolean).slice(0, 10) };
  return { kind: 'image', pics: [m.media_url].filter(Boolean) };
}

// Facebook's full_picture / attachment src is a ~720px copy; a photo's own `images` has the original size
// (better for Instagram). Falls back to the small copies when the photos can't be read.
async function fbBigPics(fb: any, token: string, small: string[]): Promise<string[]> {
  const a = fb.attachments?.data?.[0];
  const ids: string[] = ((a?.subattachments?.data?.length ? a.subattachments.data : [a]) as any[]).map(x => x?.target?.id).filter(Boolean).slice(0, 10);
  if (!ids.length || ids.length !== small.length) return small;
  const r = await gget('', token, { ids: ids.join(','), fields: 'images' });
  if (!r.ok) return small;
  const big = ids.map((id, i) => { const im: any[] = r.data?.[id]?.images || []; const top = im.sort((x, y) => (y.width || 0) - (x.width || 0))[0]; return top?.source || small[i]; });
  return big;
}

type Item = { key: string; source: 'fb' | 'ig'; kind: string; date: string; snippet: string; scheduled: boolean; exists: boolean; update: boolean };

export async function scan(includeIg: boolean): Promise<{ items: Item[]; counts: Record<string, number>; warnings: string[] }> {
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) throw new Error('חסרים מזהה הדף והטוקן של פייסבוק בפורטל (מזהים וחיבורים)');
  const warnings: string[] = [];
  const hist = await oldHistory();
  if (hist.note) warnings.push(hist.note);
  const p = await ensureOrganicTables();
  const have = new Map<string, string>(); // external key → status; an Instagram post inside a paired row counts too
  for (const r of (await p.query(`SELECT external_key, status, results FROM mk_posts WHERE tenant_id=$1 AND imported`, [currentTenant()])).rows) {
    if (r.external_key) have.set(r.external_key, r.status);
    if (r.results?.ig?.id) have.set(`ig:${r.results.ig.id}`, r.status);
  }
  const pub = await pages(`${creds.pageId}/published_posts`, creds.accessToken, { fields: FB_FIELDS });
  if (pub.error) warnings.push(`פייסבוק (פורסם): ${pub.error}`);
  const sch = await pages(`${creds.pageId}/scheduled_posts`, creds.accessToken, { fields: FB_FIELDS });
  if (sch.error) warnings.push(`פייסבוק (מתוזמן): ${sch.error}`);
  let igRows: any[] = [];
  if (includeIg) {
    const ig = await igUserId(creds).catch(() => null);
    if (!ig) warnings.push('לא נמצא חשבון אינסטגרם עסקי - אינסטגרם לא נסרק');
    else { const r = await pages(`${ig}/media`, creds.accessToken, { fields: IG_FIELDS }); igRows = r.rows; if (r.error) warnings.push(`אינסטגרם: ${r.error}`); }
  }
  const igByLink = new Map(igRows.map(m => [normLink(m.permalink), m]));
  const paired = new Set<string>();
  const items: Item[] = [];
  const snippet = (t?: string) => String(t || '').replace(/\s+/g, ' ').slice(0, 80);

  for (const post of pub.rows) {
    const h = oldFor(hist.byId, post.id) || (fbShape(post).videoId ? oldFor(hist.byId, fbShape(post).videoId!) : undefined);
    const ig = h?.instagramPermalink ? igByLink.get(normLink(h.instagramPermalink)) : undefined;
    if (ig) paired.add(ig.id);
    const key = `fb:${post.id}${ig ? `|ig:${ig.id}` : ''}`;
    const st = have.get(`fb:${post.id}`);
    items.push({ key, source: 'fb', kind: fbShape(post).kind, date: post.created_time, snippet: snippet(post.message), scheduled: false, exists: !!st, update: st === 'fb_scheduled' });
  }
  for (const post of sch.rows) {
    const st = have.get(`fb:${post.id}`);
    if (pub.rows.some(x => x.id === post.id)) continue;
    items.push({ key: `fbs:${post.id}`, source: 'fb', kind: fbShape(post).kind, date: post.scheduled_publish_time ? new Date(Number(post.scheduled_publish_time) * 1000).toISOString() : post.created_time, snippet: snippet(post.message), scheduled: true, exists: !!st, update: false });
  }
  for (const m of igRows) {
    if (paired.has(m.id)) continue;
    items.push({ key: `ig:${m.id}`, source: 'ig', kind: igShape(m).kind, date: m.timestamp, snippet: snippet(m.caption), scheduled: false, exists: have.has(`ig:${m.id}`), update: false });
  }
  const todo = items.filter(i => !i.exists || i.update);
  const counts = {
    fbPublished: items.filter(i => i.source === 'fb' && !i.scheduled).length,
    fbScheduled: items.filter(i => i.scheduled).length,
    ig: items.filter(i => i.source === 'ig').length,
    already: items.filter(i => i.exists && !i.update).length,
    todo: todo.length,
  };
  if (items.length >= CAP) warnings.push(`הוצגו עד ${CAP} פוסטים מכל מקור - ייתכן שיש עוד ישנים יותר`);
  return { items: items.sort((a, b) => +new Date(b.date) - +new Date(a.date)), counts, warnings };
}

async function download(url: string): Promise<{ bytes: Buffer; mime: string } | null> {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    const bytes = Buffer.from(await r.arrayBuffer());
    const mime = bytes.length <= MAX_IMG ? sniffImage(bytes) : null;
    return mime ? { bytes, mime } : null;
  } catch { return null; }
}

async function saveAssets(urls: string[], note: string[]): Promise<string[]> {
  const p = await ensureOrganicTables();
  const got = await Promise.all(urls.map(download));
  const ids: string[] = [];
  for (const [i, g] of got.entries()) {
    if (!g) { note.push(`תמונה ${i + 1} לא הועתקה (לא נטענה, גדולה מ-4MB או לא JPG/PNG)`); continue; }
    const id = crypto.randomBytes(12).toString('hex');
    await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [id, currentTenant(), g.mime, 'imported', g.bytes]);
    ids.push(id);
  }
  return ids;
}

export type BatchResult = { key: string; ok: boolean; status?: 'imported' | 'updated' | 'skipped'; error?: string; notes?: string[] };

export async function importOne(key: string, creds: { pageId: string; accessToken: string }, hist: Map<string, Old>): Promise<BatchResult> {
  const p = await ensureOrganicTables();
  const t = currentTenant();
  const notes: string[] = [];
  const m = key.match(/^(fb|fbs|ig):([A-Za-z0-9_]+)(?:\|ig:([A-Za-z0-9_]+))?$/);
  if (!m) return { key, ok: false, error: 'מפתח לא תקין' };
  const [, src, id, pairedIg] = m;
  const extKey = src === 'ig' ? `ig:${id}` : `fb:${id}`;
  const existing = (await p.query('SELECT id, status FROM mk_posts WHERE tenant_id=$1 AND external_key=$2', [t, extKey])).rows[0];
  if (existing && !(existing.status === 'fb_scheduled' && src === 'fb')) return { key, ok: true, status: 'skipped' };

  let fb: any = null, ig: any = null;
  if (src !== 'ig') {
    const r = await gget(id, creds.accessToken, { fields: FB_FIELDS });
    if (!r.ok) return { key, ok: false, error: metaErr(r.data) };
    fb = r.data;
  }
  const igId = src === 'ig' ? id : pairedIg;
  if (igId) {
    const r = await gget(igId, creds.accessToken, { fields: IG_FIELDS });
    if (!r.ok) { if (src === 'ig') return { key, ok: false, error: metaErr(r.data) }; notes.push('פוסט האינסטגרם המשויך לא נקרא'); } else ig = r.data;
  }

  const shape: { kind: 'image' | 'carousel' | 'video'; pics: string[]; videoId?: string } = fb ? fbShape(fb) : igShape(ig);
  const scheduled = src === 'fbs' || (fb && !fb.created_time && fb.scheduled_publish_time);
  const when = scheduled && fb?.scheduled_publish_time ? new Date(Number(fb.scheduled_publish_time) * 1000) : new Date(fb?.created_time || ig?.timestamp);
  const isLive = src === 'fb' || src === 'ig';
  const results: Record<string, any> = {};
  const platforms: string[] = [];
  if (fb) { platforms.push('fb'); results.fb = { ok: isLive, id: fb.id, permalink: fb.permalink_url }; }
  if (ig) { platforms.push('ig'); results.ig = { ok: true, id: ig.id, permalink: ig.permalink }; }
  const pics = fb && shape.kind !== 'video' ? await fbBigPics(fb, creds.accessToken, shape.pics) : shape.pics;
  const media = await saveAssets(pics.length ? pics : (ig ? igShape(ig).pics : []), notes);
  const old = fb ? oldFor(hist, fb.id) || (shape.videoId ? oldFor(hist, shape.videoId) : undefined) : undefined;
  const status = isLive ? 'published' : 'fb_scheduled';
  if (shape.kind === 'video') notes.push('הסרטון עצמו נשאר בפייסבוק - כאן נשמרה רק התמונה שלו');

  if (existing) { // a Facebook-scheduled post that has since gone live
    await p.query(`UPDATE mk_posts SET status=$3, scheduled_at=$4, published_at=$4, results=$5, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [existing.id, t, status, when, JSON.stringify(results)]);
    return { key, ok: true, status: 'updated', notes };
  }
  await p.query(
    `INSERT INTO mk_posts (tenant_id, intent, kind, platforms, fb_text, ig_text, media, status, scheduled_at, results, published_at, external_key, imported, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,'ייבוא')`,
    [t, String(old?.idea || '').slice(0, 1000), shape.kind, JSON.stringify(platforms), String(fb?.message || '').slice(0, 3000), String(ig?.caption || '').slice(0, 2200),
      JSON.stringify(media), status, when, JSON.stringify(results), isLive ? when : null, extKey]);
  return { key, ok: true, status: 'imported', notes };
}

export function registerImportRoutes(app: express.Express) {
  app.post('/api/organic/import/scan', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים (DATABASE_URL)' });
    try { res.json({ success: true, ...(await scan(req.body?.includeIg !== false)) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'הסריקה נכשלה' }); }
  });

  // up to 5 keys from a scan; stops at ~40s and says which it didn't reach (the screen sends them again)
  app.post('/api/organic/import/batch', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים (DATABASE_URL)' });
    try {
      const creds = await pageCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסרים מזהה הדף והטוקן של פייסבוק בפורטל' });
      const keys: string[] = (Array.isArray(req.body?.keys) ? req.body.keys : []).map(String).slice(0, 5);
      const hist = (await oldHistory()).byId;
      const results: BatchResult[] = [], rest: string[] = [];
      const t0 = Date.now();
      for (const key of keys) {
        if (Date.now() - t0 > 40000) { rest.push(key); continue; }
        try { results.push(await importOne(key, creds, hist)); } catch (e: any) { results.push({ key, ok: false, error: e?.message || 'שגיאה' }); }
      }
      res.json({ success: true, results, rest });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'הייבוא נכשל' }); }
  });
}
