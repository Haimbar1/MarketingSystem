// 📸 Facebook → Instagram (Haim, 2026-12-17 — "I schedule the whole month on Facebook; Instagram can't be
// scheduled there, so I have to remember to do it by hand every day. Give me a 'publish on Instagram' button on a
// Facebook post, and better - do it yourselves: every day check what was posted / scheduled on Facebook and
// schedule it on Instagram from here").
//
// An Instagram copy is its own mk_posts row (platforms ['ig'], external_key `igm:<facebook post id>` - unique, so
// never twice), made from the imported Facebook row: the same pictures (re-made as Instagram-valid JPEGs, 4:5…1.91:1
// on a blurred copy of themselves), the Facebook text with links turned into "הקישור בביו", and the Facebook time.
// Status 'scheduled' - our publish cron sends it (the person asked for it by the button, or switched the automatic
// copy on). A Facebook video is copied as a Reel: the video itself is downloaded from Facebook right before publishing.
//
// The sync (cron, or "🔄 בדוק עכשיו"): imports the Page's scheduled posts and its latest published ones (importOne,
// the importer's own code), then makes a copy for every Facebook post scheduled ahead, and every one published in
// the last 36 hours since the automatic copy was switched on (so switching it on doesn't flood Instagram with the
// past). A Facebook post whose time was changed moves its copy; one deleted from Facebook takes its copy back to a
// draft (never published) with a note.
import crypto from 'node:crypto';
import express from 'express';
import sharp from 'sharp';
import { gget, metaErr } from './campaignOptimizer.js';
import { db } from './db.js';
import { FB_FIELDS, importOne } from './importOld.js';
import { pageCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { ensureOrganicTables, fullPost, outPost } from './organicPosts.js';
import { currentTenant, currentUser, runWithTenant } from './tenant.js';

const MAX_VIDEO = 80 * 1024 * 1024;
const RECENT_MS = 36 * 3600 * 1000;
const SYNC_EVERY_MS = 3 * 3600 * 1000;

let ready = false;
async function tables() {
  const p = await ensureOrganicTables();
  if (ready) return p;
  await p.query(`
    CREATE TABLE IF NOT EXISTS mk_ig_mirror (
      tenant_id TEXT PRIMARY KEY, auto BOOLEAN NOT NULL DEFAULT false, since TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_sync_at TIMESTAMPTZ, last_result JSONB, updated_by TEXT
    );
    ALTER TABLE mk_ig_mirror ADD COLUMN IF NOT EXISTS skip JSONB NOT NULL DEFAULT '[]';
  `);
  ready = true;
  return p;
}

export async function mirrorSettings() {
  const p = await tables();
  const r = (await p.query('SELECT * FROM mk_ig_mirror WHERE tenant_id=$1', [currentTenant()])).rows[0];
  return { auto: !!r?.auto, since: r?.since || null, lastSyncAt: r?.last_sync_at || null, lastResult: r?.last_result || null, skip: (r?.skip || []) as string[] };
}

// A copy the person deleted is never made again by the automatic copy (the button still can).
export async function skipMirror(fbId: string) {
  const p = await tables();
  await p.query(`INSERT INTO mk_ig_mirror (tenant_id, skip) VALUES ($1, $2::jsonb)
    ON CONFLICT (tenant_id) DO UPDATE SET skip = (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(mk_ig_mirror.skip || $2::jsonb) x)`, [currentTenant(), JSON.stringify([fbId])]);
}

// Instagram takes a JPEG between 4:5 and 1.91:1: anything else is placed whole on a blurred, cropped copy of itself.
export async function igReadyJpeg(bytes: Buffer): Promise<Buffer> {
  const img = sharp(bytes, { failOn: 'none' }).rotate();
  const m = await img.metadata();
  let w = m.width || 0, h = m.height || 0;
  if (m.orientation && m.orientation >= 5) [w, h] = [h, w];
  if (!w || !h) throw new Error('התמונה לא נקראה');
  const r = w / h;
  if (r >= 0.8 && r <= 1.91) return img.jpeg({ quality: 90 }).toBuffer();
  const W = r < 0.8 ? Math.round(h * 0.8) : w;
  const H = r < 0.8 ? h : Math.round(w / 1.91);
  const scale = Math.min(1, 1440 / Math.max(W, H));
  const cw = Math.round(W * scale), ch = Math.round(H * scale);
  const bg = await sharp(bytes).rotate().resize(cw, ch, { fit: 'cover' }).blur(30).modulate({ brightness: 0.85 }).toBuffer();
  const fg = await sharp(bytes).rotate().resize(cw, ch, { fit: 'inside' }).toBuffer();
  return sharp(bg).composite([{ input: fg, gravity: 'centre' }]).jpeg({ quality: 90 }).toBuffer();
}

const igText = (fb: string) => String(fb || '').replace(/https?:\/\/\S+/g, 'הקישור בביו').slice(0, 2200);

async function copyAsset(id: string): Promise<string> {
  const p = await tables();
  const t = currentTenant();
  const a = (await p.query('SELECT mime, data FROM mk_assets WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
  if (!a) throw new Error('תמונה של פוסט הפייסבוק חסרה');
  const jpg = await igReadyJpeg(a.data);
  const nid = crypto.randomBytes(12).toString('hex');
  await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [nid, t, 'image/jpeg', 'instagram copy', jpg]);
  return nid;
}

// the Facebook post id: an imported row's key, or the id our own publisher got back
const fbIdOf = (row: any): string => String(row.external_key || '').startsWith('fb:') ? String(row.external_key).slice(3) : String(row.results?.fb?.ok && row.results.fb.id || '');

// Makes the Instagram copy of an imported Facebook row (or returns the one already there).
export async function mirrorRow(fb: any, when: Date, by: string): Promise<{ ok: boolean; post?: any; existed?: boolean; error?: string }> {
  const p = await tables();
  const t = currentTenant();
  const fbId = fbIdOf(fb);
  if (!fbId) return { ok: false, error: 'הפוסט עוד לא נמצא בפייסבוק (אם הוא עוד לא פורסם - סמנו בו גם אינסטגרם)' };
  if ((fb.platforms || []).includes('ig') || fb.results?.ig?.ok) return { ok: false, error: 'הפוסט כבר פורסם גם באינסטגרם' };
  const have = (await p.query('SELECT * FROM mk_posts WHERE tenant_id=$1 AND external_key=$2', [t, `igm:${fbId}`])).rows[0];
  if (have) return { ok: true, post: have, existed: true };
  const media: string[] = Array.isArray(fb.media) ? fb.media : [];
  let kind = fb.kind, ids: string[] = [], src: any = {};
  if (kind === 'video') {
    // the video itself is downloaded from Facebook right before publishing (prepareMirror)
    src = { fbPostId: fbId };
  } else {
    if (!media.length) return { ok: false, error: 'לפוסט הזה אין תמונה - אינסטגרם לא מפרסמת טקסט בלבד' };
    try { for (const id of media.slice(0, 10)) ids.push(await copyAsset(id)); }
    catch (e: any) { return { ok: false, error: `התמונה לא הוכנה לאינסטגרם: ${e?.message || 'שגיאה'}` }; }
    if (kind === 'carousel' && ids.length < 2) kind = 'image';
  }
  const text = igText(fb.fb_text);
  try {
    const r = await p.query(
      `INSERT INTO mk_posts (tenant_id, intent, kind, platforms, fb_text, ig_text, media, status, scheduled_at, results, approved_by, created_by, external_key)
       VALUES ($1,$2,$3,'["ig"]','',$4,$5,'scheduled',$6,$7,$8,$8,$9) RETURNING *`,
      [t, fb.intent || 'העתק לאינסטגרם של פוסט פייסבוק', kind, text || ' ', JSON.stringify(ids), when, JSON.stringify({ src }), by, `igm:${fbId}`]);
    return { ok: true, post: r.rows[0] };
  } catch (e: any) {
    if (/duplicate|unique/i.test(String(e?.message))) return { ok: true, existed: true, post: (await p.query('SELECT * FROM mk_posts WHERE tenant_id=$1 AND external_key=$2', [t, `igm:${fbId}`])).rows[0] };
    throw e;
  }
}

// Called by the publisher right before an Instagram copy goes out: the Facebook post must still be there
// (deleted → back to draft, never published), and a video copy gets its video from Facebook.
// Returns the row to publish, or { stop } with the reason (the row was already updated).
export async function prepareMirror(row: any): Promise<{ row?: any; stop?: string; downloaded?: boolean }> {
  if (!String(row.external_key || '').startsWith('igm:')) return { row };
  const p = await tables();
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) return { row };
  const fbId = String(row.external_key).slice(4);
  const fb = await gget(fbId, creds.accessToken, { fields: 'id,is_published,attachments{media_type,type,target{id}}' });
  const gone = !fb.ok && /does not exist|Unsupported get request|#100/.test(metaErr(fb.data));
  if (gone) {
    const why = 'פוסט הפייסבוק נמחק - ההעתק לאינסטגרם לא פורסם';
    await p.query(`UPDATE mk_posts SET status='draft', approved_by=NULL, error=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [row.id, row.tenant_id, why]);
    return { stop: why };
  }
  if (row.kind !== 'video' || (row.media || []).length) return { row };
  const a = fb.data?.attachments?.data?.[0];
  const vid = a?.target?.id;
  const fail = async (why: string) => {
    await p.query(`UPDATE mk_posts SET status='failed', error=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [row.id, row.tenant_id, why]);
    return { stop: why };
  };
  if (!vid) return fail('לא נמצא הסרטון של פוסט הפייסבוק');
  const v = await gget(vid, creds.accessToken, { fields: 'source,length' });
  if (!v.ok || !v.data?.source) return fail(`פייסבוק לא נתנה להוריד את הסרטון: ${v.ok ? 'אין קישור' : metaErr(v.data)}`);
  try {
    const r = await fetch(v.data.source, { signal: AbortSignal.timeout(30000) });
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!r.ok || bytes.length < 1000) return fail('הורדת הסרטון מפייסבוק נכשלה');
    if (bytes.length > MAX_VIDEO) return fail('הסרטון גדול מ-80MB - יש להעלות אותו לאינסטגרם ידנית');
    const id = crypto.randomBytes(12).toString('hex');
    await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [id, row.tenant_id, 'video/mp4', 'instagram copy', bytes]);
    const u = await p.query(`UPDATE mk_posts SET media=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`, [row.id, row.tenant_id, JSON.stringify([id])]);
    return { row: { ...u.rows[0], status: row.status, attempts: row.attempts }, downloaded: true };
  } catch (e: any) { return fail(`הורדת הסרטון מפייסבוק נכשלה: ${e?.message || 'שגיאה'}`); }
}

