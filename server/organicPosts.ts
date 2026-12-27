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
import { publishInstagramStory, publishToFacebook, publishToInstagram, type Media, type PlatformResult, type Picture } from './metaPublish.js';
import { IMAGE_ASPECTS, generateImage, pollVideo, startVideo, stylePrompt, type Aspect } from './mediaGen.js';
import { getBrand } from './brand.js';
import { currentTenant, currentUser, runWithTenant } from './tenant.js';

const PUBLIC_URL = () => (process.env.MK_PUBLIC_URL || 'https://marketing.smartesek.com').replace(/\/$/, '');
const TZ = 'Asia/Jerusalem';
const MIN_AHEAD_MS = 2 * 60 * 1000;
type Platform = 'fb' | 'ig' | 'igs'; // igs = Instagram story
const PLATFORM_NAME: Record<Platform, string> = { fb: 'פייסבוק', ig: 'אינסטגרם', igs: 'סטורי באינסטגרם' };
const MAX_VIDEO = 80 * 1024 * 1024;

let ready = false;
export async function ensureOrganicTables() {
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
    ALTER TABLE mk_posts ADD COLUMN IF NOT EXISTS formats JSONB NOT NULL DEFAULT '{}';
    ALTER TABLE mk_posts ADD COLUMN IF NOT EXISTS external_key TEXT;
    ALTER TABLE mk_posts ADD COLUMN IF NOT EXISTS imported BOOLEAN NOT NULL DEFAULT false;
    CREATE UNIQUE INDEX IF NOT EXISTS mk_posts_ext ON mk_posts (tenant_id, external_key) WHERE external_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS mk_media_jobs (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, post_id BIGINT, op TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running',
      asset_id TEXT, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  ready = true;
  return p;
}

// ---------- pictures (public by a signature, so Meta can fetch them for Instagram) ----------
const signKey = () => process.env.SSO_SHARED_SECRET || process.env.MK_SESSION_SECRET || '';
const assetSig = (id: string) => crypto.createHmac('sha256', signKey()).update(`asset:${id}`).digest('hex').slice(0, 32);
export const assetPath = (id: string) => `/api/organic/asset/${id}?sig=${assetSig(id)}`;
const assetUrl = (id: string) => `${PUBLIC_URL()}${assetPath(id)}`;

export function sniffImage(b: Buffer): string | null {
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}

// A video, in pieces: Vercel limits a response to 4.5MB unless it is streamed. Instagram fetches it from here
// (and may ask for a part of it - Range).
export async function sendVideo(req: express.Request, res: express.Response, data: Buffer): Promise<void> {
  let from = 0, to = data.length - 1;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  res.setHeader('Accept-Ranges', 'bytes');
  if (m && (m[1] || m[2])) {
    if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, data.length - Number(m[2]));
    if (from > to) { res.status(416).setHeader('Content-Range', `bytes */${data.length}`); res.end(); return; }
    res.status(206).setHeader('Content-Range', `bytes ${from}-${to}/${data.length}`);
  }
  res.setHeader('Content-Length', String(to - from + 1));
  if (req.method === 'HEAD') { res.end(); return; }
  for (let i = from; i <= to && !res.destroyed; i += 512 * 1024) {
    if (!res.write(data.subarray(i, Math.min(to + 1, i + 512 * 1024)))) {
      await new Promise<void>(done => { const ok = () => { res.off('drain', ok); res.off('close', ok); done(); }; res.on('drain', ok); res.on('close', ok); });
    }
  }
  res.end();
}

