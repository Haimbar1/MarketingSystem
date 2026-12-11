// 🧭 The campaign planner agent (Haim, 2026-12-11 — the third of the agents that carry out the analyst's
// suggestions: "campaign planning in Facebook and Instagram").
//
//  1. START  POST /api/agents/planner/start { reportId, recId? | instruction }
//     Reads the analyst report (every campaign: KPIs from the CRM, ad sets with their audiences, places,
//     age, optimisation goal, value rules, their results, placements, age × gender, regions, the CRM's
//     cities) and the account's campaigns that can be copied (the builder's bases). The AI writes a PLAN:
//     the structure it suggests (what to keep / stop / where the money goes), up to 3 NEW campaigns, each
//     an instruction for the campaign builder + the base campaign to copy settings from + a budget, and
//     changes to existing campaigns as advice (carried out from "🔧 ניתוח והצעות", which checks and
//     executes with approval). Checked in code: a base must be a real campaign of the account, a budget
//     a number, ≤3 new campaigns. Stored as a job in mk_agent_jobs (agent campaign_planner).
//  2. DRAFT  POST /api/agents/jobs/:id/plans/:pid/draft { instruction?, baseCampaignId? }
//     = the builder's own createDraft (the same draft as "✨ קמפיין חדש מהוראה": places matched to Meta,
//     texts, audience…), kept on the plan item (draftId) and opened in the builder for editing and
//     "אשר והעלה" — uploaded PAUSED there. Once per plan item. The recommendation is marked done.
// Nothing is written to Meta by this agent.
import express from 'express';
import { db } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { parseJson } from './campaignOptimizer.js';
import { createDraft, listBases, KIND_HE } from './campaignBuilder.js';
import { ensureJobs, jobOut, markRec } from './copywriter.js';
import { aiJson } from './ai.js';
import { brandForAi } from './brand.js';

const who = () => currentUser()?.email || 'unknown';
const MAX_NEW = 3;

