// 🎬 The joined film is kept on the server, and the business owner approves it from a link (Haim, 2026-12-12 —
// "after making the film, without uploading to Meta - is it saved? can I make a link to give the owner to approve?").
// The browser joins the scenes (videoComposer) and sends the file here in 3MB pieces → mk_assets; the idea gets
// idea.film = { assetId, mime, size, seconds, at }. A new film replaces the old and starts its review again.
// "🔗 קישור לאישור" = a signed link /?review=<token> (no login): the page plays the CURRENT film of that idea and the
// owner answers ✅ approve / ✏️ changes + a note → idea.review = { state, note, name, at, assetId } (+ history).
import express from 'express';
import crypto from 'crypto';
import { currentTenant, runWithTenant } from './tenant.js';
import { ensureOrganicTables } from './organicPosts.js';
import { editIdea } from './creativeAgent.js';
import { ensureJobs } from './copywriter.js';
import { getBrand } from './brand.js';

const PART = 3 * 1024 * 1024;
const MAX_FILM = 150 * 1024 * 1024;
const LINK_DAYS = 60;
const PUBLIC_URL = () => (process.env.MK_PUBLIC_URL || 'https://marketing.smartesek.com').replace(/\/$/, '');
const signKey = () => process.env.SSO_SHARED_SECRET || process.env.MK_SESSION_SECRET || '';

// token = base64url("tenant.job.vid.issuedDay") + "." + hmac — no database row needed
export function reviewToken(tenant: string, jobId: number, vid: string, day = Math.floor(Date.now() / 86400000)) {
  const body = Buffer.from(`${tenant}.${jobId}.${vid}.${day}`).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', signKey()).update(`film-review:${body}`).digest('base64url').slice(0, 32)}`;
}
export function readReviewToken(token: string): { tenant: string; jobId: number; vid: string } | null {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig || !signKey()) return null;
  const want = crypto.createHmac('sha256', signKey()).update(`film-review:${body}`).digest('base64url').slice(0, 32);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  const [tenant, job, vid, day] = Buffer.from(body, 'base64url').toString().split('.');
  if (!tenant || !Number(job) || !vid) return null;
  if (Math.floor(Date.now() / 86400000) - Number(day) > LINK_DAYS) return null;
  return { tenant, jobId: Number(job), vid };
}

async function ideaOf(jobId: number, vid: string) {
  const p = await ensureJobs();
  const row = (await p.query(`SELECT output, status FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative'`, [jobId, currentTenant()])).rows[0];
  const idea = row?.output?.videoIdeas?.find((x: any) => x.id === vid);
  return idea ? { idea, status: row.status } : null;
}

const fail = (res: express.Response, e: any) => res.json({ success: false, error: e?.message || 'שגיאה' });

export function registerVideoReviewRoutes(app: express.Express) {
  const base = '/api/agents/jobs/:id/videos/:vid/film';
  // start: an empty asset row of the film's type
  app.post(`${base}/start`, async (req, res) => {
    try {
      const size = Number(req.body?.size) || 0;
      if (size < 1000 || size > MAX_FILM) return res.json({ success: false, error: `הסרטון גדול מדי (עד ${MAX_FILM / 1024 / 1024}MB)` });
      const mime = /webm/i.test(String(req.body?.mime || '')) ? 'video/webm' : 'video/mp4';
      if (!(await ideaOf(Number(req.params.id), String(req.params.vid)))) return res.json({ success: false, error: 'רעיון הסרטון לא נמצא' });
      const p = await ensureOrganicTables();
      const id = crypto.randomUUID();
      await p.query(`INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,'\\x')`, [id, currentTenant(), mime, `film-${req.params.id}-${req.params.vid}`]);
      res.json({ success: true, uploadId: id });
    } catch (e) { fail(res, e); }
  });
  // a piece, appended only at the exact end (a retried piece isn't doubled)
  app.post(`${base}/chunk`, express.raw({ type: 'application/octet-stream', limit: '4mb' }), async (req, res) => {
    try {
      const p = await ensureOrganicTables();
      const id = String(req.query.uploadId || ''), pos = Number(req.query.pos) || 0;
      const buf: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!buf.length) return res.json({ success: false, error: 'חתיכה ריקה' });
      const r = await p.query(`UPDATE mk_assets SET data = data || $4 WHERE id=$1 AND tenant_id=$2 AND name LIKE 'film-%' AND octet_length(data)=$3 AND octet_length(data) + $5 <= $6 RETURNING octet_length(data)::int AS size`,
        [id, currentTenant(), pos, buf, buf.length, MAX_FILM]);
      if (r.rows[0]) return res.json({ success: true, position: r.rows[0].size });
      const cur = (await p.query('SELECT octet_length(data)::int AS size FROM mk_assets WHERE id=$1 AND tenant_id=$2', [id, currentTenant()])).rows[0];
      res.json({ success: false, error: cur ? 'החתיכה לא במקום הנכון' : 'ההעלאה לא נמצאה', position: cur?.size });
    } catch (e) { fail(res, e); }
  });
  // finish: the idea's film = this one (the previous film is deleted, its review moves to the history)
  app.post(`${base}/finish`, async (req, res) => {
    try {
      const jobId = Number(req.params.id), vid = String(req.params.vid), id = String(req.body?.uploadId || '');
      const p = await ensureOrganicTables();
      const a = (await p.query(`SELECT mime, octet_length(data)::int AS size FROM mk_assets WHERE id=$1 AND tenant_id=$2 AND name LIKE 'film-%'`, [id, currentTenant()])).rows[0];
      if (!a || a.size !== Number(req.body?.size)) return res.json({ success: false, error: 'הסרטון לא הגיע בשלמותו - נסו לשמור שוב' });
      let old: string | null = null;
      const r = await editIdea(jobId, vid, it => {
        old = it.film?.assetId || null;
        if (it.review) it.reviewHistory = [...(it.reviewHistory || []), it.review].slice(-10);
        it.film = { assetId: id, mime: a.mime, size: a.size, seconds: Math.round(Number(req.body?.seconds) || 0), at: new Date().toISOString() };
        it.review = { state: 'pending', assetId: id };
      });
      if (old && old !== id) await p.query(`DELETE FROM mk_assets WHERE id=$1 AND tenant_id=$2`, [old, currentTenant()]).catch(() => {});
      res.json({ success: true, output: r.out });
    } catch (e) { fail(res, e); }
  });
  // the link for the owner
  app.post(`${base}/share`, async (req, res) => {
    try {
      const jobId = Number(req.params.id), vid = String(req.params.vid);
      const f = await ideaOf(jobId, vid);
      if (!f?.idea?.film) return res.json({ success: false, error: 'קודם יוצרים את הסרטון (הוא נשמר אוטומטית)' });
      res.json({ success: true, url: `${PUBLIC_URL()}/?review=${reviewToken(currentTenant(), jobId, vid)}`, days: LINK_DAYS });
    } catch (e) { fail(res, e); }
  });
}