function isMp4(b: Buffer): boolean { return b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp'; }

// mime + size of assets (to show a video as a video, and to know what a post holds)
async function assetInfo(ids: string[]): Promise<Record<string, { mime: string; size: number }>> {
  const out: Record<string, { mime: string; size: number }> = {};
  const list = ids.filter(x => /^[0-9a-f]{24}$/.test(x));
  if (!list.length) return out;
  const p = await ensureOrganicTables();
  for (const r of (await p.query('SELECT id, mime, octet_length(data)::int AS size FROM mk_assets WHERE tenant_id=$1 AND id = ANY($2)', [currentTenant(), list])).rows) out[r.id] = { mime: r.mime, size: r.size };
  return out;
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
export const parsePlatforms = (v: any): Platform[] => {
  const a = (Array.isArray(v) ? v : []).filter((x: any) => x === 'fb' || x === 'ig' || x === 'igs') as Platform[];
  return Array.from(new Set(a));
};
const text = (v: any, n: number) => String(v ?? '').slice(0, n);

export const KINDS = ['image', 'carousel', 'video'];
export function outPost(r: any, full = true, info: Record<string, { mime: string; size: number }> = {}) {
  const media: string[] = Array.isArray(r.media) ? r.media : [];
  const formats: Record<string, string> = r.formats || {};
  const base = {
    id: String(r.id), planId: r.plan_id ? String(r.plan_id) : null, intent: r.intent, kind: r.kind, imported: !!r.imported,
    platforms: r.platforms, status: r.status, scheduledAt: (() => { const t = r.scheduled_at || (r.status === 'published' ? (r.published_at || r.updated_at || r.created_at) : null); return t ? new Date(t).toISOString() : null; })(),
    hasMedia: media.length > 0, thumb: media[0] && r.kind !== 'video' ? assetPath(media[0]) : null, error: r.error || null,
    fbText: full ? r.fb_text : String(r.fb_text || '').slice(0, 400), igText: full ? r.ig_text : String(r.ig_text || '').slice(0, 400),
  };
  return full ? {
    ...base,
    media: media.map(id => ({ id, url: assetPath(id), type: info[id]?.mime?.startsWith('video/') ? 'video' : 'image', size: info[id]?.size ?? 0 })),
    formats: Object.fromEntries(Object.entries(formats).map(([k, id]) => [k, { id, url: assetPath(id) }])),
    results: r.results || {}, approvedBy: r.approved_by, publishedAt: r.published_at,
  } : base;
}
export const fullPost = async (r: any) => outPost(r, true, await assetInfo([...(r.media || []), ...Object.values(r.formats || {}) as string[]]));
const outPlan = (r: any, counts?: Record<string, number>) => ({
  id: String(r.id), name: r.name, intent: r.intent, platforms: r.platforms, schedule: r.schedule, counts: counts || {},
});

// What stops a post from being approved / published.
function problems(p: any, forNow = false): string[] {
  const out: string[] = [];
  const pf = parsePlatforms(p.platforms);
  const media: string[] = Array.isArray(p.media) ? p.media : [];
  const kind = p.kind;
  if (!pf.length) out.push('בחרו לפחות פלטפורמה אחת');
  if (pf.includes('fb') && !String(p.fb_text || '').trim()) out.push('חסר טקסט לפייסבוק');
  if (pf.includes('ig') && !String(p.ig_text || '').trim()) out.push('חסר טקסט לאינסטגרם');
  if (kind === 'carousel' && (media.length < 2 || media.length > 10)) out.push('בקרוסלה צריכות להיות 2 עד 10 תמונות');
  if (kind === 'video' && media.length !== 1) out.push('חסר סרטון');
  if (kind === 'image' && pf.includes('ig') && !media.length) out.push('לאינסטגרם חייבת להיות תמונה');
  if (pf.includes('igs')) {
    if (kind !== 'image') out.push('סטורי אפשרי רק לפוסט של תמונה');
    else if (!(p.formats || {}).story) out.push('לסטורי צריך ליצור קודם את הפורמט 9:16 ("צור את כל הפורמטים")');
  }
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

async function loadVideo(id: string | undefined) {
  if (!id) return null;
  const p = await ensureOrganicTables();
  const r = await p.query('SELECT mime, data FROM mk_assets WHERE id=$1 AND tenant_id=$2', [id, currentTenant()]);
  return r.rows[0] ? { bytes: r.rows[0].data as Buffer, mime: r.rows[0].mime as string, url: assetUrl(id) } : null;
}

// What goes to one platform: the format made for it (Facebook / Instagram / story) when there is one, else the picture itself.
async function mediaFor(row: any, platform: Platform): Promise<Media> {
  const media: string[] = Array.isArray(row.media) ? row.media : [];
  const formats: Record<string, string> = row.formats || {};
  if (row.kind === 'video') {
    const video = await loadVideo(media[0]);
    if (!video) throw new Error('הסרטון של הפוסט נמחק');
    return { kind: 'video', images: [], video };
  }
  const pick = (id: string | undefined) => id;
  const ids = row.kind === 'carousel' ? media : [pick(platform === 'fb' ? formats.fb : platform === 'ig' ? formats.ig : formats.story) || media[0]].filter(Boolean) as string[];
  const images: Picture[] = [];
  for (const id of ids) { const pic = await loadPicture(id); if (!pic) throw new Error('תמונה של הפוסט נמחקה'); images.push(pic); }
  return { kind: row.kind === 'carousel' ? 'carousel' : 'image', images };
}

const MAX_ATTEMPTS = 8;
// Publishes the platforms that haven't succeeded yet; the row must already be claimed ('publishing').
// A platform that is still processing a video (pending) puts the post back to 'scheduled' so the next cron run continues it.
async function publishRow(row: any): Promise<any> {
  const p = await ensureOrganicTables();
  const results: Record<string, PlatformResult> = { ...(row.results || {}) };
  const pf = parsePlatforms(row.platforms);
  try {
    if (pf.includes('fb') && !results.fb?.ok) results.fb = await publishToFacebook(row.fb_text, await mediaFor(row, 'fb'));
    if (pf.includes('ig') && !results.ig?.ok) results.ig = await publishToInstagram(row.ig_text, await mediaFor(row, 'ig'), results.ig?.pending ? results.ig.container : undefined);
    if (pf.includes('igs') && !results.igs?.ok) results.igs = await publishInstagramStory((await mediaFor(row, 'igs')).images[0]);
  } catch (e: any) {
    for (const k of pf) if (!results[k]?.ok) results[k] = { ok: false, error: e?.message || 'שגיאה' };
  }
  const allOk = pf.every(k => results[k]?.ok);
  const waiting = !allOk && pf.some(k => results[k]?.pending) && pf.every(k => results[k]?.ok || results[k]?.pending) && row.attempts < MAX_ATTEMPTS;
  const errs = pf.filter(k => !results[k]?.ok).map(k => `${PLATFORM_NAME[k]}: ${results[k]?.error || 'נכשל'}`).join(' | ');
  const status = allOk ? 'published' : waiting ? 'scheduled' : 'failed';
  const r = await p.query(
    `UPDATE mk_posts SET status=$3, results=$4, error=$5, published_at=CASE WHEN $3='published' THEN now() ELSE published_at END,
       scheduled_at=CASE WHEN $3='published' AND scheduled_at IS NULL THEN now()
         WHEN $3='scheduled' THEN LEAST(COALESCE(scheduled_at, now()), now()) ELSE scheduled_at END, updated_at=now()
     WHERE id=$1 AND tenant_id=$2 RETURNING *`,
    [row.id, row.tenant_id, status, JSON.stringify(results), allOk ? null : errs]);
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
        let row = await claim(String(d.id), String(d.tenant_id), ['scheduled']);
        if (!row) return;
        const prep = await (await import('./igMirror.js')).prepareMirror(row);
        if (prep.stop) { out.push({ id: String(d.id), tenantId: String(d.tenant_id), stopped: prep.stop }); return; }
        row = prep.row;
        if (prep.downloaded) { // the video was just downloaded from Facebook - it goes to Instagram in the next run (one function has 60s)
          await p.query(`UPDATE mk_posts SET status='scheduled', updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='publishing'`, [row.id, row.tenant_id]);
          out.push({ id: String(d.id), tenantId: String(d.tenant_id), status: 'video copied, next run' });
          return;
        }
        const done = await publishRow(row);
        out.push({ id: String(d.id), tenantId: String(d.tenant_id), status: done?.status });
      } catch (e: any) { out.push({ id: String(d.id), error: e?.message }); }
    });
  }
  // 📸 the automatic Facebook → Instagram copy, with the time left (each business at most every 3 hours)
  try { out.push({ igMirror: await (await import('./igMirror.js')).syncAllMirrors(t0 + 55000) }); } catch (e: any) { out.push({ igMirror: e?.message }); }
  return out;
}