const SYSTEM = `אתה מתכנן קמפיינים ממומנים בכיר (פייסבוק ואינסטגרם) לעסק קטן בישראל. אתה מקבל את הניתוח של האנליסט ואת כל נתוני החשבון, ומכין תוכנית מעשית.
המטרה העליונה: יותר לקוחות שקובעים תור וקונים בעלות נמוכה - לא לידים זולים.

מה קיבלת:
- analyst: ההצעה של האנליסט שאתה מבצע (title, why, brief, successMetric), או instruction חופשית מבעל העסק.
- summary: סיכום האנליסט.
- campaigns: לכל קמפיין - kpis (חושבו בקוד, לא לחשב מחדש: crm = לידים / תורים / רוכשים של הקמפיין ב-CRM מול ההוצאה שלו, costPerBookedIls = עלות לתור, bookRate, roas; maturity: early = מוקדם לרכישות, partial = עוד מבשיל, mature = אמיתי), notes / winners / losers של האנליסט, adsets (הקהל: גיל, מגדר, מקומות ורדיוס, קהלים מותאמים, תחומי עניין, Advantage+, מטרת אופטימיזציה, תקציב, כללי ערך, תוצאות, crm לפי סט), מיקומים, גיל × מגדר, אזורים, ערי הלידים ב-CRM.
- bases: הקמפיינים בחשבון שאפשר להעתיק מהם הגדרות (id, name, kind = לאן המודעה מובילה, לידים והוצאה ב-30 יום).
- brand: המותג.

איך נבנה קמפיין חדש: בונה הקמפיינים מעתיק את ההגדרות של הסט הטוב ביותר של קמפיין בסיס (מטרה, טופס לידים / וואטסאפ, מיקומים, כללי ערך, קהלים מותאמים, תחומי עניין, הצעת מחיר) ואת המודעות החיות שלו, ומשנה רק: מקומות ורדיוס, גיל, מגדר, Advantage+, תקציב יומי, טקסטים, ואפשר להפוך לקמפיין וואטסאפ. לכן:
- baseCampaignId חייב להיות אחד מ-bases - הקמפיין שההגדרות שלו הכי קרובות למה שאתה רוצה ושמביא תורים.
- instruction = הוראה בעברית לבונה, ברורה ומלאה: שם, מקומות + רדיוס, גיל, מגדר, תקציב יומי בש"ח, ההצעה והזווית של הטקסטים, ואם וואטסאפ - "קמפיין וואטסאפ". לא לבקש דברים שהבונה לא יודע לעשות (קהל דומה חדש, שינוי מטרת אופטימיזציה, מיקומים חדשים) - אלה הולכים ל-changes כהערה.
- שינויים בקמפיינים קיימים (עצירה, תקציב, גיל, מיקומים) - ב-changes, כהמלצה; הם מבוצעים ממסך "ניתוח והצעות" באישור.

כללים:
- לבנות על מה שעובד (קהל / מודעה / הצעה שמביאים תורים זולים) - לצטט את המספרים.
- לא לפצל תקציב קטן לקמפיינים רבים: כל סט צריך מספיק תקציב לצאת מלמידה (בערך 50 תוצאות בשבוע) - אם אין, עדיף פחות קמפיינים.
- קמפיין חדש רק כשיש לו סיבה ברורה (קהל / אזור / הצעה / סוג אחר שכדאי לבדוק). אם המבנה הנוכחי נכון - לומר את זה ולא להמציא קמפיינים.
- תקציבים בש"ח ליום. לא להגדיל את ההוצאה הכוללת ביותר מ-30% בלי לומר זאת במפורש.
- כל דבר עם המספרים שעליהם הוא נשען (₪).
- לא לסמוך על פחות מ-3 לידים / הוצאה קטנה.

החזר JSON בלבד, בעברית:
{
 "summary": "3-5 משפטים: מה התוכנית ולמה",
 "structure": ["איך החשבון צריך להיראות אחרי התוכנית - שורה לכל קמפיין / סט: מה נשאר, מה נעצר, כמה תקציב"],
 "budget": { "nowDailyIls": 0, "afterDailyIls": 0, "note": "..." },
 "newCampaigns": [ { "title": "קצר", "why": "למה, עם המספרים", "baseCampaignId": "...", "dailyBudgetIls": 0, "instruction": "ההוראה המלאה לבונה", "successMetric": "איך נדע שזה עבד", "testDays": 7 } ] (0-3),
 "changes": [ { "campaignId": "...", "targetName": "שם הקמפיין / הסט / המודעה", "what": "מה לשנות", "why": "למה, עם המספרים" } ],
 "testPlan": "איך נבדוק את התוכנית: כמה זמן, מה להשוות, מתי מחליטים"
}`;

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: any, n: number) => String(v ?? '').trim().slice(0, n);

// keep the AI's plan inside what the builder can do
export function cleanPlan(raw: any, bases: { id: string; name: string }[], fallbackBase: string | null) {
  const ids = new Set(bases.map(b => b.id));
  const nameOf = (id: string) => bases.find(b => b.id === id)?.name || '';
  const newCampaigns = (Array.isArray(raw?.newCampaigns) ? raw.newCampaigns : []).slice(0, MAX_NEW).map((n: any, i: number) => {
    let base = String(n?.baseCampaignId || '').replace(/\D/g, '');
    const warnings: string[] = [];
    if (!ids.has(base)) { if (base) warnings.push('קמפיין הבסיס שהוצע לא נמצא בחשבון - נבחר הקמפיין עם הכי הרבה לידים'); base = fallbackBase || ''; }
    const budget = num(n?.dailyBudgetIls);
    return {
      id: `n${i + 1}`,
      title: str(n?.title, 120) || `קמפיין חדש ${i + 1}`,
      why: str(n?.why, 1200),
      baseCampaignId: base, baseName: nameOf(base),
      dailyBudgetIls: budget && budget > 0 ? Math.round(budget) : null,
      instruction: str(n?.instruction, 2000),
      successMetric: str(n?.successMetric, 400),
      testDays: Math.min(30, Math.max(3, Math.round(num(n?.testDays) || 7))),
      warnings,
      draftId: null as number | null,
    };
  }).filter((n: any) => n.instruction && n.baseCampaignId);
  const changes = (Array.isArray(raw?.changes) ? raw.changes : []).slice(0, 12).map((c: any) => ({
    campaignId: String(c?.campaignId || '').replace(/\D/g, '') || null, targetName: str(c?.targetName, 200), what: str(c?.what, 600), why: str(c?.why, 800),
  })).filter((c: any) => c.what);
  return {
    summary: str(raw?.summary, 2000),
    structure: (Array.isArray(raw?.structure) ? raw.structure : []).map((s: any) => str(s, 400)).filter(Boolean).slice(0, 12),
    budget: raw?.budget ? { nowDailyIls: num(raw.budget.nowDailyIls), afterDailyIls: num(raw.budget.afterDailyIls), note: str(raw.budget.note, 600) } : null,
    newCampaigns, changes,
    testPlan: str(raw?.testPlan, 1200),
  };
}