type SyncResult = { at: string; imported: number; created: number; moved: number; cancelled: number; skipped: { id: string; why: string }[]; errors: string[] };

// One business: import what's new on the Facebook Page, then copy to Instagram what should be copied.
export async function syncMirror(opts: { force?: boolean; deadline?: number } = {}): Promise<SyncResult> {
  const p = await tables();
  const t = currentTenant();
  const deadline = opts.deadline || Date.now() + 45000;
  const res: SyncResult = { at: new Date().toISOString(), imported: 0, created: 0, moved: 0, cancelled: 0, skipped: [], errors: [] };
  const settings = await mirrorSettings();
  const creds = await pageCredsForCurrentBusiness();
  if (!creds) { res.errors.push('חסרים מזהה הדף והטוקן של פייסבוק בפורטל'); return res; }

  const sch = await gget(`${creds.pageId}/scheduled_posts`, creds.accessToken, { fields: FB_FIELDS, limit: '100' });
  if (!sch.ok) res.errors.push(`פייסבוק (מתוזמנים): ${metaErr(sch.data)}`);
  const pub = await gget(`${creds.pageId}/published_posts`, creds.accessToken, { fields: FB_FIELDS, limit: '25' });
  if (!pub.ok) res.errors.push(`פייסבוק (פורסמו): ${metaErr(pub.data)}`);
  const scheduled: any[] = sch.ok ? sch.data.data || [] : [];
  const published: any[] = (pub.ok ? pub.data.data || [] : []).filter((x: any) => Date.now() - +new Date(x.created_time) < 14 * 24 * 3600 * 1000);

  // 1. into mk_posts (new ones, and a scheduled one that went live since)
  const rows = new Map<string, any>();
  for (const r of (await p.query(`SELECT * FROM mk_posts WHERE tenant_id=$1 AND (external_key LIKE 'fb:%' OR external_key LIKE 'igm:%')`, [t])).rows) rows.set(r.external_key, r);
  const keys = [...published.map(x => `fb:${x.id}`), ...scheduled.map(x => `fbs:${x.id}`)];
  for (const key of keys) {
    if (Date.now() > deadline) { res.errors.push('לא הספקתי הכול - ימשיך בבדיקה הבאה'); break; }
    const ext = key.replace(/^fbs:/, 'fb:');
    const cur = rows.get(ext);
    if (cur && !(cur.status === 'fb_scheduled' && key.startsWith('fb:'))) continue;
    try { const r = await importOne(key, creds, new Map()); if (r.ok && r.status !== 'skipped') res.imported++; else if (!r.ok) res.errors.push(r.error || 'ייבוא נכשל'); }
    catch (e: any) { res.errors.push(e?.message || 'ייבוא נכשל'); }
  }
  rows.clear();
  for (const r of (await p.query(`SELECT * FROM mk_posts WHERE tenant_id=$1 AND (external_key LIKE 'fb:%' OR external_key LIKE 'igm:%')`, [t])).rows) rows.set(r.external_key, r);

  // 2. a copy's time follows its Facebook post; a Facebook post gone from Facebook takes its waiting copy back to draft
  const schedTime = new Map(scheduled.map(x => [String(x.id), x.scheduled_publish_time ? new Date(Number(x.scheduled_publish_time) * 1000) : null]));
  const pubIds = new Set(published.map(x => String(x.id)));
  for (const [key, row] of rows) {
    if (!key.startsWith('igm:') || row.status !== 'scheduled') continue;
    const fbId = key.slice(4);
    const at = schedTime.get(fbId);
    if (at && Math.abs(+at - +new Date(row.scheduled_at)) > 60000) {
      await p.query(`UPDATE mk_posts SET scheduled_at=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='scheduled'`, [row.id, t, at]);
      res.moved++;
    } else if (!at && !pubIds.has(fbId) && sch.ok && pub.ok) {
      const chk = await gget(fbId, creds.accessToken, { fields: 'id' });
      if (!chk.ok && /does not exist|Unsupported get request/.test(metaErr(chk.data))) {
        await p.query(`UPDATE mk_posts SET status='draft', approved_by=NULL, error='פוסט הפייסבוק נמחק או בוטל התזמון שלו - ההעתק לאינסטגרם לא יפורסם', updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='scheduled'`, [row.id, t]);
        res.cancelled++;
      }
    }
  }

  // 3. new copies (only when the automatic copy is on)
  if (settings.auto) {
    const since = Math.max(+new Date(settings.since || 0), Date.now() - RECENT_MS);
    for (const [key, row] of rows) {
      if (!key.startsWith('fb:') || rows.has(`igm:${key.slice(3)}`) || settings.skip.includes(key.slice(3))) continue;
      if ((row.platforms || []).includes('ig')) continue;
      const fbId = key.slice(3);
      let when: Date | null = null;
      if (row.status === 'fb_scheduled' && schedTime.get(fbId) && +schedTime.get(fbId)! > Date.now()) when = schedTime.get(fbId)!;
      else if (row.status === 'published' && pubIds.has(fbId) && +new Date(row.published_at || row.scheduled_at) >= since) when = new Date();
      if (!when) continue;
      if (Date.now() > deadline) { res.errors.push('לא הספקתי הכול - ימשיך בבדיקה הבאה'); break; }
      try {
        const m = await mirrorRow(row, when, 'אוטומטי (העתק מפייסבוק)');
        if (m.ok && !m.existed) res.created++;
        else if (!m.ok) res.skipped.push({ id: String(row.id), why: m.error || '' });
      } catch (e: any) { res.errors.push(e?.message || 'ההעתקה נכשלה'); }
    }
  }
  await p.query(`INSERT INTO mk_ig_mirror (tenant_id, last_sync_at, last_result) VALUES ($1, now(), $2)
    ON CONFLICT (tenant_id) DO UPDATE SET last_sync_at=now(), last_result=$2`, [t, JSON.stringify(res)]);
  return res;
}