// --- open routes: the owner's page (signed link, no login) ---
export function registerVideoReviewPublicRoutes(app: express.Express) {
  const withToken = (fn: (req: express.Request, res: express.Response, t: { tenant: string; jobId: number; vid: string }) => Promise<any>) =>
    async (req: express.Request, res: express.Response) => {
      const t = readReviewToken(String(req.params.token));
      if (!t) return res.status(404).json({ success: false, error: 'הקישור לא תקף או שפג תוקפו - בקשו קישור חדש' });
      try { await runWithTenant({ tenantId: t.tenant, email: 'review-link', role: null }, () => fn(req, res, t)); } catch (e) { fail(res, e); }
    };

  app.get('/api/review/:token', withToken(async (_req, res, t) => {
    const f = await ideaOf(t.jobId, t.vid);
    if (!f?.idea?.film) return res.json({ success: false, error: 'הסרטון כבר לא קיים' });
    const brand = await getBrand().catch(() => null);
    const { idea } = f;
    res.json({
      success: true, business: brand?.name || '', title: idea.title || 'סרטון', adName: idea.adName || '', aspect: idea.aspect || '9:16',
      film: { mime: idea.film.mime, size: idea.film.size, seconds: idea.film.seconds, at: idea.film.at, parts: Math.max(1, Math.ceil(idea.film.size / PART)) },
      script: (idea.scenes || []).map((s: any) => s.line).filter(Boolean),
      review: idea.review?.assetId === idea.film.assetId ? idea.review : { state: 'pending' },
      locked: f.status === 'discarded',
    });
  }));

  app.get('/api/review/:token/part/:n', withToken(async (req, res, t) => {
    const f = await ideaOf(t.jobId, t.vid);
    if (!f?.idea?.film) return res.status(404).end();
    const p = await ensureOrganicTables();
    const n = Math.max(0, Number(req.params.n) || 0);
    const r = (await p.query(`SELECT mime, substring(data from $3 for $4) AS piece FROM mk_assets WHERE id = $1 AND tenant_id = $2`, [f.idea.film.assetId, t.tenant, n * PART + 1, PART])).rows[0];
    if (!r) return res.status(404).end();
    res.setHeader('Content-Type', r.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.end(r.piece);
  }));

  app.post('/api/review/:token/decision', withToken(async (req, res, t) => {
    const state = req.body?.decision === 'approved' ? 'approved' : req.body?.decision === 'changes' ? 'changes' : '';
    if (!state) return res.json({ success: false, error: 'בחרו אישור או בקשת שינויים' });
    const note = String(req.body?.note || '').trim().slice(0, 1500);
    if (state === 'changes' && !note) return res.json({ success: false, error: 'כתבו מה לשנות' });
    const name = String(req.body?.name || '').trim().slice(0, 60);
    let gone = false;
    const r = await editIdea(t.jobId, t.vid, (it, status) => {
      if (!it.film || status === 'discarded') { gone = true; return false; }
      if (it.review?.assetId === it.film.assetId && it.review.state !== 'pending') it.reviewHistory = [...(it.reviewHistory || []), it.review].slice(-10);
      it.review = { state, note, name, at: new Date().toISOString(), assetId: it.film.assetId };
    });
    if (gone) return res.json({ success: false, error: 'הסרטון כבר לא קיים' });
    res.json({ success: true, review: r.idea.review });
  }));
}