function campaignsForAi(report: any) {
  const notes = new Map<string, any>((report?.report?.campaigns || []).map((c: any) => [String(c.campaignId), c]));
  return (report?.data?.campaigns || []).map((c: any) => {
    const n = notes.get(c.id);
    return {
      id: c.id, name: c.name, status: c.status, objective: c.objective, dailyBudget: c.dailyBudget, kpis: c.kpis,
      analystNotes: n?.notes || [], winners: n?.winners || [], losers: n?.losers || [],
      adsets: c.forAi?.adsets || [],
      ads: (c.ads || []).map((a: any) => ({ id: a.id, adsetId: a.adsetId, name: a.name, status: a.status, kind: a.kind, firstText: (a.bodies?.[0] || '').slice(0, 200), media: a.media, last30: a.m30, crm30: a.crm30 })),
      placementsLast30: c.forAi?.placementsLast30, ageGenderLast60: c.forAi?.ageGenderLast60, regionsLast60: c.forAi?.regionsLast60, crmLeadsByCityLast60: c.forAi?.crmLeadsByCityLast60,
      valueRuleSetsInAccount: c.forAi?.valueRuleSetsInAccount,
    };
  });
}

async function plan(input: any, bases: any[], extra?: string) {
  const ai = await aiJson(SYSTEM, JSON.stringify({ ...input, extraInstruction: extra || undefined }), 'סוכן תכנון קמפיין', input.analyst?.title || input.instruction?.slice(0, 80));
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed) throw new Error(ai.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה: ${ai.error}`);
  return cleanPlan(parsed, bases, bases[0]?.id || null);
}

export async function startPlanner(b: any) {
  const p = await ensureJobs();
  const reportId = Number(b.reportId) || null;
  const report = reportId
    ? (await p.query(`SELECT * FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [reportId, currentTenant()])).rows[0]
    : (await p.query(`SELECT * FROM mk_analyst_reports WHERE tenant_id = $1 AND status = 'done' ORDER BY created_at DESC LIMIT 1`, [currentTenant()])).rows[0];
  if (!report) throw new Error('צריך קודם ניתוח של האנליסט ("נתח עכשיו")');
  const rec = b.recId ? (report.recommendations || []).find((r: any) => r.id === String(b.recId)) : null;
  const instruction = str(b.instruction, 1500) || undefined;
  if (!rec && !instruction) throw new Error('צריך הוראה לסוכן התכנון');
  const bl = await listBases();
  if (!bl?.success) throw new Error(bl?.error || 'לא הצלחנו לקרוא את הקמפיינים בחשבון');
  const bases = (bl.campaigns || []).slice(0, 25).map((c: any) => ({ id: c.id, name: c.name, status: c.status, kind: KIND_HE[c.kind as keyof typeof KIND_HE] || c.kind, leads30: c.leads30, spend30: Math.round(c.spend30 || 0) }));
  const input = {
    today: new Date().toISOString().slice(0, 10),
    brand: await brandForAi().catch(() => null),
    analyst: rec ? { title: rec.title, why: rec.why, brief: rec.brief, successMetric: rec.successMetric, campaignId: rec.campaignId } : null,
    instruction,
    summary: report.report?.summary || '',
    currency: report.data?.currency, ilsPerCurrencyUnit: report.data?.ilsRate,
    campaigns: campaignsForAi(report),
    bases,
  };
  const output = await plan(input, bases);
  const campaignId = String(rec?.campaignId || '').replace(/\D/g, '') || null;
  const r = await p.query(
    `INSERT INTO mk_agent_jobs (tenant_id, agent, report_id, rec_id, campaign_id, input, output, created_by) VALUES ($1, 'campaign_planner', $2, $3, $4, $5::jsonb, $6::jsonb, $7) RETURNING id`,
    [currentTenant(), Number(report.id), rec?.id || null, campaignId, JSON.stringify(input), JSON.stringify(output), who()],
  );
  return jobOut((await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1`, [r.rows[0].id])).rows[0]);
}

export function registerPlannerRoutes(app: express.Express) {
  app.post('/api/agents/planner/start', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try { res.json({ success: true, job: await startPlanner(req.body || {}) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // "🔁 תכנן שוב" with an extra instruction - only while no draft was built from it
  app.post('/api/agents/jobs/:id/replan', async (req, res) => {
    try {
      const p = await ensureJobs();
      const r = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'campaign_planner'`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!r) return res.json({ success: false, error: 'לא נמצא' });
      if (r.status !== 'draft' || (r.output?.newCampaigns || []).some((n: any) => n.draftId)) return res.json({ success: false, error: 'כבר נבנתה טיוטה מהתוכנית - פתחו תוכנית חדשה' });
      const output = await plan(r.input, r.input.bases || [], str(req.body?.instruction, 1000));
      await p.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [r.id, JSON.stringify(output)]);
      res.json({ success: true, job: jobOut({ ...r, output }) });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // build one plan item as a draft in the campaign builder (nothing goes to Meta yet)
  app.post('/api/agents/jobs/:id/plans/:pid/draft', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    const p = await ensureJobs();
    const id = Number(req.params.id), pid = String(req.params.pid);
    // claim the item (two taps must not make two drafts)
    const c = await p.connect();
    let job: any;
    try {
      await c.query('BEGIN');
      job = (await c.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'campaign_planner' FOR UPDATE`, [id, currentTenant()])).rows[0];
      const item = job?.output?.newCampaigns?.find((n: any) => n.id === pid);
      if (!job || !item) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'לא נמצא' }); }
      if (job.status === 'discarded') { await c.query('ROLLBACK'); return res.json({ success: false, error: 'התוכנית בוטלה' }); }
      if (item.draftId) { await c.query('ROLLBACK'); return res.json({ success: true, draftId: item.draftId, existing: true }); }
      if (item.building && Date.now() - Date.parse(item.building) < 120000) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'הטיוטה כבר נבנית - חכו רגע' }); }
      item.building = new Date().toISOString();
      await c.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [id, JSON.stringify(job.output)]);
      await c.query('COMMIT');
    } catch (e: any) { await c.query('ROLLBACK').catch(() => {}); c.release(); return res.json({ success: false, error: e?.message }); }
    c.release();

    const item = job.output.newCampaigns.find((n: any) => n.id === pid);
    const instruction = str(req.body?.instruction, 2000) || item.instruction;
    const baseCampaignId = String(req.body?.baseCampaignId || item.baseCampaignId).replace(/\D/g, '');
    const budgetLine = item.dailyBudgetIls && !/תקציב/.test(instruction) ? `\nתקציב יומי: ${item.dailyBudgetIls} ש"ח.` : '';
    const d = await createDraft({ instruction: instruction + budgetLine, baseCampaignId }).catch((e: any) => ({ success: false, error: e?.message }));
    // write the outcome back on the item
    const cur = (await p.query(`SELECT output FROM mk_agent_jobs WHERE id = $1`, [id])).rows[0]?.output || job.output;
    for (const n of cur.newCampaigns || []) if (n.id === pid) {
      delete n.building;
      if (d?.success) { n.draftId = d.id; n.instruction = instruction; n.baseCampaignId = baseCampaignId; } else n.lastError = d?.error || 'שגיאה';
    }
    await p.query(`UPDATE mk_agent_jobs SET output = $2::jsonb${d?.success ? `, status = 'applied', applied_by = $3, applied_at = now()` : ''} WHERE id = $1`, d?.success ? [id, JSON.stringify(cur), who()] : [id, JSON.stringify(cur)]);
    if (d?.success) await markRec(p, job.report_id ? Number(job.report_id) : null, job.rec_id, id);
    res.json(d?.success ? { success: true, draftId: d.id, problems: d.problems, unmatchedPlaces: d.unmatchedPlaces } : { success: false, error: d?.error || 'בניית הטיוטה נכשלה' });
  });
}
