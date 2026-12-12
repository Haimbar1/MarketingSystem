// ✍️ The copywriter agent (Haim, 2026-12-11 - stage 2 after the analyst: "agents that carry out the
// suggestions - copywriting, creative, campaign planning"; he chose to start with the copywriter).
//
//  1. START  POST /api/agents/copywriter/start { reportId, recId? | campaignId, adIds?, instruction? }
//     Takes an analyst recommendation (or a campaign + free instruction), reads the target ads' CURRENT
//     texts from Meta (they may have changed since the report), and with the analyst's numbers per ad
//     (leads, cost per booked exam, what works / what doesn't), the recommendation's brief and the brand,
//     the AI writes new texts per ad: primary texts, titles, descriptions, and for a WhatsApp ad the box
//     the customer sees. Limits are enforced in code (`clean`): an ad with placement rules keeps exactly
//     its number of texts of each kind (Meta refuses otherwise - see CLAUDE.md "the shape stays").
//     Stored as a job in mk_agent_jobs (status draft). "✍️ כתוב שוב" = POST …/jobs/:id/rewrite { instruction }.
//  2. APPLY  POST /api/agents/jobs/:id/apply { mode: new_ad | replace, ads: [{ adId, bodies, titles,
//     descriptions, wa? }] } - only what the person kept / edited, through the same editAdsTexts as
//     "✏️ טקסטים" (new creative; a new PAUSED ad next to the old one = an A/B test, recommended; or
//     swapped in). Logged in mk_changes (undoable there). The recommendation is marked done.
// Nothing is written to Meta before APPLY, and a new ad stays paused until a person turns it on.
import express from 'express';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { adsCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { gget, parseJson } from './campaignOptimizer.js';
import { AD_FIELDS, editAdsTexts, textsOf, welcomeOf } from './adEdits.js';
import { kindOf } from './campaignBuilder.js';
import { aiJson } from './ai.js';
import { brandForAi } from './brand.js';

const who = () => currentUser()?.email || 'unknown';
const MAX_ADS = 6;
// Meta's recommended lengths (longer is allowed but cut on screen)
export const LIMITS = { body: 500, title: 40, description: 30, bodies: 5, titles: 5, descriptions: 3, prefill: 300, welcome: 600, quick: 3 };

let ready: Promise<void> | null = null;
export async function ensureJobs() {
  const p = await ensureTables();
  if (!ready) {
    ready = p.query(`
      CREATE TABLE IF NOT EXISTS mk_agent_jobs (
        id BIGSERIAL PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        report_id BIGINT,
        rec_id TEXT,
        campaign_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        input JSONB NOT NULL,
        output JSONB,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        applied_by TEXT,
        applied_at TIMESTAMPTZ,
        result JSONB
      );
      CREATE INDEX IF NOT EXISTS mk_agent_jobs_t ON mk_agent_jobs (tenant_id, created_at DESC);
    `).then(() => undefined).catch(e => { ready = null; throw e; });
  }
  await ready;
  return p;
}

const strs = (v: any, max: number, len: number) => (Array.isArray(v) ? v : []).map((x: any) => String(x ?? '').trim().slice(0, len)).filter(Boolean).slice(0, max);

// keep the AI (or the person's edit) inside what Meta takes for this ad
export function clean(raw: any, current: any) {
  const fixed = !!current.placementRules;
  const fit = (list: string[], cur: string[], max: number) => {
    if (!fixed) return list.slice(0, max);
    // placement rules: exactly as many as now - fill the missing from the current ones
    return cur.map((c, i) => list[i] || c);
  };
  const out: any = {
    adId: String(current.adId),
    bodies: fit(strs(raw?.bodies, LIMITS.bodies, LIMITS.body), current.bodies, LIMITS.bodies),
    titles: fit(strs(raw?.titles, LIMITS.titles, 255), current.titles, LIMITS.titles),
    descriptions: fit(strs(raw?.descriptions, LIMITS.descriptions, 255), current.descriptions, LIMITS.descriptions),
    rationale: String(raw?.rationale || '').slice(0, 800),
  };
  if (current.whatsapp && raw?.wa) {
    out.wa = {
      prefill: String(raw.wa.prefill || current.wa?.prefill || '').slice(0, LIMITS.prefill),
      welcome: String(raw.wa.welcome || current.wa?.welcome || '').slice(0, LIMITS.welcome),
      quick: strs(raw.wa.quick, LIMITS.quick, 20),
    };
  }
  out.warnings = [
    ...out.titles.filter((t: string) => t.length > LIMITS.title).map((t: string) => `כותרת ארוכה מ-${LIMITS.title} תווים תיחתך במסך: "${t}"`),
    ...out.descriptions.filter((t: string) => t.length > LIMITS.description).map((t: string) => `תיאור ארוך מ-${LIMITS.description} תווים: "${t}"`),
    ...(!fixed && !out.bodies.length ? ['אין טקסט ראשי - יישאר הקיים'] : []),
  ];
  return out;
}

const SYSTEM = `אתה קופירייטר בכיר למודעות ממומנות בפייסבוק ובאינסטגרם, לעסק קטן בישראל. אתה כותב בעברית טבעית, חמה וברורה.
קיבלת מהאנליסט: הנחיה (brief), למה (why), מדד הצלחה, ולכל מודעה את הטקסטים הנוכחיים שלה ואת הביצועים שלה (לידים, עלות לליד, תורים שנקבעו, עלות לתור) וגם מה עובד ומה לא בקמפיין.
המטרה העליונה: יותר לקוחות שקובעים תור וקונים - לא סתם קליקים או לידים זולים.

כללים:
- לשמור על מה שעובד: אם טקסט / הצעה / ניסוח מביאים תורים בזול - לבנות עליהם, לא להמציא מאפס.
- השורה הראשונה של הטקסט הראשי היא הכי חשובה (רואים רק ~125 תווים לפני "עוד") - שם ההצעה והסיבה לפעול.
- כותרת עד 40 תווים, תיאור עד 30 תווים. טקסט ראשי - עד ~400 תווים, עם שבירות שורה ואימוג'י במידה.
- גיוון: כל טקסט ראשי בזווית אחרת (הצעה / כאב / הוכחה חברתית / דחיפות אמיתית) כדי שמטא תבחן ביניהם.
- מדיניות מטא: לא לפנות לתכונות אישיות של הקורא ("האם אתה סובל מ…", "בגילך…"), לא להבטיח תוצאה רפואית, לא דחיפות מומצאת. מחיר / מבצע רק כפי שמופיעים בטקסטים הקיימים או בהנחיה.
- להשתמש בפרטי המותג (brand) ובטון שלו; טקסטים קבועים (טלפון, כתובת) רק כשמתאים.
- countsFixed = true: המודעה בנויה עם כללי מיקום - להחזיר בדיוק אותו מספר טקסטים ראשיים / כותרות / תיאורים כמו היום, באותו סדר.
- מודעת וואטסאפ (whatsapp = true): גם "wa" - prefill = ההודעה שכבר כתובה ללקוח כשהוא לוחץ (קצרה, בגוף ראשון של הלקוח, כדי לקבוע בדיקה), welcome = הודעת הפתיחה של העסק, quick = עד 3 כפתורים קצרים (עד 20 תווים).
- אם ההנחיה לא נוגעת למודעה מסוימת - להחזיר לה את הטקסטים הנוכחיים בלי שינוי ולכתוב זאת ב-rationale.

החזר JSON בלבד:
{
 "summary": "2-3 משפטים: מה שינית ולמה",
 "testPlan": "איך לבחון: מה להשוות, כמה זמן, מה ייחשב הצלחה",
 "ads": [ { "adId": "...", "bodies": ["..."], "titles": ["..."], "descriptions": ["..."], "wa": { "prefill": "...", "welcome": "...", "quick": ["..."] }, "rationale": "למה הטקסטים האלה, עם המספרים" } ]
}`;

async function readCurrent(token: string, adIds: string[]) {
  const out: any[] = [];
  for (const adId of adIds) {
    const ad = await gget(adId, token, { fields: AD_FIELDS });
    if (!ad.ok) continue;
    const c = ad.data.creative || {};
    if (!c.object_story_spec && !c.asset_feed_spec) continue; // built on a Page post - its text is the post's
    const t = textsOf(c);
    const whatsapp = kindOf(null, [ad.data]) === 'whatsapp';
    out.push({ adId, name: ad.data.name, campaignId: String(ad.data.campaign_id), status: ad.data.status, ...t, bodies: t.bodies.filter(Boolean), titles: t.titles.filter(Boolean), descriptions: t.descriptions.filter(Boolean), whatsapp, wa: whatsapp ? welcomeOf(c) : null });
  }
  return out;
}

async function write(input: any, instruction?: string) {
  const ai = await aiJson(SYSTEM, JSON.stringify({ ...input, extraInstruction: instruction || undefined }), 'סוכן קופירייטר', input.campaign?.name);
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed) throw new Error(ai.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה: ${ai.error}`);
  const byId = new Map<string, any>((Array.isArray(parsed.ads) ? parsed.ads : []).map((a: any) => [String(a?.adId), a]));
  return {
    summary: String(parsed.summary || ''),
    testPlan: String(parsed.testPlan || ''),
    ads: input.ads.map((cur: any) => ({ ...clean(byId.get(cur.adId) || cur, { ...cur, placementRules: cur.countsFixed }), name: cur.name })),
  };
}

export async function startCopywriter(b: any) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const p = await ensureJobs();
  const reportId = Number(b.reportId) || null;
  const report = reportId ? (await p.query(`SELECT * FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [reportId, currentTenant()])).rows[0] : null;
  const rec = report && b.recId ? (report.recommendations || []).find((r: any) => r.id === String(b.recId)) : null;
  const again = await reuseJob('copywriter', reportId, rec?.id || null, b.adIds?.length ? null : String(b.instruction || '').slice(0, 1000) || null, !!b.fresh);
  if (again) return again;
  const campaignId = String(rec?.campaignId || b.campaignId || '').replace(/\D/g, '');
  if (!campaignId) throw new Error('לא נבחר קמפיין');
  const camp = report?.data?.campaigns?.find((c: any) => c.id === campaignId) || null;
  // which ads: the person's choice, else the recommendation's targets that are ads, else the campaign's active ads
  const known = new Set<string>((camp?.ads || []).map((a: any) => a.id));
  let adIds: string[] = (Array.isArray(b.adIds) ? b.adIds : []).map((x: any) => String(x).replace(/\D/g, '')).filter(Boolean);
  if (!adIds.length && rec) adIds = (rec.targetIds || []).filter((x: string) => known.has(x));
  if (!adIds.length && camp) adIds = camp.ads.filter((a: any) => a.status === 'ACTIVE').sort((a: any, z: any) => (z.m30?.spend || 0) - (a.m30?.spend || 0)).map((a: any) => a.id);
  if (!adIds.length) {
    const r = await gget(`${campaignId}/ads`, creds.token, { fields: 'id,effective_status', limit: '50' });
    adIds = (r.data?.data || []).filter((a: any) => a.effective_status === 'ACTIVE').map((a: any) => String(a.id));
  }
  const current = (await readCurrent(creds.token, adIds.slice(0, MAX_ADS))).filter(a => a.campaignId === campaignId);
  if (!current.length) throw new Error('אין מודעות שאפשר לשנות להן טקסט בקמפיין (מודעה שמבוססת על פוסט קיים משנים בפוסט עצמו)');
  const perf = new Map<string, any>((camp?.ads || []).map((a: any) => [a.id, a]));
  const note = report?.report?.campaigns?.find((c: any) => c.campaignId === campaignId) || null;
  const input = {
    brand: await brandForAi().catch(() => null),
    campaign: { id: campaignId, name: camp?.name || '', kpis: camp?.kpis || null },
    analyst: rec ? { title: rec.title, why: rec.why, brief: rec.brief, successMetric: rec.successMetric } : null,
    whatWorks: note?.winners || [], whatDoesnt: note?.losers || [], campaignNotes: note?.notes || [],
    instruction: String(b.instruction || '').slice(0, 1000) || undefined,
    ads: current.map(a => {
      const m = perf.get(a.adId);
      return {
        adId: a.adId, name: a.name, status: a.status, countsFixed: !!a.placementRules, whatsapp: a.whatsapp,
        bodies: a.bodies, titles: a.titles, descriptions: a.descriptions, wa: a.wa,
        media: m?.media || [], last30: m?.m30 || null, crm30: m?.crm30 || null,
      };
    }),
  };
  if (!input.analyst && !input.instruction) throw new Error('צריך הוראה לקופירייטר');
  const output = await write(input);
  const r = await p.query(
    `INSERT INTO mk_agent_jobs (tenant_id, agent, report_id, rec_id, campaign_id, input, output, created_by) VALUES ($1, 'copywriter', $2, $3, $4, $5::jsonb, $6::jsonb, $7) RETURNING id`,
    [currentTenant(), reportId, rec?.id || null, campaignId, JSON.stringify({ ...input, current }), JSON.stringify(output), who()],
  );
  return jobOut((await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1`, [r.rows[0].id])).rows[0]);
}

// Opening the same recommendation / instruction again shows the plan already made (Haim, 2026-12-12 — "I
// planned 5 minutes ago, don't plan again unless I press 'plan again'"): the latest job of this agent for
// that recommendation (or the same free instruction in the last 12h) that wasn't discarded. With `fresh`
// (the screen's "🔄 מחדש") the earlier drafts are discarded and a new job is made.
export async function reuseJob(agent: string, reportId: number | null, recId: string | null, instruction: string | null | undefined, fresh: boolean) {
  const p = await ensureJobs();
  const where = recId && reportId
    ? { sql: `report_id = $3 AND rec_id = $4`, args: [reportId, recId] }
    : instruction ? { sql: `rec_id IS NULL AND input->>'instruction' = $3 AND created_at > now() - interval '12 hours'`, args: [instruction] } : null;
  if (!where) return null;
  if (fresh) {
    await p.query(`UPDATE mk_agent_jobs SET status = 'discarded' WHERE tenant_id = $1 AND agent = $2 AND status = 'draft' AND ${where.sql}`, [currentTenant(), agent, ...where.args]);
    return null;
  }
  const r = await p.query(`SELECT * FROM mk_agent_jobs WHERE tenant_id = $1 AND agent = $2 AND status <> 'discarded' AND ${where.sql} ORDER BY id DESC LIMIT 1`, [currentTenant(), agent, ...where.args]);
  return r.rows[0] ? { ...jobOut(r.rows[0]), reused: true } : null;
}

export function jobOut(r: any) {
  if (!r) return null;
  return {
    id: Number(r.id), agent: r.agent, reportId: r.report_id ? Number(r.report_id) : null, recId: r.rec_id, campaignId: r.campaign_id,
    campaignName: r.input?.campaign?.name || '', status: r.status, createdAt: r.created_at, createdBy: r.created_by,
    appliedAt: r.applied_at, appliedBy: r.applied_by, result: r.result,
    analyst: r.input?.analyst || null, instruction: r.input?.instruction || null,
    current: r.input?.current || [], output: r.output,
    input: { currency: r.input?.currency || null, ilsPerCurrencyUnit: r.input?.ilsPerCurrencyUnit ?? null, weekReview: r.input?.weekReview || null, ads: (r.input?.ads || []).map((a: any) => ({ adId: a.adId, name: a.name, kind: a.kind, placementRules: !!a.placementRules })) },
  };
}

export async function markRec(p: any, reportId: number | null, recId: string | null, jobId: number) {
  if (!reportId || !recId) return;
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    const r = (await c.query(`SELECT recommendations FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [reportId, currentTenant()])).rows[0];
    if (r) {
      const recs = (r.recommendations || []).map((x: any) => x.id === recId ? { ...x, status: 'done', jobId, decidedBy: who(), decidedAt: new Date().toISOString() } : x);
      await c.query(`UPDATE mk_analyst_reports SET recommendations = $2::jsonb WHERE id = $1`, [reportId, JSON.stringify(recs)]);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

export function registerCopywriterRoutes(app: express.Express) {
  app.post('/api/agents/copywriter/start', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try { res.json({ success: true, job: await startCopywriter(req.body || {}) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.get('/api/agents/jobs', async (_req, res) => {
    if (!db()) return res.json({ success: true, jobs: [] });
    try {
      const p = await ensureJobs();
      const rows = (await p.query(`SELECT * FROM mk_agent_jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20`, [currentTenant()])).rows;
      res.json({ success: true, jobs: rows.map(jobOut) });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.get('/api/agents/jobs/:id', async (req, res) => {
    try {
      const p = await ensureJobs();
      const r = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()])).rows[0];
      res.json({ success: !!r, job: jobOut(r), error: r ? undefined : 'לא נמצא' });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // "✍️ כתוב שוב" with an extra instruction - same ads, same input
  app.post('/api/agents/jobs/:id/rewrite', async (req, res) => {
    try {
      const p = await ensureJobs();
      const r = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'copywriter'`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!r) return res.json({ success: false, error: 'לא נמצא' });
      if (r.status !== 'draft') return res.json({ success: false, error: 'כבר הוחל - פתחו משימה חדשה' });
      const { current: _c, ...input } = r.input;
      const output = await write(input, String(req.body?.instruction || '').slice(0, 1000));
      await p.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [r.id, JSON.stringify(output)]);
      res.json({ success: true, job: jobOut({ ...r, output }) });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/jobs/:id/discard', async (req, res) => {
    try {
      const p = await ensureJobs();
      await p.query(`UPDATE mk_agent_jobs SET status = 'discarded' WHERE id = $1 AND tenant_id = $2 AND status = 'draft'`, [Number(req.params.id), currentTenant()]);
      res.json({ success: true });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.post('/api/agents/jobs/:id/apply', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureJobs();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      // claim it once (two taps must not create the ads twice)
      const claim = (await p.query(`UPDATE mk_agent_jobs SET status = 'applying' WHERE id = $1 AND tenant_id = $2 AND agent = 'copywriter' AND status = 'draft' RETURNING *`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!claim) return res.json({ success: false, error: 'המשימה כבר הוחלה או בוטלה' });
      const mode = req.body?.mode === 'replace' ? 'replace' : 'new_ad';
      const curById = new Map<string, any>((claim.input?.current || []).map((a: any) => [String(a.adId), a]));
      const results: any[] = [];
      const sent: Record<string, any> = {};
      for (const raw of (Array.isArray(req.body?.ads) ? req.body.ads : []).slice(0, MAX_ADS)) {
        const cur = curById.get(String(raw?.adId));
        if (!cur) continue; // only the ads this job was written for
        const c = clean(raw, cur);
        sent[cur.adId] = raw;
        const wa = c.wa ? { waPrefill: c.wa.prefill, waWelcome: c.wa.welcome, waQuickReplies: c.wa.quick } : null;
        const r = await editAdsTexts(p, creds, String(claim.campaign_id), [cur.adId], mode, { bodies: c.bodies, titles: c.titles, descriptions: c.descriptions }, wa, '✍️');
        results.push(...r);
      }
      const ok = results.some(r => r.ok);
      const result = { mode, results, sent };
      await p.query(`UPDATE mk_agent_jobs SET status = $2, applied_by = $3, applied_at = now(), result = $4::jsonb WHERE id = $1`, [claim.id, ok ? 'applied' : 'draft', who(), JSON.stringify(result)]);
      if (ok) await markRec(p, claim.report_id ? Number(claim.report_id) : null, claim.rec_id, Number(claim.id));
      res.json({ success: ok, results, mode, error: ok ? undefined : results.map(r => r.error).filter(Boolean).join(' · ') || 'לא נבחרו מודעות' });
    } catch (e: any) {
      res.json({ success: false, error: e?.message || 'שגיאה' });
    }
  });
  // 🔁 the ads whose texts didn't go in, again (the texts the person approved, else the agent's)
  app.post('/api/agents/jobs/:id/retry-failed-texts', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureJobs();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const claim = (await p.query(`UPDATE mk_agent_jobs SET status = 'applying' WHERE id = $1 AND tenant_id = $2 AND agent = 'copywriter' AND status = 'applied' RETURNING *`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!claim) return res.json({ success: false, error: 'המשימה לא במצב שאפשר לנסות שוב' });
      const prev: any[] = claim.result?.results || [];
      const mode = claim.result?.mode === 'replace' ? 'replace' : 'new_ad';
      const curById = new Map<string, any>((claim.input?.current || []).map((a: any) => [String(a.adId), a]));
      const outById = new Map<string, any>((claim.output?.ads || []).map((a: any) => [String(a.adId), a]));
      const again: any[] = [];
      for (const f of prev.filter(r => !r.ok)) {
        const cur = curById.get(String(f.adId));
        const raw = claim.result?.sent?.[String(f.adId)] || outById.get(String(f.adId));
        if (!cur || !raw) { again.push({ ...f, error: 'הטקסטים של המודעה לא נמצאו' }); continue; }
        const c = clean(raw, cur);
        const wa = c.wa ? { waPrefill: c.wa.prefill, waWelcome: c.wa.welcome, waQuickReplies: c.wa.quick } : null;
        again.push(...await editAdsTexts(p, creds, String(claim.campaign_id), [cur.adId], mode, { bodies: c.bodies, titles: c.titles, descriptions: c.descriptions }, wa, '✍️'));
      }
      const results = [...prev.filter(r => r.ok), ...again];
      await p.query(`UPDATE mk_agent_jobs SET status = 'applied', result = $2::jsonb WHERE id = $1`, [claim.id, JSON.stringify({ ...(claim.result || {}), results })]);
      res.json({ success: again.some(r => r.ok), results, error: again.some(r => r.ok) ? undefined : again.map(r => r.error).filter(Boolean)[0] || 'אין מה לנסות שוב' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

}
