// Organic posts (Haim, 2026-11-30): a plan / series with an intent → posts (FB + IG text, a picture,
// a time) → a person approves → OUR cron publishes at the scheduled time, to both platforms
// (Instagram can't schedule by itself, and one mechanism for both is simpler than Facebook's own
// 75-day scheduling). Nothing is published without a person's approval.
// Tables: mk_plans, mk_posts, mk_assets (pictures, bytea). Publishing: server/metaPublish.ts.
import express from 'express';
import crypto from 'node:crypto';
import { aiJson } from './ai.js';
import { brandForAi } from './brand.js';
import { db, ensureTables } from './db.js';
import { publishToFacebook, publishToInstagram, type PlatformResult, type Picture } from './metaPublish.js';
import { currentTenant, currentUser, runWithTenant } from './tenant.js';

const PUBLIC_URL = () => (process.env.MK_PUBLIC_URL || 'https://marketing.smartesek.com').replace(/\/$/, '');
const TZ = 'Asia/Jerusalem';
const MIN_AHEAD_MS = 2 * 60 * 1000;
type Platform = 'fb' | 'ig';

let ready = false;
async function ensureOrganicTables() {
  const p = await ensureTables();
  if (ready) return p;
  await p.query(`
    CREATE TABLE IF NOT EXISTS mk_assets (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mime TEXT NOT NULL, name TEXT, data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS mk_plans (
      id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, intent TEXT NOT NULL DEFAULT '',
      platforms JSONB NOT NULL DEFAULT '["fb","ig"]', schedule JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT
    );
    CREATE INDEX IF NOT EXISTS mk_plans_t ON mk_plans (tenant_id);
    CREATE TABLE IF NOT EXISTS mk_posts (
      id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, plan_id BIGINT,
      intent TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'image',
      platforms JSONB NOT NULL DEFAULT '["fb","ig"]', fb_text TEXT NOT NULL DEFAULT '', ig_text TEXT NOT NULL DEFAULT '',
      media JSONB NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
      scheduled_at TIMESTAMPTZ, results JSONB NOT NULL DEFAULT '{}', attempts INT NOT NULL DEFAULT 0, error TEXT,
      approved_by TEXT, created_by TEXT, published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS mk_posts_t ON mk_posts (tenant_id, scheduled_at);
    CREATE INDEX IF NOT EXISTS mk_posts_due ON mk_posts (status, scheduled_at);
  `);
  ready = true;
  return p;
}

// ---------- pictures (public by a signature, so Meta can fetch them for Instagram) ----------
const signKey = () => process.env.SSO_SHARED_SECRET || process.env.MK_SESSION_SECRET || '';
const assetSig = (id: string) => crypto.createHmac('sha256', signKey()).update(`asset:${id}`).digest('hex').slice(0, 32);
const assetPath = (id: string) => `/api/organic/asset/${id}?sig=${assetSig(id)}`;
const assetUrl = (id: string) => `${PUBLIC_URL()}${assetPath(id)}`;

function sniffImage(b: Buffer): string | null {
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}

// ---------- time (Israel) ----------
// "2026-12-03" + "10:30" in Israel → the real instant.
export function israelInstant(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(guess));
  const g = (t: string) => Number(parts.find(p => p.type === t)?.value);
  const asLocal = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  return new Date(guess - (asLocal - guess));
}

type Schedule = { startDate?: string; endDate?: string; weekdays?: number[]; times?: string[]; count?: number };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanSchedule(s: any): Schedule {
  return {
    startDate: DATE_RE.test(String(s?.startDate || '')) ? s.startDate : undefined,
    endDate: DATE_RE.test(String(s?.endDate || '')) ? s.endDate : undefined,
    weekdays: (Array.isArray(s?.weekdays) ? s.weekdays : []).map(Number).filter((n: number) => n >= 0 && n <= 6),
    times: (Array.isArray(s?.times) ? s.times : []).map(String).filter((t: string) => TIME_RE.test(t)).slice(0, 4),
    count: Math.max(1, Math.min(60, Number(s?.count) || 8)),
  };
}