// Every business that switched the automatic copy on, at most every 3 hours each (called from the publish cron).
export async function syncAllMirrors(deadline: number): Promise<any[]> {
  if (!db()) return [];
  const p = await tables();
  const due = (await p.query(`SELECT tenant_id FROM mk_ig_mirror WHERE auto AND (last_sync_at IS NULL OR last_sync_at < now() - ($1 || ' milliseconds')::interval) ORDER BY last_sync_at NULLS FIRST`, [String(SYNC_EVERY_MS)])).rows;
  const out: any[] = [];
  for (const d of due) {
    if (Date.now() > deadline - 15000) break;
    await runWithTenant({ tenantId: String(d.tenant_id), email: 'העתק אוטומטי לאינסטגרם', role: 'system' }, async () => {
      try { const r = await syncMirror({ deadline: deadline - 10000 }); out.push({ tenantId: d.tenant_id, created: r.created, imported: r.imported, errors: r.errors.length }); }
      catch (e: any) { out.push({ tenantId: d.tenant_id, error: e?.message }); }
    });
  }
  return out;
}

export function registerMirrorRoutes(app: express.Express) {
  const noDb = { success: false, error: 'צריך מסד נתונים (DATABASE_URL)' };

  app.get('/api/organic/ig-mirror', async (_req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await tables();
      const waiting = (await p.query(`SELECT count(*)::int AS n FROM mk_posts WHERE tenant_id=$1 AND external_key LIKE 'igm:%' AND status='scheduled'`, [currentTenant()])).rows[0].n;
      res.json({ success: true, ...(await mirrorSettings()), waiting });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // switch the automatic copy on / off; switching on runs a sync at once
  app.put('/api/organic/ig-mirror', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await tables();
      const auto = req.body?.auto === true;
      await p.query(`INSERT INTO mk_ig_mirror (tenant_id, auto, since, updated_by) VALUES ($1,$2,now(),$3)
        ON CONFLICT (tenant_id) DO UPDATE SET auto=$2, since=CASE WHEN $2 AND NOT mk_ig_mirror.auto THEN now() ELSE mk_ig_mirror.since END, updated_by=$3`,
        [currentTenant(), auto, currentUser()?.email || null]);
      const result = auto ? await syncMirror({ force: true }) : undefined;
      res.json({ success: true, ...(await mirrorSettings()), result });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.post('/api/organic/ig-mirror/sync', async (_req, res) => {
    if (!db()) return res.json(noDb);
    try { res.json({ success: true, result: await syncMirror({ force: true }) }); }
    catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // "📸 פרסם גם באינסטגרם" on one Facebook post: a published one goes out now (by the cron within minutes),
  // a Facebook-scheduled one at Facebook's time. `at` = another time, if the person picked one.
  app.post('/api/organic/posts/:id/mirror-ig', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await tables();
      const t = currentTenant();
      const fb = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, t])).rows[0];
      if (!fb) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      let when = fb.status === 'fb_scheduled' && fb.scheduled_at && +new Date(fb.scheduled_at) > Date.now() ? new Date(fb.scheduled_at) : new Date();
      if (req.body?.at) { const a = new Date(String(req.body.at)); if (!isNaN(+a)) when = +a < Date.now() ? new Date() : a; }
      const m = await mirrorRow(fb, when, currentUser()?.email || 'ידני');
      if (!m.ok) return res.json({ success: false, error: m.error });
      res.json({ success: true, existed: !!m.existed, post: await fullPost(m.post) });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // The Facebook posts that could go to Instagram: scheduled ahead on Facebook, or published in the last 14 days
  // (imported or published by us), each with its Instagram copy if there is one. The screen runs a sync first.
  app.get('/api/organic/ig-mirror/candidates', async (_req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await tables();
      const t = currentTenant();
      const rows = (await p.query(`SELECT * FROM mk_posts WHERE tenant_id=$1 AND platforms ? 'fb' AND NOT platforms ? 'ig'
        AND ((status='fb_scheduled' AND scheduled_at > now() - interval '1 hour') OR (status='published' AND COALESCE(published_at, scheduled_at) > now() - interval '14 days'))
        ORDER BY scheduled_at DESC NULLS LAST LIMIT 80`, [t])).rows;
      const copies = new Map<string, any>();
      for (const c of (await p.query(`SELECT * FROM mk_posts WHERE tenant_id=$1 AND external_key LIKE 'igm:%'`, [t])).rows) copies.set(String(c.external_key).slice(4), c);
      const items = rows.filter(r => fbIdOf(r)).map(r => {
        const c = copies.get(fbIdOf(r));
        return { post: outPost(r, false), copy: c ? { id: String(c.id), status: c.status, scheduledAt: c.scheduled_at, error: c.error, permalink: c.results?.ig?.permalink || null } : null };
      });
      res.json({ success: true, items });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // which Facebook posts already have an Instagram copy (for the editor)
  app.get('/api/organic/posts/:id/mirror-ig', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await tables();
      const t = currentTenant();
      const fb = (await p.query('SELECT external_key, results FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, t])).rows[0];
      const fbId = fb ? fbIdOf(fb) : '';
      if (!fbId) return res.json({ success: true, copy: null });
      const c = (await p.query('SELECT * FROM mk_posts WHERE tenant_id=$1 AND external_key=$2', [t, `igm:${fbId}`])).rows[0];
      res.json({ success: true, copy: c ? await fullPost(c) : null });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
}