// ---------- AI text ----------
const STYLE_RULES = `סגנון - הפוסט חייב להיראות מושך ומעוצב, לא גוש טקסט:
- שורה ראשונה = וו שעוצר גלילה (שאלה, הבטחה או משפט חזק) עם אימוג'י מתאים בתחילתה.
- פסקאות קצרות של 1-2 שורות, שורה ריקה בין פסקאות. אפשר רשימה קצרה עם אימוג'י כתבליטים (✅ 👓 ✨ 📍) כשיש כמה נקודות.
- אימוג'ים רלוונטיים לתוכן (לא יותר מאחד-שניים בכל שורה, בלי להגזים), והדגשה של המשפט החשוב בעזרת אימוג'י או קו מפריד (למשל ━━━ או ✨).
- סיום עם קריאה ברורה לפעולה עם אימוג'י מכוון (👇 📞 💬 📅), ואחריה פרטי יצירת קשר מהטקסטים הקבועים - כל אחד בשורה משלו עם אימוג'י.
- ללא markdown (בלי כוכביות או #) - הפלטפורמות לא מציגות אותו. שורות חדשות כתובות כ-\\n בתוך ה-JSON.`;

const WRITE_SYSTEM = `אתה כותב פוסטים לרשתות חברתיות (פייסבוק ואינסטגרם) לעסק קטן בישראל, בעברית טבעית ובטון של העסק.
מקבלים כוונה של הפוסט (מה רוצים להשיג / לומר) ותחזיר JSON בלבד: {"fbText": "...", "igText": "..."}.
${STYLE_RULES}
כללים:
- פייסבוק: 3-6 שורות קצרות בפסקאות, פתיח שתופס, קריאה ברורה לפעולה. קישור אפשר.
- אינסטגרם: קצר ויזואלי יותר, יותר אימוג'י, 3-6 האשטגים בסוף (אחרי שורה ריקה). קישורים לא לחיצים באינסטגרם - במקום קישור כתוב "הקישור בביו". טלפון וכתובת מותרים.
- אם יש brand: כתוב בטון שלו, והשתמש בטקסטים הקבועים שלו (טלפון, כתובת, קישור, האשטגים) רק כשהם מתאימים לכוונה. אל תמציא פרטים, מחירים או מבצעים שלא נאמרו.
- אם נשלחה רשימת platforms - כתוב רק לפלטפורמות האלה והשאר מחרוזת ריקה לאחרת.
- אם יש current וגם instruction - ערוך את הקיים לפי ההנחיה.`;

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
${STYLE_RULES}
פייסבוק 3-6 שורות קצרות בפסקאות; אינסטגרם קצר עם 3-6 האשטגים, ובלי קישורים (כתוב "הקישור בביו").
אם יש brand: בטון שלו ועם הטקסטים הקבועים שלו כשמתאים. לא להמציא מחירים, מבצעים או פרטים.`;


// ---------- "a post for every day" from the library (Haim, 2026-12-09) ----------
// Different idea / picture / format each day (picture post, reel = a library video, carousel), every text built as
// hook → problem → solution → call to action, with the business's booking / phone / WhatsApp from the brand's fixed texts.
const SMART_SYSTEM = `אתה כותב פוסטים לרשתות חברתיות (פייסבוק ואינסטגרם) לעסק קטן בישראל, בעברית טבעית ובטון של העסק.
מקבלים רשימת פוסטים (slots) - לכל אחד פורמט (תמונה / ריל = סרטון קצר / קרוסלה) - ומחזירים JSON בלבד:
{"posts": [{"intent": "הרעיון של הפוסט במשפט אחד", "hook": "...", "problem": "...", "solution": "...", "fbText": "...", "igText": "..."}]}
כללים:
- בדיוק פוסט אחד לכל slot, לפי הסדר. כל פוסט עם רעיון אחר ממש (נושא, זווית, קהל או בעיה אחרים) - בלי לחזור על עצמם ובלי לחזור על previous.
- מבנה קבוע לכל טקסט: 1) HOOK - שורה ראשונה שעוצרת גלילה (שאלה, הבטחה, משפט חזק) עם אימוג'י; 2) הבעיה - מה הלקוח מרגיש או סובל ממנו, בפסקה קצרה וקרובה אליו; 3) הפתרון - איך העסק פותר את זה, ובמה זה טוב ללקוח; 4) קריאה ברורה לפעולה.
- ריל: טקסט קצר וקצבי (כתובית לסרטון). קרוסלה: אפשר לרמוז "החליקו ←". תמונה: הטקסט המלא.
- אפשר להשתמש ב-hook / problem / solution כשדות נפרדים כדי להבטיח שהם קיימים, אבל fbText ו-igText חייבים להכיל את כולם כטקסט שלם ומוכן לפרסום.
${STYLE_RULES}
פייסבוק 4-7 שורות קצרות בפסקאות; אינסטגרם קצר ויזואלי עם 3-6 האשטגים בסוף, ובלי קישורים (כתוב "הקישור בביו").
אל תמציא מחירים, מבצעים או פרטים שאינם ב-brand. את פרטי יצירת הקשר (תור / טלפון / וואטסאפ) אל תכתוב בעצמך - המערכת מוסיפה אותם בסוף.`;

const CONTACT_LABEL = /תור|לקבוע|קביעת|זימון|הזמנ|טלפון|נייד|התקשר|וואטסאפ|ווטסאפ|whatsapp|wa\.me|קישור|לינק|אתר/i;
function contactEmoji(label: string, value: string): string {
  const x = `${label} ${value}`.toLowerCase();
  if (/וואטסאפ|ווטסאפ|whatsapp|wa\.me/.test(x)) return '💬';
  if (/תור|לקבוע|קביעת|זימון|הזמנ|book/.test(x)) return '📅';
  if (/טלפון|נייד|התקשר|^\s*\+?[\d\-\s()]{7,}$/.test(x) || /tel:/.test(x)) return '📞';
  return '🔗';
}
// Makes sure every contact way of the brand is at the end of the text (once, each on its own line).
function withContacts(textIn: string, brand: { fixedTexts: { label: string; value: string }[] } | null, ig: boolean): string {
  let t = String(textIn || '').trim();
  const rows = (brand?.fixedTexts || []).filter(f => CONTACT_LABEL.test(f.label) && !/האשטג|hashtag/i.test(f.label));
  const add: string[] = [];
  let urlNote = false;
  for (const f of rows) {
    const isUrl = /https?:\/\//.test(f.value);
    if (ig && isUrl) { urlNote = true; continue; }
    if (t.includes(f.value.trim())) continue;
    add.push(`${contactEmoji(f.label, f.value)} ${f.label}: ${f.value}`);
  }
  if (ig && urlNote && !/הקישור בביו/.test(t)) add.push('🔗 לקביעת תור: הקישור בביו');
  return add.length ? `${t}\n\n${add.join('\n')}` : t;
}

// Picture size from the file header (JPEG / PNG) - to keep to Instagram's 4:5 … 1.91:1.
function imageSize(b: Buffer): { w: number; h: number } | null {
  try {
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* unknown */ }
  return null;
}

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
      if (r.rows[0].mime === 'video/mp4') return await sendVideo(req, res, r.rows[0].data);
      res.send(r.rows[0].data);
    } catch { if (res.headersSent) res.destroy(); else res.status(500).end(); }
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

  // --- the media library: pictures / videos uploaded before (also AI ones and the old system's, imported) ---
  app.get('/api/organic/library', async (req, res) => {
    if (!db()) return res.json({ ...noDb, items: [] });
    try {
      const p = await ensureOrganicTables();
      const want = req.query.type === 'video' ? 'video/%' : req.query.type === 'image' ? 'image/%' : '%';
      const r = await p.query(`SELECT id, mime, name, octet_length(data)::int AS size, created_at FROM mk_assets a
        WHERE tenant_id=$1 AND mime LIKE $2 AND octet_length(data) > 0
          AND COALESCE(name,'') NOT IN ('fb.jpg','ig.jpg','story.jpg')
        ORDER BY created_at DESC LIMIT 150`, [currentTenant(), want]);
      res.json({ success: true, items: r.rows.map((x: any) => ({ id: x.id, url: assetPath(x.id), type: x.mime.startsWith('video/') ? 'video' : 'image', size: x.size, name: x.name || '', createdAt: x.created_at })) });
    } catch (e) { fail(res, e); }
  });

  // --- the year: posts of that year (light) + every undated draft + the plans ---
  app.get('/api/organic/overview', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!db()) return res.json({ ...noDb, posts: [], plans: [] });
    try {
      const p = await ensureOrganicTables();
      const year = Number(req.query.year) || new Date().getFullYear();
      const t = currentTenant();
      const onlyPlan = String(req.query.planId || '').replace(/\D/g, '');
      const posts = onlyPlan ? (await p.query('SELECT * FROM mk_posts WHERE tenant_id=$1 AND plan_id=$2 ORDER BY scheduled_at NULLS FIRST, id', [t, onlyPlan])).rows : (await p.query(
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
      res.json({ success: true, post: await fullPost(r.rows[0]) });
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
        `INSERT INTO mk_posts (tenant_id, plan_id, intent, platforms, fb_text, ig_text, media, scheduled_at, created_by, kind)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [currentTenant(), b.planId ? Number(b.planId) : null, text(b.intent, 1000), JSON.stringify(parsePlatforms(b.platforms ?? ['fb', 'ig'])),
          text(b.fbText, 3000), text(b.igText, 2200), JSON.stringify([]), at && !isNaN(+at) ? at : null, currentUser()?.email || null, KINDS.includes(b.kind) ? b.kind : 'image']);
      res.json({ success: true, post: await fullPost(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  app.put('/api/organic/posts/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      if (['publishing', 'published', 'fb_scheduled'].includes(cur.status)) return res.json({ success: false, error: cur.status === 'published' ? 'הפוסט כבר פורסם - עריכה נעשית בפייסבוק / באינסטגרם' : cur.status === 'fb_scheduled' ? 'הפוסט מתוזמן בפייסבוק - לשינוי: Meta Business Suite (או שכפלו אותו כפוסט חדש)' : 'הפוסט מתפרסם עכשיו' });
      const b = req.body || {};
      const at = 'scheduledAt' in b ? (b.scheduledAt ? new Date(b.scheduledAt) : null) : undefined;
      if (at && isNaN(+at)) return res.json({ success: false, error: 'תאריך לא תקין' });
      const kind = 'kind' in b ? (KINDS.includes(b.kind) ? b.kind : cur.kind) : cur.kind;
      const maxMedia = kind === 'carousel' ? 10 : 1;
      const media = Array.isArray(b.media) ? b.media.map(String).filter((x: string) => /^[0-9a-f]{24}$/.test(x)).slice(0, maxMedia) : (kind !== cur.kind ? (cur.media as string[]).slice(0, maxMedia) : undefined);
      // formats (a picture made for Facebook / Instagram / story) belong to the picture they were made from
      const mediaChanged = media !== undefined && JSON.stringify(media) !== JSON.stringify(cur.media);
      const formats: Record<string, string> = 'formats' in b && b.formats && typeof b.formats === 'object'
        ? Object.fromEntries((['fb', 'ig', 'story'] as const).map(k => [k, String(b.formats[k] || '')]).filter(([, v]) => /^[0-9a-f]{24}$/.test(v as string)))
        : (mediaChanged || kind !== 'image' ? {} : (cur.formats || {}));
      const next = {
        intent: 'intent' in b ? text(b.intent, 1000) : cur.intent,
        platforms: 'platforms' in b ? parsePlatforms(b.platforms) : cur.platforms,
        fb_text: 'fbText' in b ? text(b.fbText, 3000) : cur.fb_text,
        ig_text: 'igText' in b ? text(b.igText, 2200) : cur.ig_text,
        kind, formats,
        media: media ?? cur.media,
        scheduled_at: at === undefined ? cur.scheduled_at : at,
      };
      const changed = next.fb_text !== cur.fb_text || next.ig_text !== cur.ig_text || JSON.stringify(next.media) !== JSON.stringify(cur.media)
        || JSON.stringify(next.platforms) !== JSON.stringify(cur.platforms) || next.kind !== cur.kind || JSON.stringify(next.formats) !== JSON.stringify(cur.formats || {}) || (b.moveOnly !== true && String(next.scheduled_at) !== String(cur.scheduled_at));
      // a dragged-to-another-day post keeps its approval (only the day changed); any other edit asks again
      const status = cur.status === 'scheduled' && changed ? 'draft' : cur.status;
      const r = await p.query(
        `UPDATE mk_posts SET intent=$3, platforms=$4, fb_text=$5, ig_text=$6, media=$7, scheduled_at=$8, status=$9, kind=$10, formats=$11,
           error=CASE WHEN $9='failed' THEN error ELSE NULL END, approved_by=CASE WHEN $9='scheduled' THEN approved_by ELSE NULL END, updated_at=now()
         WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, t, next.intent, JSON.stringify(next.platforms), next.fb_text, next.ig_text, JSON.stringify(next.media), next.scheduled_at, status, next.kind, JSON.stringify(next.formats)]);
      res.json({ success: true, post: await fullPost(r.rows[0]), backToDraft: status !== cur.status });
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/organic/posts/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const r = await p.query(`DELETE FROM mk_posts WHERE id=$1 AND tenant_id=$2 AND status IN ('draft','scheduled','failed') RETURNING id, external_key`, [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()]);
      if (String(r.rows[0]?.external_key || '').startsWith('igm:')) await (await import('./igMirror.js')).skipMirror(String(r.rows[0].external_key).slice(4));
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
      res.json({ success: true, post: await fullPost(r.rows[0]) });
    } catch (e) { fail(res, e); }
  });

  app.post('/api/organic/posts/:id/unschedule', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const r = await p.query(`UPDATE mk_posts SET status='draft', approved_by=NULL, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='scheduled' RETURNING *`, [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()]);
      res.json(r.rows[0] ? { success: true, post: await fullPost(r.rows[0]) } : { success: false, error: 'הפוסט לא מתוזמן' });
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
      const mirrorVideo = String(cur.external_key || '').startsWith('igm:') && cur.kind === 'video' && !(cur.media || []).length; // its video comes from Facebook
      const pr = problems(cur, true).filter(x => !(mirrorVideo && x === 'חסר סרטון'));
      if (pr.length) return res.json({ success: false, error: pr.join(' · ') });
      let row = await claim(id, t, ['draft', 'scheduled', 'failed']);
      if (!row) return res.json({ success: false, error: 'הפוסט כבר מתפרסם או פורסם' });
      const prep = await (await import('./igMirror.js')).prepareMirror(row);
      if (prep.stop) return res.json({ success: false, error: prep.stop });
      row = prep.row;
      const done = await publishRow(row);
      res.json({ success: done.status === 'published', post: await fullPost(done), error: done.status === 'published' ? undefined : done.error });
    } catch (e) { fail(res, e); }
  });

  // --- a copy of any post as a NEW draft (same texts and pictures, no time) - the way to reuse a published / imported post ---
  app.post('/api/organic/posts/:id/duplicate', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      // an imported video keeps only its still picture here (the video stays on Facebook) → a picture draft
      const importedVideo = cur.imported && cur.kind === 'video';
      const platforms = parsePlatforms(cur.platforms).filter((x: string) => x !== 'igs');
      const r = await p.query(
        `INSERT INTO mk_posts (tenant_id, plan_id, intent, kind, platforms, fb_text, ig_text, media, created_by)
         VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [currentTenant(), cur.intent, importedVideo ? 'image' : cur.kind, JSON.stringify(platforms.length ? platforms : ['fb', 'ig']), cur.fb_text, cur.ig_text, JSON.stringify(cur.media || []), currentUser()?.email || null]);
      res.json({ success: true, post: await fullPost(r.rows[0]), note: importedVideo ? 'הסרטון המקורי נשאר בפייסבוק - זו טיוטה עם התמונה בלבד; להעלות סרטון אפשר בסוג "סרטון"' : undefined });
    } catch (e) { fail(res, e); }
  });

  // --- AI picture from the intent: made and stored, NOT attached (the person picks / regenerates) ---
  app.post('/api/organic/posts/:id/generate-image', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      const idea = text(req.body?.prompt, 800).trim() || String(cur.intent || '').trim();
      if (!idea) return res.json({ success: false, error: 'כתבו מה לצייר, או את כוונת הפוסט' });
      const aspect = (IMAGE_ASPECTS as readonly string[]).includes(req.body?.aspect) ? req.body.aspect as Aspect : '4:5';
      const g = await generateImage(stylePrompt(await getBrand(), `צור תמונה לפוסט ברשתות חברתיות על: ${idea}`), aspect);
      if ('error' in g) return res.json({ success: false, error: g.error });
      const id = crypto.randomBytes(12).toString('hex');
      await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [id, currentTenant(), g.mime, 'ai-image', g.bytes]);
      res.json({ success: true, id, url: assetPath(id) });
    } catch (e) { fail(res, e); }
  });

  // --- AI video (Veo): a job the screen polls ---
  app.post('/api/organic/posts/:id/generate-video', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const cur = (await p.query('SELECT * FROM mk_posts WHERE id=$1 AND tenant_id=$2', [String(req.params.id).replace(/\D/g, '') || 0, currentTenant()])).rows[0];
      if (!cur) return res.json({ success: false, error: 'הפוסט לא נמצא' });
      const idea = text(req.body?.prompt, 800).trim() || String(cur.intent || '').trim();
      if (!idea) return res.json({ success: false, error: 'כתבו מה יהיה בסרטון, או את כוונת הפוסט' });
      const brand = await getBrand();
      const s0 = await startVideo(stylePrompt(brand, `סרטון קצר (כ-8 שניות) לפוסט ברשתות חברתיות על: ${idea}`), req.body?.aspect === '16:9' ? '16:9' : '9:16');
      if ('error' in s0) return res.json({ success: false, error: s0.error });
      const id = crypto.randomBytes(12).toString('hex');
      await p.query('INSERT INTO mk_media_jobs (id, tenant_id, post_id, op) VALUES ($1,$2,$3,$4)', [id, currentTenant(), cur.id, s0.op]);
      res.json({ success: true, jobId: id });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/organic/jobs/:id', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id);
      const job = (await p.query('SELECT * FROM mk_media_jobs WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!job) return res.json({ success: false, error: 'המשימה לא נמצאה' });
      if (job.status === 'done') return res.json({ success: true, status: 'done', id: job.asset_id, url: assetPath(job.asset_id) });
      if (job.status === 'failed') return res.json({ success: true, status: 'failed', error: job.error });
      const r = await pollVideo(job.op);
      if (r.state === 'running') return res.json({ success: true, status: 'running' });
      if (r.state === 'failed') {
        await p.query(`UPDATE mk_media_jobs SET status='failed', error=$2 WHERE id=$1`, [id, r.error]);
        return res.json({ success: true, status: 'failed', error: r.error });
      }
      const assetId = crypto.randomBytes(12).toString('hex');
      await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [assetId, t, r.mime, 'ai-video', r.bytes]);
      await p.query(`UPDATE mk_media_jobs SET status='done', asset_id=$2 WHERE id=$1`, [id, assetId]);
      res.json({ success: true, status: 'done', id: assetId, url: assetPath(assetId) });
    } catch (e) { fail(res, e); }
  });

  // --- a ready video from the person's computer: sent in 3MB pieces (Vercel's 4.5MB request limit) ---
  app.post('/api/organic/video/start', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const size = Number(req.body?.size) || 0;
      if (size < 1000 || size > MAX_VIDEO) return res.json({ success: false, error: `הסרטון חייב להיות עד ${MAX_VIDEO / 1024 / 1024}MB` });
      const p = await ensureOrganicTables();
      const id = crypto.randomBytes(12).toString('hex');
      await p.query(`INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,'video/mp4',$3,'\\x')`, [id, currentTenant(), text(req.body?.name, 120)]);
      res.json({ success: true, id });
    } catch (e) { fail(res, e); }
  });
  app.post('/api/organic/video/chunk', express.raw({ type: 'application/octet-stream', limit: '4mb' }), async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const id = String(req.query.id || ''), pos = Number(req.query.pos) || 0;
      const buf: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!buf.length) return res.json({ success: false, error: 'חתיכה ריקה' });
      // appended only at the exact end of what's stored (a retry of a piece that already arrived doesn't double it)
      const r = await p.query(`UPDATE mk_assets SET data = data || $4 WHERE id=$1 AND tenant_id=$2 AND mime='video/mp4' AND octet_length(data)=$3 AND octet_length(data) + $5 <= $6 RETURNING octet_length(data)::int AS size`,
        [id, currentTenant(), pos, buf, buf.length, MAX_VIDEO]);
      if (r.rows[0]) return res.json({ success: true, position: r.rows[0].size });
      const cur = (await p.query('SELECT octet_length(data)::int AS size FROM mk_assets WHERE id=$1 AND tenant_id=$2', [id, currentTenant()])).rows[0];
      res.json({ success: false, error: cur ? 'החתיכה לא במקום הנכון - מתחילים מהמקום שנשמר' : 'ההעלאה לא נמצאה', position: cur?.size });
    } catch (e) { fail(res, e); }
  });
  app.post('/api/organic/video/finish', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const id = String(req.body?.id || '');
      const r = (await p.query(`SELECT data FROM mk_assets WHERE id=$1 AND tenant_id=$2 AND mime='video/mp4'`, [id, currentTenant()])).rows[0];
      if (!r || !isMp4(r.data)) {
        await p.query(`DELETE FROM mk_assets WHERE id=$1 AND tenant_id=$2`, [id, currentTenant()]);
        return res.json({ success: false, error: 'זה לא קובץ MP4 תקין (אינסטגרם ופייסבוק מקבלים MP4 / MOV)' });
      }
      res.json({ success: true, id, url: assetPath(id), size: r.data.length });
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


  // A post for every free slot of the plan (draft each): different idea, library pictures / video, rotating formats.
  app.post('/api/organic/plans/:id/generate-smart', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const t0 = Date.now();
      const plan = (await p.query('SELECT * FROM mk_plans WHERE id=$1 AND tenant_id=$2', [id, t])).rows[0];
      if (!plan) return res.json({ success: false, error: 'התוכנית לא נמצאה' });
      const sched = cleanSchedule(plan.schedule);
      const existing = (await p.query('SELECT intent, scheduled_at FROM mk_posts WHERE plan_id=$1 AND tenant_id=$2', [id, t])).rows;
      const taken = new Set(existing.map((r: any) => r.scheduled_at && new Date(r.scheduled_at).getTime()));
      const free = planSlots(sched).filter(s => !taken.has(s.getTime()));
      if (!free.length) return res.json({ success: false, error: 'אין מועדי פרסום פנויים - בדקו תאריכים, ימים ושעות בתוכנית' });
      const want = Math.min(Number(req.body?.count) || sched.count || 8, free.length, 31);
      const platforms = parsePlatforms(plan.platforms).filter(x => x !== 'igs');
      if (!platforms.length) return res.json({ success: false, error: 'בחרו פלטפורמה אחת לפחות בתוכנית' });
      const wantIg = platforms.includes('ig');

      // the library: least used first; for Instagram, pictures inside its allowed shape first
      const uses: Record<string, number> = {};
      for (const r of (await p.query(`SELECT m AS id, count(*)::int AS n FROM mk_posts, jsonb_array_elements_text(media) AS m WHERE tenant_id=$1 GROUP BY m`, [t])).rows) uses[r.id] = r.n;
      const lib = (await p.query(`SELECT id, mime, octet_length(data)::int AS size, substring(data from 1 for 131072) AS head FROM mk_assets
        WHERE tenant_id=$1 AND octet_length(data) > 0 AND COALESCE(name,'') NOT IN ('fb.jpg','ig.jpg','story.jpg') ORDER BY created_at DESC LIMIT 300`, [t])).rows;
      const shuffle = <T,>(a: T[]) => a.map(x => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
      const byUse = <T extends { id: string }>(a: T[]) => shuffle(a).sort((x, y) => (uses[x.id] || 0) - (uses[y.id] || 0));
      const allImgs = lib.filter((r: any) => String(r.mime).startsWith('image/'));
      const okShape = allImgs.filter((r: any) => { const z = imageSize(r.head); return !z || (z.w / z.h >= 0.8 && z.w / z.h <= 1.91); });
      let imgs = byUse(wantIg && okShape.length ? okShape : allImgs).map((r: any) => r.id as string);
      const vids = byUse(lib.filter((r: any) => String(r.mime).startsWith('video/') && r.size <= 80_000_000)).map((r: any) => r.id as string);
      if (!imgs.length && !vids.length) return res.json({ success: false, error: 'הספרייה ריקה - העלו תמונות לגלריה (📚 מהספרייה ← ⬆️ העלאת תמונות לגלריה) ואז נסו שוב' });

      // formats in rotation; what the library can't give is replaced by a picture post
      const ROT = ['image', 'video', 'carousel', 'image', 'carousel', 'video'] as const;
      const notes: string[] = [];
      const slots = Array.from({ length: want }, (_, i) => {
        let kind: string = ROT[(existing.length + i) % ROT.length];
        if (kind === 'video' && !vids.length) kind = 'image';
        if (kind === 'carousel' && imgs.length < 3) kind = 'image';
        if (kind === 'image' && !imgs.length) kind = 'video';
        return { kind, at: free[i] };
      });
      if (!vids.length && ROT.includes('video')) notes.push('אין סרטונים בספרייה - במקום ריל נוצרו פוסטי תמונה');
      if (imgs.length < 3) notes.push('יש פחות מ-3 תמונות בספרייה - במקום קרוסלה נוצרו פוסטי תמונה');
      let ip = 0, vp = 0;
      const nextImg = () => imgs[ip++ % imgs.length];
      const nextVid = () => vids[vp++ % vids.length];
      const brand = await brandForAi();
      const brandFull = await getBrand();
      const prev: string[] = existing.map((r: any) => r.intent).filter(Boolean).slice(-20);
      let created = 0;
      const label: Record<string, string> = { image: 'פוסט תמונה', video: 'ריל (סרטון קצר)', carousel: 'קרוסלה' };
      for (let b = 0; b < slots.length; b += 6) {
        if (Date.now() - t0 > 40000) { notes.push(`נעצרתי אחרי ${created} פוסטים כדי לא לחרוג מהזמן - הריצו שוב ליצירת השאר`); break; }
        const chunk = slots.slice(b, b + 6);
        const ai = await aiJson(SMART_SYSTEM, JSON.stringify({ slots: chunk.map((c, i) => ({ n: b + i + 1, format: label[c.kind] })), platforms, previous: prev.slice(-24), planName: plan.name, planIntent: plan.intent, ...(brand ? { brand } : {}) }), 'פוסטים יומיים מהספרייה', String(plan.name).slice(0, 80));
        if (!ai.text) { if (!created) return res.json({ success: false, error: `כתיבת הפוסטים נכשלה: ${ai.error}` }); notes.push('חלק מהפוסטים לא נכתבו - הריצו שוב'); break; }
        let list: any[] = [];
        try { list = JSON.parse(ai.text.replace(/^```json\s*|```$/g, '')).posts || []; } catch { if (!created) return res.json({ success: false, error: 'ה-AI החזיר תשובה לא קריאה - נסו שוב' }); break; }
        for (const [i, c] of chunk.entries()) {
          const post = list[i]; if (!post) break;
          const media = c.kind === 'video' ? [nextVid()] : c.kind === 'carousel' ? Array.from({ length: Math.min(4, imgs.length) }, nextImg) : [nextImg()];
          const fb = platforms.includes('fb') ? withContacts(text(post.fbText, 3000), brandFull, false) : '';
          const ig = wantIg ? cleanIg(withContacts(text(post.igText || post.fbText, 2200), brandFull, true)) : '';
          await p.query(`INSERT INTO mk_posts (tenant_id, plan_id, intent, kind, platforms, fb_text, ig_text, media, scheduled_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [t, id, text(post.intent, 1000), c.kind, JSON.stringify(platforms), fb, ig, JSON.stringify(media), c.at, currentUser()?.email || null]);
          prev.push(text(post.intent, 200)); created++;
        }
      }
      res.json({ success: true, created, notes });
    } catch (e) { fail(res, e); }
  });


  // Gives every draft of the plan that has no picture / video a picture from the library (least used first).
  app.post('/api/organic/plans/:id/fill-media', async (req, res) => {
    if (!db()) return res.json(noDb);
    try {
      const p = await ensureOrganicTables();
      const t = currentTenant(), id = String(req.params.id).replace(/\D/g, '') || '0';
      const drafts = (await p.query(`SELECT id, kind, platforms FROM mk_posts WHERE plan_id=$1 AND tenant_id=$2 AND status='draft' AND jsonb_array_length(media)=0 ORDER BY scheduled_at`, [id, t])).rows;
      if (!drafts.length) return res.json({ success: true, filled: 0, left: 0 });
      const uses: Record<string, number> = {};
      for (const r of (await p.query(`SELECT m AS id, count(*)::int AS n FROM mk_posts, jsonb_array_elements_text(media) AS m WHERE tenant_id=$1 GROUP BY m`, [t])).rows) uses[r.id] = r.n;
      const lib = (await p.query(`SELECT id, mime, substring(data from 1 for 131072) AS head FROM mk_assets WHERE tenant_id=$1 AND octet_length(data) > 0
        AND COALESCE(name,'') NOT IN ('fb.jpg','ig.jpg','story.jpg') ORDER BY created_at DESC LIMIT 300`, [t])).rows.filter((r: any) => String(r.mime).startsWith('image/'));
      if (!lib.length) return res.json({ success: false, error: 'הספרייה ריקה - העלו תמונות לגלריה (📚 מהספרייה ← ⬆️ העלאת תמונות לגלריה)' });
      const ok = lib.filter((r: any) => { const z = imageSize(r.head); return !z || (z.w / z.h >= 0.8 && z.w / z.h <= 1.91); });
      const pool = (ok.length ? ok : lib).map((r: any) => ({ id: r.id as string, k: Math.random() })).sort((a: any, b: any) => (uses[a.id] || 0) - (uses[b.id] || 0) || a.k - b.k).map((x: any) => x.id);
      let i = 0, filled = 0, left = 0;
      for (const d of drafts) {
        if (d.kind === 'video') { left++; continue; } // a video can't come from pictures
        const need = d.kind === 'carousel' ? Math.min(4, pool.length) : 1;
        const ids = Array.from({ length: need }, () => pool[i++ % pool.length]);
        await p.query(`UPDATE mk_posts SET media=$3, formats='{}', updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='draft'`, [d.id, t, JSON.stringify(ids)]);
        filled++;
      }
      res.json({ success: true, filled, left });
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