// The publishing slots of a plan: every chosen weekday (0 = Sunday) in the period, at each chosen time.
export function planSlots(s: Schedule, now = new Date()): Date[] {
  if (!s.startDate || !s.endDate || !s.weekdays?.length || !s.times?.length) return [];
  const out: Date[] = [];
  const start = Date.UTC(...(s.startDate.split('-').map(Number) as [number, number, number]).map((n, i) => (i === 1 ? n - 1 : n)) as [number, number, number]);
  const end = Date.UTC(...(s.endDate.split('-').map(Number) as [number, number, number]).map((n, i) => (i === 1 ? n - 1 : n)) as [number, number, number]);
  for (let t = start, n = 0; t <= end && n < 400; t += 86400000, n++) {
    const day = new Date(t);
    if (!s.weekdays.includes(day.getUTCDay())) continue;
    const ds = day.toISOString().slice(0, 10);
    for (const time of [...s.times].sort()) {
      const at = israelInstant(ds, time);
      if (at.getTime() > now.getTime() + MIN_AHEAD_MS) out.push(at);
    }
  }
  return out;
}

// ---------- rows ----------
const parsePlatforms = (v: any): Platform[] => {
  const a = (Array.isArray(v) ? v : []).filter((x: any) => x === 'fb' || x === 'ig') as Platform[];
  return Array.from(new Set(a));
};
const text = (v: any, n: number) => String(v ?? '').slice(0, n);

function outPost(r: any, full = true) {
  const media: string[] = Array.isArray(r.media) ? r.media : [];
  const base = {
    id: String(r.id), planId: r.plan_id ? String(r.plan_id) : null, intent: r.intent, kind: r.kind,
    platforms: r.platforms, status: r.status, scheduledAt: r.scheduled_at ? new Date(r.scheduled_at).toISOString() : null,
    hasMedia: media.length > 0, thumb: media[0] ? assetPath(media[0]) : null, error: r.error || null,
    fbText: full ? r.fb_text : String(r.fb_text || '').slice(0, 90), igText: full ? r.ig_text : undefined,
  };
  return full ? { ...base, media: media.map(id => ({ id, url: assetPath(id) })), results: r.results || {}, approvedBy: r.approved_by, publishedAt: r.published_at } : base;
}
const outPlan = (r: any, counts?: Record<string, number>) => ({
  id: String(r.id), name: r.name, intent: r.intent, platforms: r.platforms, schedule: r.schedule, counts: counts || {},
});

// What stops a post from being approved / published.
function problems(p: any, forNow = false): string[] {
  const out: string[] = [];
  const pf = parsePlatforms(p.platforms);
  const media: string[] = Array.isArray(p.media) ? p.media : [];
  if (!pf.length) out.push('בחרו לפחות פלטפורמה אחת');
  if (pf.includes('fb') && !String(p.fb_text || '').trim()) out.push('חסר טקסט לפייסבוק');
  if (pf.includes('ig') && !String(p.ig_text || '').trim()) out.push('חסר טקסט לאינסטגרם');
  if (pf.includes('ig') && !media.length) out.push('לאינסטגרם חייבת להיות תמונה');
  if (!forNow) {
    if (!p.scheduled_at) out.push('חסר מועד פרסום');
    else if (new Date(p.scheduled_at).getTime() < Date.now() + MIN_AHEAD_MS) out.push('מועד הפרסום כבר עבר - בחרו מועד עתידי');
  }
  return out;
}

async function loadPicture(id: string | undefined): Promise<Picture | null> {
  if (!id) return null;
  const p = await ensureOrganicTables();
  const r = await p.query('SELECT mime, data FROM mk_assets WHERE id=$1 AND tenant_id=$2', [id, currentTenant()]);
  if (!r.rows[0]) return null;
  return { bytes: r.rows[0].data, mime: r.rows[0].mime, url: assetUrl(id) };
}

// Publishes the platforms that haven't succeeded yet; the row must already be claimed ('publishing').
async function publishRow(row: any): Promise<any> {
  const p = await ensureOrganicTables();
  const results: Record<string, PlatformResult> = { ...(row.results || {}) };
  const pf = parsePlatforms(row.platforms);
  const media: string[] = Array.isArray(row.media) ? row.media : [];
  let pic: Picture | null = null;
  try {
    pic = await loadPicture(media[0]);
    if (media[0] && !pic) throw new Error('התמונה של הפוסט נמחקה');
    if (pf.includes('fb') && !results.fb?.ok) results.fb = await publishToFacebook(row.fb_text, pic);
    if (pf.includes('ig') && !results.ig?.ok) results.ig = await publishToInstagram(row.ig_text, pic);
  } catch (e: any) {
    for (const k of pf) if (!results[k]?.ok) results[k] = { ok: false, error: e?.message || 'שגיאה' };
  }
  const allOk = pf.every(k => results[k]?.ok);
  const errs = pf.filter(k => !results[k]?.ok).map(k => `${k === 'fb' ? 'פייסבוק' : 'אינסטגרם'}: ${results[k]?.error || 'נכשל'}`).join(' | ');
  const r = await p.query(
    `UPDATE mk_posts SET status=$3, results=$4, error=$5, published_at=CASE WHEN $3='published' THEN now() ELSE published_at END, updated_at=now()
     WHERE id=$1 AND tenant_id=$2 RETURNING *`,
    [row.id, row.tenant_id, allOk ? 'published' : 'failed', JSON.stringify(results), allOk ? null : errs]);
  return r.rows[0];
}

async function claim(id: string, tenant: string, from: string[]): Promise<any | null> {
  const p = await ensureOrganicTables();
  const r = await p.query(`UPDATE mk_posts SET status='publishing', attempts=attempts+1, updated_at=now()
    WHERE id=$1 AND tenant_id=$2 AND status = ANY($3) RETURNING *`, [id, tenant, from]);
  return r.rows[0] || null;
}

// The cron: everything approved whose time has come, for every business. Sequential, within ~50s.
export async function publishDue(): Promise<any[]> {
  if (!db()) return [];
  const p = await ensureOrganicTables();
  await p.query(`UPDATE mk_posts SET status='failed', error='הפרסום נתקע באמצע - בדקו בפייסבוק / באינסטגרם אם הפוסט עלה לפני ניסיון חוזר', updated_at=now()
    WHERE status='publishing' AND updated_at < now() - interval '10 minutes'`);
  const due = (await p.query(`SELECT id, tenant_id FROM mk_posts WHERE status='scheduled' AND scheduled_at <= now() ORDER BY scheduled_at LIMIT 20`)).rows;
  const out: any[] = [];
  const t0 = Date.now();
  for (const d of due) {
    if (Date.now() - t0 > 45000) break;
    await runWithTenant({ tenantId: String(d.tenant_id), email: 'תזמון אוטומטי', role: 'system' }, async () => {
      try {
        const row = await claim(String(d.id), String(d.tenant_id), ['scheduled']);
        if (!row) return;
        const done = await publishRow(row);
        out.push({ id: String(d.id), tenantId: String(d.tenant_id), status: done?.status });
      } catch (e: any) { out.push({ id: String(d.id), error: e?.message }); }
    });
  }
  return out;
}

// ---------- AI text ----------
const WRITE_SYSTEM = `אתה כותב פוסטים לרשתות חברתיות (פייסבוק ואינסטגרם) לעסק קטן בישראל, בעברית טבעית ובטון של העסק.
מקבלים כוונה של הפוסט (מה רוצים להשיג / לומר) ותחזיר JSON בלבד: {"fbText": "...", "igText": "..."}.
כללים:
- פייסבוק: 2-5 משפטים, פתיח שתופס, קריאה ברורה לפעולה. קישור אפשר.
- אינסטגרם: קצר ויזואלי יותר, אימוג'י במידה, 3-6 האשטגים בסוף. קישורים לא לחיצים באינסטגרם - במקום קישור כתוב "הקישור בביו". טלפון וכתובת מותרים.
- אם יש brand: כתוב בטון שלו, והשתמש בטקסטים הקבועים שלו (טלפון, כתובת, קישור, האשטגים) רק כשהם מתאימים לכוונה. אל תמציא פרטים, מחירים או מבצעים שלא נאמרו.
- אם נשלחה רשימת platforms - כתוב רק לפלטפורמות האלה והשאר מחרוזת ריקה לאחרת.`;

function cleanIg(t: string): string {
  return t.replace(/https?:\/\/\S+/g, 'הקישור בביו');
}

async function writeTexts(input: { intent: string; platforms: Platform[]; instruction?: string; current?: { fbText?: string; igText?: string } }) {
  const brand = await brandForAi();
  const ai = await aiJson(WRITE_SYSTEM, JSON.stringify({ ...input, ...(brand ? { brand } : {}) }), 'פוסט אורגני', input.intent.slice(0, 80));
  if (!ai.text) return { error: ai.error || 'ה-AI לא ענה' };
  try {
    const j = JSON.parse(ai.text.replace(/^```json\s*|```$/g, ''));
    return { fbText: input.platforms.includes('fb') ? text(j.fbText, 3000).trim() : '', igText: input.platforms.includes('ig') ? cleanIg(text(j.igText, 2200).trim()) : '' };
  } catch { return { error: 'ה-AI החזיר תשובה לא קריאה - נסו שוב' }; }
}

const PLAN_SYSTEM = `אתה מתכנן תוכן לרשתות חברתיות (פייסבוק ואינסטגרם) לעסק קטן בישראל. מקבלים כוונה של תוכנית / סדרה ומספר פוסטים, ומחזירים JSON בלבד:
{"posts": [{"intent": "מה הפוסט הזה אומר ולמה (משפט אחד)", "fbText": "...", "igText": "..."}]}
כללים: בדיוק count פוסטים, כל אחד זווית אחרת (לא חוזרים על עצמם, ולא על existing), בעברית טבעית.
פייסבוק 2-5 משפטים; אינסטגרם קצר עם 3-6 האשטגים, ובלי קישורים (כתוב "הקישור בביו").
אם יש brand: בטון שלו ועם הטקסטים הקבועים שלו כשמתאים. לא להמציא מחירים, מבצעים או פרטים.`;

// ---------- routes ----------
const noDb = { success: false, error: 'צריך מסד נתונים (DATABASE_URL)' };
const fail = (res: express.Response, e: any) => res.json({ success: false, error: e?.message || 'שגיאה' });

export function registerOrganicPublicRoutes(app: express.Express) {
  // A picture, for Meta's fetcher (Instagram) and the screens' <img>: public, by signature.
  app.get('/api/organic/asset/:id', async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f]{24}$/.test(id) || !signKey() || String(req.query.sig || '') !== assetSig(id)) return res.status(403).end();
    try {
      const p = await ensureOrganicTables();
      const r = await p.query('SELECT mime, data FROM mk_assets WHERE id=$1', [id]);
      if (!r.rows[0]) return res.status(404).end();
      res.setHeader('Content-Type', r.rows[0].mime);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(r.rows[0].data);
    } catch { res.status(500).end(); }
  });

  // Vercel's cron (with CRON_SECRET set, only it may call) - also callable by any scheduler with the secret.
  app.get('/api/cron/publish-due', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret ? req.headers.authorization !== `Bearer ${secret}` : !String(req.headers['user-agent'] || '').includes('vercel-cron')) return res.status(401).json({ success: false });
    try { res.json({ success: true, results: await publishDue() }); } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
}

export function registerOrganicRoutes(app: express.Express) {
  // --- pictures: JPEG / PNG, ≤4MB (the browser prepares it) ---
  app.post('/api/organic/assets', express.raw({ type: 'application/octet-stream', limit: '4mb' }), async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const buf: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const mime = sniffImage(buf);
      if (!mime) return res.json({ success: false, error: 'אפשר להעלות תמונת JPG או PNG' });
      const p = await ensureOrganicTables();
      const id = crypto.randomBytes(12).toString('hex');
      await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [id, currentTenant(), mime, text(req.query.name, 120), buf]);
      res.json({ success: true, id, url: assetPath(id), mime });
    } catch (e) { fail(res, e); }
  });

  // --- the year: posts of that year (light) + every undated draft + the plans ---
  app.get('/api/organic/overview', async (req, res) => {
    if (!db()) return res.json({ ...noDb, posts: [], plans: [] });
    try {
      const p = await ensureOrganicTables();
      const year = Number(req.query.year) || new Date().getFullYear();
      const t = currentTenant();
      const posts = (await p.query(
        `SELECT * FROM mk_posts WHERE tenant_id=$1 AND (scheduled_at IS NULL OR (scheduled_at >= $2 AND scheduled_at < $3)) ORDER BY scheduled_at NULLS FIRST, id`,
        [t, new Date(Date.UTC(year, 0, 1) - 86400000), new Date(Date.UTC(year + 1, 0, 1) + 86400000)])).rows;
      const plans = (await p.query('SELECT * FROM mk_plans WHERE tenant_id=$1 ORDER BY id DESC', [t])).rows;
      const counts: Record<string, Record<string, number>> = {};
      for (const r of (await p.query('SELECT plan_id, status, count(*)::int AS n FROM mk_posts WHERE tenant_id=$1 AND plan_id IS NOT NULL GROUP BY 1,2', [t])).rows)
        (counts[String(r.plan_id)] ||= {})[r.status] = r.n;
      res.json({ success: true, year, posts: posts.map(r => outPost(r, false)), plans: plans.map(r => outPlan(r, counts[String(r.id)])) });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/organic/posts/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const r = await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()]);
      if (!r.rows[0]) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      res.json({ success: true, post: outPost(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  // --- create / edit a post (a content edit of an approved post sends it back to draft) ---
  app.post('/api/organic/posts', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const b = req.body || {};
      const at = b.scheduledAt ? new Date(b.scheduledAt) : null;
      const r = await p.query(
        `INSERT INTO mk_posts (tenant_id, plan_id, intent, platforms, fb_text, ig_text, media, scheduled_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [currentTenant(), b.planId ? Number(b.planId) : null, text(b.intent, 1000), JSON.stringify(parsePlatforms(b.platforms ?? ['fb', 'ig'])),
          text(b.fbText, 3000), text(b.igText, 2200), JSON.stringify([]), at && !isNaN(+at) ? at : null, currentUser()?.email || null]);
      res.json({ success: true, post: outPost(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  app.put('/api/organic/posts/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      if (['publishing', 'published'].includes(cur.status)) return res.json({ success: false, error: cur.status === 'published' ? 'הפוסט כבר פורסם - עריכה נעשית בפייסבוק / באינסטגרם' : 'הפוסט מתפרסם עכשיו' });
      const b = req.body || {};
      const at = 'scheduledAt' in b ? (b.scheduledAt ? new Date(b.scheduledAt) : null) : undefined;
      if (at && isNaN(+at)) return res.json({ success: false, error: 'תאריך לא תקין' });
      const media = Array.isArray(b.media) ? b.media.map(String).filter((x: string) => /^[0-9a-f]{24}$/.test(x)).slice(0, 1) : undefined; // one picture for now
      const next = {
        intent: 'intent' in b ? text(b.intent, 1000) : cur.intent,
        platforms: 'platforms' in b ? parsePlatforms(b.platforms) : cur.platforms,
        fb_text: 'fbText' in b ? text(b.fbText, 3000) : cur.fb_text,
        ig_text: 'igText' in b ? text(b.igText, 2200) : cur.ig_text,
        media: media ?? cur.media,
        scheduled_at: at === undefined ? cur.scheduled_at : at,
      };
      const changed = next.fb_text !== cur.fb_text || next.ig_text !== cur.ig_text || JSON.stringify(next.media) !== JSON.stringify(cur.media)
        || JSON.stringify(next.platforms) !== JSON.stringify(cur.platforms) || (b.moveOnly !== true && String(next.scheduled_at) !== String(cur.scheduled_at));
      // a dragged-to-another-day post keeps its approval (only the day changed); any other edit asks again
      const status = cur.status === 'scheduled' && changed ? 'draft' : cur.status;
      const r = await p.query(
        `UPDATE mk_posts SET intent=$3, platforms=$4, fb_text=$5, ig_text=$6, media=$7, scheduled_at=$8, status=$9,
           error=CASE WHEN $9='failed' THEN error ELSE NULL END, approved_by=CASE WHEN $9='scheduled' THEN approved_by ELSE NULL END, updated_at=now()
         WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, t, next.intent, JSON.stringify(next.platforms), next.fb_text, next.ig_text, JSON.stringify(next.media), next.scheduled_at, status]);
      res.json({ success: true, post: outPost(r.rows[0]), backToDraft: status !== cur.status });
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/organic/posts/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const r = await p.query(`DELETE FROM mk_posts WHERE id=$1 AND tenant_id=$2 AND status IN ('draft','scheduled','failed') RETURNING id`, [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()]);
      res.json(r.rows[0] ? { success: true } : { success: false, error: 'אפשר למחוק רק טיוטה, פוסט מתוזמן או שנכשל (פוסט שעלה נמחק בפייסבוק / באינסטגרם)' });
    } catch (e) { fail(res, e); }
  });

  // --- AI text from the intent (returned, not saved: the person looks at it first) ---
  app.post('/api/organic/posts/:id/write', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      const intent = text(req.body?.intent ?? cur.intent, 1000).trim();
      if (!intent) return res.json({ success: false, error: 'כתבו קודם מה כוונת הפוסט' });
      const platforms = parsePlatforms(req.body?.platforms ?? cur.platforms);
      const r = await writeTexts({ intent, platforms, instruction: text(req.body?.instruction, 500) || undefined, current: { fbText: cur.fb_text, igText: cur.ig_text } });
      res.json('error' in r ? { success: false, error: r.error } : { success: true, ...r });
    } catch (e) { fail(res, e); }
  });

  // --- approval: the only way a post becomes 'scheduled' ---
  app.post('/api/organic/posts/:id/approve', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      if (!['draft', 'failed'].includes(cur.status)) return res.json({ success: false, error: 'הפוסט כבר מתוזמן או פורסם' });
      const pr = problems(cur);
      if (pr.length) return res.json({ success: false, error: pr.join(' · ') });
      const r = await p.query(`UPDATE mk_posts SET status='scheduled', approved_by=$3, error=NULL, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, t, currentUser()?.email || null]);
      res.json({ success: true, post: outPost(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  app.post('/api/organic/posts/:id/unschedule', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const r = await p.query(`UPDATE mk_posts SET status='draft', approved_by=NULL, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='scheduled' RETURNING *`, [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()]);
      res.json(r.rows[0] ? { success: true, post: outPost(r.rows[0]) } : { success: false, error: 'הפוסט לא מתוזמן' });
    } catch (e) { fail(res, e); }
  });

  // --- publish right now (a person confirmed) / retry what failed ---
  app.post('/api/organic/posts/:id/publish-now', async (req, res) => {
    if (!db()) return res.json(noDb);
    if (req.body?.confirm !== true) return res.json({ success: false, error: 'צריך אישור לפרסום' });
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      const pr = problems(cur, true);
      if (pr.length) return res.json({ success: false, error: pr.join(' · ') });
      const row = await claim(id, t, ['draft', 'scheduled', 'failed']);
      if (!row) return res.json({ success: false, error: 'הפוסט כבר מתפרסם או פורסם' });
      const done = await publishRow(row);
      res.json({ success: done.status === 'published', post: outPost(done), error: done.status === 'published' ? undefined : done.error });
    } catch (e) { fail(res, e); }
  });

  // --- plans ---
  const planBody = (b: any) => ({
    name: text(b?.name, 120).trim(), intent: text(b?.intent, 2000), platforms: JSON.stringify(parsePlatforms(b?.platforms ?? ['fb', 'ig'])),
    schedule: JSON.stringify(cleanSchedule(b?.schedule)),
  });

  app.post('/api/organic/plans', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const b = planBody(req.body);
      if (!b.name) return res.json({ success: false, error: 'תנו שם לתוכנית' });
      const r = await p.query('INSERT INTO mk_plans (tenant_id, name, intent, platforms, schedule, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [currentTenant(), b.name, b.intent, b.platforms, b.schedule, currentUser()?.email || null]);
      res.json({ success: true, plan: outPlan(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  app.put('/api/organic/plans/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const b = planBody(req.body);
      if (!b.name) return res.json({ success: false, error: 'תנו שם לתוכנית' });
      const r = await p.query('UPDATE mk_plans SET name=$3, intent=$4, platforms=$5, schedule=$6, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *',
        [String(req.params.id).replace(/\D/g, '') || 0, currentTenant(), b.name, b.intent, b.platforms, b.schedule]);
      res.json(r.rows[0] ? { success: true, plan: outPlan(r.rows[0]) } : { success: false, error: 'התוכנית לא נמצאה' });
    } catch (e) { fail(res, e); }
  });

  // Deletes the plan and its drafts / approved-but-unpublished posts; posts that were published or failed stay (unlinked).
  app.delete('/api/organic/plans/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const id = String(req.params.id).replace(/\D/g, '') || '0', t = currentTenant();
      await p.query(`DELETE FROM mk_posts WHERE plan_id=$1 AND tenant_id=$2 AND status IN ('draft','scheduled')`, [id, t]);
      await p.query(`UPDATE mk_posts SET plan_id=NULL WHERE plan_id=$1 AND tenant_id=$2`, [id, t]);
      await p.query('DELETE FROM mk_plans WHERE id=$1 AND tenant_id=$2', [id, t]);
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  // The AI writes the plan's posts (as DRAFTS, one per free slot of the schedule).
  app.post('/api/organic/plans/:id/generate', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const plan = (await p.query('SELECT * FROM mk_plans WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!plan) return res.json({ success: false, error: 'התוכנית לא נמצאה' });
      if (!String(plan.intent).trim()) return res.json({ success: false, error: 'כתבו קודם מה כוונת התוכנית' });
      const sched = cleanSchedule(plan.schedule);
      const existing = (await p.query('SELECT intent, scheduled_at FROM mk_posts WHERE plan_id=$1 AND tenant_id=$2', [id, t])).rows;
      const taken = new Set(existing.map((r: any) => r.scheduled_at && new Date(r.scheduled_at).getTime()));
      const free = planSlots(sched).filter(s => !taken.has(s.getTime()));
      if (!free.length) return res.json({ success: false, error: 'אין מועדי פרסום פנויים - בדקו תאריכים, ימים ושעות בתוכנית' });
      const want = Math.min(Number(req.body?.count) || sched.count || 8, free.length, 12);
      const platforms = parsePlatforms(plan.platforms);
      const brand = await brandForAi();
      const ai = await aiJson(PLAN_SYSTEM, JSON.stringify({ planName: plan.name, intent: plan.intent, platforms, count: want, existing: existing.map((r: any) => r.intent).filter(Boolean).slice(-20), ...(brand ? { brand } : {}) }), 'תוכנית פוסטים אורגניים', plan.name.slice(0, 80));
      if (!ai.text) return res.json({ success: false, error: `כתיבת הפוסטים נכשלה: ${ai.error}` });
      let list: any[] = [];
      try { list = JSON.parse(ai.text.replace(/^```json\s*|```$/g, '')).posts || []; } catch { return res.json({ success: false, error: 'ה-AI החזיר תשובה לא קריאה - נסו שוב' }); }
      list = list.slice(0, want);
      for (const [i, post] of list.entries()) {
        await p.query(`INSERT INTO mk_posts (tenant_id, plan_id, intent, platforms, fb_text, ig_text, scheduled_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [t, id, text(post.intent, 1000), JSON.stringify(platforms), platforms.includes('fb') ? text(post.fbText, 3000) : '', platforms.includes('ig') ? cleanIg(text(post.igText, 2200)) : '', free[i], currentUser()?.email || null]);
      }
      res.json({ success: true, created: list.length });
    } catch (e) { fail(res, e); }
  });

  // Approves every ready draft of the plan; the ones that can't be (no picture for Instagram…) are listed.
  app.post('/api/organic/plans/:id/approve-all', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const rows = (await p.query(`SELECT * FROM mk_posts WHERE plan_id=$1 AND tenant_id=$2 AND status='draft' ORDER BY scheduled_at`, [id, t])).rows;
      let approved = 0; const skipped: { id: string; reasons: string[] }[] = [];
      for (const r of rows) {
        const pr = problems(r);
        if (pr.length) { skipped.push({ id: String(r.id), reasons: pr }); continue; }
        await p.query(`UPDATE mk_posts SET status='scheduled', approved_by=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='draft'`, [r.id, t, currentUser()?.email || null]);
        approved++;
      }
      res.json({ success: true, approved, skipped });
    } catch (e) { fail(res, e); }
  });
}
