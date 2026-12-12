// 🔍 "What made that week good — and bring it back" (Haim, 2026-12-12: "pick a good week on the chart, find
// out what caused it and change the campaign to its settings in that week").
//
//  POST /api/analyst/week-review { since, until, campaignId?, weeks? }
//  Reads, for the chosen week and for the last 14 days: Meta's results per ad (which campaign / ad set /
//  ad got the money and the leads), by age × gender, by placement and by region; the ad account's ACTIVITY
//  LOG from the start of that week until today (every budget / audience / status / ad change, with the old
//  and new value — the only record Meta keeps of past settings); the current settings of the campaigns
//  involved; and the CRM's weekly numbers the chart shows (sent by the screen). The AI explains what ran
//  then, what changed since, the likely causes, the caveats (season, audience fatigue — going back doesn't
//  promise the same week), and turns it into changes in the planner's vocabulary (re-activate an ad that
//  ran then, a budget / age / gender / places back to that week's value, value rules) + at most one new
//  campaign copied from that week's campaign when what ran is gone. Stored as a campaign-planner job, so
//  the planner screen shows it and "✅ בצע" carries each change out with the usual checks (re-read,
//  ±50% budget, never the last active ad / ad set), logged and undoable. Nothing changes without a tap.
import express from 'express';
import { db } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { adsCredsForCurrentBusiness, readEdge } from './metaAdsSnapshot.js';
import { gget, metrics, targetingSummary, parseJson, israelToday, shiftDay, ilsPerUnit } from './campaignOptimizer.js';
import { aiJson } from './ai.js';
import { brandForAi } from './brand.js';
import { listBases, KIND_HE } from './campaignBuilder.js';
import { cleanPlan } from './campaignPlanner.js';
import { ensureJobs, jobOut } from './copywriter.js';

const who = () => currentUser()?.email || 'unknown';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const digits = (v: any) => String(v ?? '').replace(/\D/g, '');

const SYSTEM = `אתה מנהל קמפיינים בכיר של Meta (פייסבוק ואינסטגרם) לעסק קטן בישראל. בעל העסק בחר בגרף שבוע שהיה טוב, ורוצה לדעת מה גרם לו ולהחזיר את הקמפיין להגדרות של אותו שבוע.
המטרה העליונה: תורים ורכישות בעלות נמוכה, לא לידים זולים.

מה קיבלת:
- week: השבוע שנבחר (since / until). now: 14 הימים האחרונים, להשוואה.
- crmWeeks: המספרים מה-CRM לכל שבוע (לידים, תורים, רוכשים, הכנסה, הוצאה בש"ח) - כמו בגרף; maturity: early / partial = רכישות עוד מגיעות.
- metaByAd.week / metaByAd.now: לכל מודעה (עם הקמפיין והסט): הוצאה במטבע החשבון, חשיפות, תדירות, CTR, CPM, לידים, עלות לליד.
- ageGender / placements / regions: week מול now.
- activityLog: כל השינויים בחשבון מתחילת אותו שבוע ועד היום (event_time, event_type, האובייקט, extra_data עם old_value / new_value) - זה המקור היחיד להגדרות שהיו אז.
- current: ההגדרות היום - קמפיינים (סטטוס, תקציב), סטים (סטטוס, תקציב, קהל: גיל, מגדר, מקומות, Advantage+, כללי ערך), מודעות (סטטוס).
- bases: קמפיינים שאפשר להעתיק מהם הגדרות לקמפיין חדש.

מה לעשות:
1. then: מה רץ באותו שבוע - איזה קמפיינים / סטים / מודעות קיבלו את הכסף והביאו את הלידים, איזה קהל, מיקומי מודעה, תקציב. עם מספרים.
2. sinceThen: מה השתנה מאז, לפי activityLog ולפי ההשוואה (מודעות שנעצרו / נמחקו / חדשות, שינויי תקציב, קהל, מיקומים) - עם תאריכים.
3. why: הסיבות הסבירות לשבוע הטוב, מהחזקה לחלשה, ומה הביטחון שלך בכל אחת. לומר בכנות כשזה כנראה עונה / חג / מבצע / קהל שעוד לא התעייף - דברים שחזרה להגדרות לא תחזיר.
4. changes: מה לשנות כדי לחזור להגדרות של אז, כל שינוי עם action מהרשימה ומזהים אמיתיים בלבד:
   activate_ad / pause_ad, activate_adset / pause_adset, activate_campaign / pause_campaign (targetId), set_adset_daily_budget { dailyBudget } / set_campaign_daily_budget { dailyBudget } - במטבע החשבון, עד ±50% מהקיים בבת אחת (אם הפער גדול - לחזור בשלבים ולומר), set_adset_age { ageMin, ageMax }, set_adset_genders { genders: "all" | "female" | "male" }, set_adset_advantage_audience { enabled: false | true } (הרחבת קהל Advantage+: false = לנעול על הגיל / הקהל שהוגדרו; true דורש גיל מינימום עד 25), remove_audience_network (להוריד את מיקומי Audience Network מהסט), set_adset_places { places: [{ name: "יישוב בעברית", radiusKm }] }, apply_value_rule_set { valueRuleSetId },
   ad_texts { instruction } / ad_media { instruction } - כשהמודעה של אז לא קיימת יותר ורוצים טקסט / תמונה כמו שלה (targetIds = מודעות קיימות לשנות),
   manual - כל דבר אחר (מיקומי מודעה, מטרת אופטימיזציה, קהל מותאם) - הסבר איך לעשות.
   מודעה שנמחקה / הועברה לארכיון אי אפשר להפעיל שוב - אז ad_texts / ad_media או קמפיין חדש.
5. newCampaigns: עדיף תמיד לשנות את הקיים (גם סט שהשתנה - לשנות אותו בחזרה, לא לשכפל). רק אם מה שרץ אז לא קיים יותר בכלל ואין סט / קמפיין שאפשר לשנות - קמפיין אחד לכל היותר, baseCampaignId מ-bases (רצוי הקמפיין של אותו שבוע), instruction מלאה לבונה.
6. testPlan: כמה זמן לחכות ומה להשוות כדי לדעת אם החזרה עבדה.
לא לסמוך על מעט נתונים (פחות מ-3 לידים). ₪ בטקסטים.

החזר JSON בלבד, בעברית:
{
 "summary": "3-5 משפטים: מה עשה את השבוע הזה טוב ומה מציעים",
 "then": ["..."], "sinceThen": ["..."], "why": [{ "cause": "...", "confidence": "high" | "medium" | "low" }], "caveats": ["..."],
 "structure": ["איך הקמפיין ייראה אחרי החזרה"],
 "budget": { "nowDailyIls": 0, "afterDailyIls": 0, "note": "..." },
 "newCampaigns": [ { "title": "...", "why": "...", "baseCampaignId": "...", "dailyBudgetIls": 0, "instruction": "...", "successMetric": "...", "testDays": 7 } ],
 "changes": [ { "action": "...", "campaignId": "...", "targetId": "...", "targetIds": ["..."], "targetName": "...", "params": { }, "what": "מה לשנות, במילים", "why": "למה - מה היה אז ומה היום" } ],
 "testPlan": "..."
}`;

// Two AI steps, each its own request (Haim, 2026-12-12 — the one big call ran past 60s): 1. EXPLAIN = then /
// sinceThen / why / caveats / summary; 2. CHANGES = the changes and testPlan, from the explanation, the current
// settings and the settings changes of the activity log. Both get a trimmed input (trimForAi).
const SYSTEM_EXPLAIN = SYSTEM.split('\n4. changes')[0] + `
המשימה עכשיו: רק ההסבר (סעיפים 1-3 ו-caveats). שינויים יבואו בשלב הבא.
החזר JSON בלבד, בעברית:
אם קיבלת recheck - זו בדיקה חוזרת: בעל העסק כבר ביצע שינויים כדי לחזור לשבוע ההוא (recheck.changesMadeSince, undone = בוטל). להשוות את ההגדרות של אז להגדרות של היום (current), ולומר במפורש מה כבר חזר להיות כמו אז ומה עדיין שונה. השינויים שבוצעו הם החזרה עצמה - לא לייחס להם את הירידה ולא להציע לבטל אותם. התוצאות של "היום" (14 הימים האחרונים) עוד לא משקפות שינוי שנעשה לפני יום-יומיים - לומר את זה.
{ "summary": "2-3 משפטים קצרים: מה עשה את השבוע הזה טוב (בבדיקה חוזרת: מה כבר חזר ומה עדיין שונה)", "then": ["..."], "sinceThen": ["..."], "why": [{ "cause": "...", "confidence": "high" | "medium" | "low" }], "caveats": ["..."],
  "compare": [ { "area": "תקציב" | "גיל" | "מגדר" | "מיקום" | "מיקומי מודעה" | "כללי ערך" | "קהל" | "מודעה" | "סטטוס" | "אחר", "item": "על מה (שם הקמפיין / הסט / המודעה, קצר)", "then": "הערך אז, קצר מאוד (למשל 28$ ליום, 45-65, פעילה)", "now": "הערך היום, קצר מאוד", "state": "same" | "different" | "unknown" } ] (4-10: ההגדרות החשובות שהשפיעו על השבוע ההוא, כל אחת אז מול היום לפי current ויומן הפעילות; same = היום כמו אז) }`;
const SYSTEM_CHANGES = SYSTEM + `

המשימה עכשיו: השלב השני. explanation = ההסבר שכבר כתבת (then / sinceThen / why) - לא לכתוב אותו שוב; לבנות ממנו את changes, newCampaigns, structure, budget, testPlan ו-summary קצר של מה מציעים. החזר את ה-JSON בלי then / sinceThen / why / caveats.
איך לבנות את changes (Haim: "הבנתי את המסקנות אבל הביצוע היה רק להפעיל קמפיין שמופעל"):
- לעבור על כל פריט ב-sinceThen ועל כל סיבה ב-why, ולכל אחד שאפשר להחזיר - שינוי ממשי על הקמפיין / הסט / המודעה הקיימים שמחזיר את מה שהיה אז: תקציב יומי חזרה לסכום של אז (settingsChanges נותן old_value), כללי ערך למיקומים חזרה (apply_value_rule_set עם מזהה מ-valueRuleSets), גיל / מגדר / מקומות ורדיוס / הרחבת Advantage+ / Audience Network כמו אז, הפעלה מחדש של מודעה שרצה אז ונעצרה (אם לא נמחקה), עצירה של מה שנוסף מאז ומושך את הכסף בלי תורים.
- לעולם לא שינוי שמשאיר מצב קיים: לא "לוודא שהקמפיין נשאר כבוי", לא להפעיל משהו שכבר פעיל (current.status = ACTIVE) ולא לעצור משהו שכבר עצור. שינוי סטטוס רק כשהוא באמת משנה.
- what = "היה אז X → היום Y → לשנות ל-Z". why = הסיבה מ-explanation עם המספרים.
- מה שאי אפשר להחזיר בשינוי (עונה, חג, עייפות קהל, מודעה שנמחקה בלי תחליף) - לא כשינוי סטטוס; ad_texts / ad_media למודעה דומה, או manual עם הסבר.
- זה שחזור, לא יצירה: אין ad_texts / ad_media ואין "לקופירייטר / לסוכן הקריאייטיב". weekAds = כל מודעה שרצה בשבוע ההוא: הסטטוס היום, הקריאייטיב היום (currentCreative) והקריאייטיבים הקודמים שלה (previousCreatives - כל אחד עם תאריך יצירה; זה שנוצר לפני סוף השבוע ההוא ושונה מהיום = מה שרץ אז):
  restore_ad_creative { creativeId } (targetId = המודעה) - כשהמודעה נערכה מאז (טקסט / תמונה / סרטון) ויש לה קריאייטיב של אז: מחזיר אותה בדיוק למה שהיה,
  recreate_ad (targetId = המודעה של אז) - כשהמודעה נמחקה / בארכיון: מודעה חדשה באותו סט מהקריאייטיב שלה (מושהית),
  activate_ad - כשהיא רק עצורה.
  אם המודעה נערכה ואין previousCreatives מתאים - manual עם הטקסט / המדיה של אז מיומן הפעילות, כדי להחזיר ידנית.
  currentCreative.sameAsThen = true → המודעה רצה היום עם אותו קריאייטיב כמו אז: הטקסט והמדיה לא הוחלפו (עריכות ביומן היו בהגדרות אחרות), ואין מה לשחזר בה - לא restore_ad_creative, ולא לייחס את הירידה לעריכת הקריאייטיב. creativeId חייב להיות מ-previousCreatives בלבד, לעולם לא currentCreative.
- בבדיקה חוזרת (recheck): שינויים רק למה שעדיין שונה מאז; מה שכבר חזר - לא להציע שוב. אם הכל כבר חזר - changes ריק, ו-summary אומר שהכל כמו בשבוע ההוא ומתי לבדוק שוב את התוצאות (בדרך כלל אחרי 5-7 ימים).
- בדרך כלל 3-8 שינויים. אם באמת אין מה להחזיר - changes ריק ולומר את זה ב-summary.`;

// the data the AI gets, trimmed (an old job's stored input too)
function trimForAi(ai: any) {
  const top = (a: any[], n: number) => (Array.isArray(a) ? a.slice(0, n) : a);
  const both = (x: any, n: number) => (x ? { week: top(x.week, n), now: top(x.now, n) } : x);
  return {
    ...ai,
    metaByAd: both(ai.metaByAd, 25), ageGender: both(ai.ageGender, 14), placements: both(ai.placements, 12), regions: both(ai.regions, 12),
    activityLog: (ai.activityLog || []).slice(0, 150).map((e: any) => ({ ...e, data: String(e.data || '').slice(0, 220) })),
    current: (ai.current || []).map((c: any) => ({ ...c, ads: (c.ads || []).filter((a: any) => !/ARCHIVED|DELETED/.test(a.status || '')).slice(0, 40) })),
    bases: top(ai.bases, 15),
  };
}
// each ad that ran in the good week: today's status / creative and its earlier creatives (Meta keeps every
// creative; an edit in Ads Manager makes a new one) — what restore_ad_creative swaps back
async function weekAdsState(data: any, until: string) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) return [];
  const ads = [...new Map((data.metaByAd?.week || []).map((a: any) => [a.adId, a])).values()].slice(0, 12) as any[];
  if (!ads.length) return [];
  const cur = await gget('', creds.token, { ids: ads.map(a => a.adId).join(','), fields: 'id,name,effective_status,creative{id,name,created_time}' });
  const end = `${until}T23:59:59`;
  return Promise.all(ads.map(async a => {
    const d = cur.data?.[a.adId] || {};
    const list = await gget(`${a.adId}/adcreatives`, creds.token, { fields: 'id,name,created_time', limit: '25' });
    // the log's old values may name the earlier creative too
    const fromLog = (data.activityLog || []).filter((e: any) => String(e.object || '').includes(a.adId))
      .flatMap((e: any) => [...String(e.data || '').matchAll(/old[^}]*?(\d{12,})/g)].map(m => m[1]));
    const prev = new Map<string, any>();
    for (const c of list.data?.data || []) if (String(c.id) !== String(d.creative?.id)) prev.set(String(c.id), { id: String(c.id), name: c.name, created: c.created_time, ranThen: String(c.created_time || '') <= end });
    for (const id of fromLog) if (id !== String(d.creative?.id) && !prev.has(id)) prev.set(id, { id, from: 'activity log' });
    return {
      adId: a.adId, name: d.name || a.ad, adsetId: a.adsetId, campaignId: a.campaignId, statusToday: d.effective_status || 'לא נמצאה (נמחקה?)',
      currentCreative: d.creative ? { id: String(d.creative.id), created: d.creative.created_time, sameAsThen: String(d.creative.created_time || '') <= end } : null,
      previousCreatives: [...prev.values()].slice(0, 6), weekSpend: a.spend, weekLeads: a.leads,
    };
  }));
}

// only the settings changes of the log (budget, audience, placements, status) for the second step
const SETTING_RE = /budget|target|audience|placement|status|age|gender|location|bid|rule|תקציב|קהל|מיקום|סטטוס|גיל|מגדר|הצע/i;

const INS = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,frequency,clicks,ctr,cpm,actions';

async function insights(path: string, token: string, range: { since: string; until: string }, extra: Record<string, string>) {
  const r = await readEdge(path, token, (extra.fields || INS).split(','), { time_range: JSON.stringify(range), limit: '200', ...extra, fields: '' });
  return r.ok ? r.data : [];
}

function byBreakdown(rows: any[], keys: string[]) {
  return rows.map(r => ({ ...Object.fromEntries(keys.map(k => [k, r[k]])), ...metrics(r) })).filter(r => r.spend > 0).sort((a: any, b: any) => b.spend - a.spend).slice(0, 25);
}

function adRows(rows: any[]) {
  return rows.map(r => ({ campaignId: String(r.campaign_id), campaign: r.campaign_name, adsetId: String(r.adset_id), adset: r.adset_name, adId: String(r.ad_id), ad: r.ad_name, ...metrics(r) }))
    .filter(r => r.spend > 0).sort((a, b) => b.spend - a.spend).slice(0, 40);
}

// a slow read must not take the whole request with it: give up on it and go on without
const within = <T,>(pr: Promise<T>, ms: number, fallback: T) => Promise.race([pr.catch(() => fallback), new Promise<T>(r => setTimeout(() => r(fallback), ms))]);

// two requests, each inside Vercel's 60s (Haim, 2026-12-12 — the week check answered "שגיאת רשת"):
//  1. POST /api/analyst/week-review      — reads Meta (≤35s for the slow parts), stores the job, no AI;
//  2. POST /api/analyst/week-review/:id/think — the AI, with a deadline; can be retried on the same data.
export async function startWeekReview(b: any) {
  const since = String(b?.since || ''), until = String(b?.until || '');
  if (!DAY.test(since) || !DAY.test(until) || since > until) throw new Error('שבוע לא תקין');
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const campaignId = digits(b?.campaignId) || null;
  // the same week checked in the last 12h → that check (Haim: don't plan again unless asked)
  {
    const p0 = await ensureJobs();
    const cond = `tenant_id = $1 AND agent = 'campaign_planner' AND input->'weekReview'->>'since' = $2 AND input->'weekReview'->>'until' = $3 AND COALESCE(input->'weekReview'->>'campaignId', '') = $4 AND created_at > now() - interval '12 hours'`;
    const args = [currentTenant(), since, until, campaignId || ''];
    if (b?.recheck) { /* a check after the changes were made — a new job, the old one stays (what was done) */ }
    else if (b?.fresh) await p0.query(`UPDATE mk_agent_jobs SET status = 'discarded' WHERE status = 'draft' AND ${cond}`, args);
    else {
      const old = (await p0.query(`SELECT * FROM mk_agent_jobs WHERE status <> 'discarded' AND ${cond} ORDER BY id DESC LIMIT 1`, args)).rows[0];
      if (old) return { ...jobOut(old), reused: true };
    }
  }
  const today = israelToday();
  const now = { since: shiftDay(today, -13), until: today };
  const week = { since, until };
  const scope = campaignId || creds.accountId;
  const lvl = campaignId ? 'campaign' : 'account';

  const acct = await gget(creds.accountId, creds.token, { fields: 'currency' });
  const currency = String(acct.data?.currency || '');
  const [adW, adN, agW, agN, plW, plN, rgW, rgN, log, bl, ilsRate] = await Promise.all([
    insights(`${scope}/insights`, creds.token, week, { level: 'ad' }),
    insights(`${scope}/insights`, creds.token, now, { level: 'ad' }),
    insights(`${scope}/insights`, creds.token, week, { level: lvl, breakdowns: 'age,gender', fields: 'spend,impressions,clicks,ctr,cpm,frequency,actions' }),
    insights(`${scope}/insights`, creds.token, now, { level: lvl, breakdowns: 'age,gender', fields: 'spend,impressions,clicks,ctr,cpm,frequency,actions' }),
    insights(`${scope}/insights`, creds.token, week, { level: lvl, breakdowns: 'publisher_platform,platform_position', fields: 'spend,impressions,clicks,ctr,cpm,actions' }),
    insights(`${scope}/insights`, creds.token, now, { level: lvl, breakdowns: 'publisher_platform,platform_position', fields: 'spend,impressions,clicks,ctr,cpm,actions' }),
    insights(`${scope}/insights`, creds.token, week, { level: lvl, breakdowns: 'region', fields: 'spend,impressions,clicks,actions' }),
    insights(`${scope}/insights`, creds.token, now, { level: lvl, breakdowns: 'region', fields: 'spend,impressions,clicks,actions' }),
    within(readEdge(`${creds.accountId}/activities`, creds.token, ['event_time', 'event_type', 'translated_event_type', 'object_id', 'object_name', 'object_type', 'extra_data', 'actor_name'], { since, until: today, limit: '500' }), 30000, { ok: false, data: [], error: 'יומן הפעילות של מטא לא ענה בזמן' } as any),
    within(listBases().catch(() => null), 30000, null as any),
    ilsPerUnit(currency),
  ]);
  const weekAds = adRows(adW), nowAds = adRows(adN);
  // the campaigns involved: the chosen one, or those that spent in that week / now (≤6)
  const camps = campaignId ? [campaignId] : [...new Set([...weekAds, ...nowAds].map(a => a.campaignId))].slice(0, 6);
  const objectIds = new Set<string>([...camps, ...weekAds.flatMap(a => [a.adsetId, a.adId]), ...nowAds.flatMap(a => [a.adsetId, a.adId])]);
  const current = await Promise.all(camps.map(async id => {
    const [c, sets, ads] = await Promise.all([
      gget(id, creds.token, { fields: 'id,name,effective_status,daily_budget,lifetime_budget,objective' }),
      gget(`${id}/adsets`, creds.token, { fields: 'id,name,effective_status,daily_budget,optimization_goal,targeting,value_rule_set_id', limit: '50' }),
      gget(`${id}/ads`, creds.token, { fields: 'id,name,adset_id,effective_status,created_time', limit: '100' }),
    ]);
    (sets.data?.data || []).forEach((s: any) => objectIds.add(String(s.id)));
    (ads.data?.data || []).forEach((a: any) => objectIds.add(String(a.id)));
    return {
      id, name: c.data?.name, status: c.data?.effective_status, objective: c.data?.objective,
      dailyBudget: c.data?.daily_budget ? Number(c.data.daily_budget) / 100 : null,
      adsets: (sets.data?.data || []).map((s: any) => ({ id: String(s.id), name: s.name, status: s.effective_status, dailyBudget: s.daily_budget ? Number(s.daily_budget) / 100 : null, optimizationGoal: s.optimization_goal, valueRuleSet: s.value_rule_set_id || null, targeting: targetingSummary(s.targeting) })),
      ads: (ads.data?.data || []).map((a: any) => ({ id: String(a.id), name: a.name, adsetId: String(a.adset_id), status: a.effective_status, created: a.created_time })),
    };
  }));
  const activity = (log.ok ? log.data : [])
    .filter((e: any) => !campaignId || objectIds.has(String(e.object_id)))
    .slice(0, 250)
    .map((e: any) => ({ at: e.event_time, type: e.translated_event_type || e.event_type, object: `${e.object_type || ''} ${e.object_name || ''} (${e.object_id || ''})`.trim(), by: e.actor_name, data: String(e.extra_data || '').slice(0, 400) }));

  const bases = (bl?.success ? bl.campaigns || [] : []).slice(0, 25).map((c: any) => ({ id: c.id, name: c.name, status: c.status, kind: KIND_HE[c.kind as keyof typeof KIND_HE] || c.kind, leads30: c.leads30, spend30: Math.round(c.spend30 || 0) }));
  const weeksIn = (Array.isArray(b?.weeks) ? b.weeks : []).slice(0, 12).map((w: any) => ({ from: w.since || w.from, to: w.until || w.to, maturity: w.maturity, spendIls: w.spendIls, leads: w.leads, booked: w.booked, buyers: w.buyers, revenue: w.revenue }));
  const input = {
    today, week, now, currency, ilsPerCurrencyUnit: ilsRate, brand: await brandForAi().catch(() => null),
    crmWeeks: weeksIn,
    metaByAd: { week: weekAds, now: nowAds },
    ageGender: { week: byBreakdown(agW, ['age', 'gender']), now: byBreakdown(agN, ['age', 'gender']) },
    placements: { week: byBreakdown(plW, ['publisher_platform', 'platform_position']), now: byBreakdown(plN, ['publisher_platform', 'platform_position']) },
    regions: { week: byBreakdown(rgW, ['region']), now: byBreakdown(rgN, ['region']) },
    activityLog: activity, activityLogError: log.ok ? undefined : log.error,
    current, bases,
  };
  // a check again after changes were made (Haim, 2026-12-12 — "I made the changes to go back to the good week —
  // check again"): what the system changed since the previous check, so the AI says what is back and what still differs
  if (b?.recheck) {
    const p1 = await ensureJobs();
    const prev = Number(b.previousJobId) ? (await p1.query(`SELECT created_at FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2`, [Number(b.previousJobId), currentTenant()])).rows[0] : null;
    const from = prev?.created_at || new Date(Date.now() - 7 * 86400000);
    const done = (await p1.query(`SELECT object_type, object_name, action, title, before, after, status, done_at FROM mk_changes WHERE tenant_id = $1 AND done_at >= $2 AND status IN ('done', 'undone') ORDER BY done_at LIMIT 40`, [currentTenant(), from]).catch(() => ({ rows: [] as any[] }))).rows;
    (input as any).recheck = { previousCheckAt: from, changesMadeSince: done.map((x: any) => ({ at: x.done_at, object: `${x.object_type} ${x.object_name || ''}`.trim(), action: x.action, what: x.title, before: x.before, after: x.after, undone: x.status === 'undone' })) };
  }
  if (!weekAds.length) throw new Error('מטא לא החזירה הוצאה לשבוע הזה (בחשבון "האופטיקה הטובה 2") - אולי הלידים של אותו שבוע הגיעו מקמפיין בחשבון אחר');

  const p = await ensureJobs();
  const report = (await p.query(`SELECT id FROM mk_analyst_reports WHERE tenant_id = $1 AND status = 'done' ORDER BY created_at DESC LIMIT 1`, [currentTenant()]).catch(() => ({ rows: [] }))).rows[0];
  const fmt = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  const instruction = `השבוע ${fmt(since)}–${fmt(until)} היה טוב: מה גרם לו, ולהחזיר את הקמפיין להגדרות של אותו שבוע`;
  const r = await p.query(
    `INSERT INTO mk_agent_jobs (tenant_id, agent, report_id, rec_id, campaign_id, input, output, created_by) VALUES ($1, 'campaign_planner', $2, NULL, $3, $4::jsonb, NULL, $5) RETURNING id`,
    [currentTenant(), report ? Number(report.id) : null, campaignId, JSON.stringify({
      instruction, weekReview: { since, until, campaignId, stage: 'collected', recheck: !!b?.recheck, previousJobId: Number(b?.previousJobId) || null }, bases, today, currency, ilsPerCurrencyUnit: ilsRate,
      camps, logEvents: activity.length, logError: log.ok ? null : log.error, ai: input,
    }), who()],
  );
  return jobOut((await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1`, [r.rows[0].id])).rows[0]);
}

export async function thinkWeekReview(jobId: number) {
  const p = await ensureJobs();
  const row = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'campaign_planner'`, [jobId, currentTenant()])).rows[0];
  if (!row?.input?.weekReview) throw new Error('לא נמצא');
  if (row.output) return jobOut(row);
  const { since, until, campaignId } = row.input.weekReview;
  const camps: string[] = row.input.camps || [];
  const data = trimForAi(row.input.ai || {});
  const t0 = Date.now();
  // step 1: the explanation, kept on the job (a retry starts from what's done)
  let ex = row.input.explain;
  if (!ex) {
    const { bases, brand, ...forExplain } = data;
    const a1 = await aiJson(SYSTEM_EXPLAIN, JSON.stringify(forExplain), 'שבוע טוב - מה גרם לו', `${since}..${until}`, { maxTokens: 5000, timeoutMs: 48000, deadline: t0 + 52000, fast: true });
    ex = a1.text ? parseJson(a1.text) : null;
    if (!ex) throw new Error(a1.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה (${a1.error}) - נסו שוב, מה שנאסף נשמר`);
    await p.query(`UPDATE mk_agent_jobs SET input = jsonb_set(input, '{explain}', $2::jsonb) WHERE id = $1`, [jobId, JSON.stringify(ex)]);
    // the second step in its own request when this one has no room left for it
    if (Date.now() - t0 > 15000) return { ...jobOut({ ...row, input: { ...row.input, explain: ex } }), stage: 'explained' };
  }
  if (!data.valueRuleSets) {
    const creds = await adsCredsForCurrentBusiness();
    const vr = creds ? await within(gget(`${creds.accountId}/value_rule_set`, creds.token, { fields: 'id,name,status' }), 8000, { ok: false, data: {} } as any) : null;
    data.valueRuleSets = (vr?.data?.data || []).map((x: any) => ({ id: String(x.id), name: x.name, status: x.status }));
  }
  if (!data.weekAds) data.weekAds = await within(weekAdsState(data, until), 15000, []);

  const forChanges = {
    valueRuleSets: data.valueRuleSets, weekAds: data.weekAds,
    today: data.today, week: data.week, currency: data.currency, ilsPerCurrencyUnit: data.ilsPerCurrencyUnit, crmWeeks: data.crmWeeks,
    explanation: { then: ex.then, sinceThen: ex.sinceThen, why: ex.why },
    metaByAd: data.metaByAd, current: data.current, bases: data.bases, brand: data.brand,
    recheck: data.recheck,
    settingsChanges: (data.activityLog || []).filter((e: any) => SETTING_RE.test(`${e.type} ${e.data}`)).slice(0, 80),
  };
  const left = 55000 - (Date.now() - t0);
  const a2 = await aiJson(SYSTEM_CHANGES, JSON.stringify(forChanges), 'שבוע טוב - שינויים לחזרה', `${since}..${until}`, { maxTokens: 6000, timeoutMs: Math.min(48000, left - 3000), deadline: t0 + 55000, fast: true });
  const r2 = a2.text ? parseJson(a2.text) : null;
  if (!r2) throw new Error(a2.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה (${a2.error}) - נסו שוב, ההסבר כבר נשמר`);
  const raw = { ...r2, then: ex.then, sinceThen: ex.sinceThen, why: ex.why, caveats: ex.caveats, summary: r2.summary || ex.summary };
  const known = new Set(camps);
  const plan = cleanPlan(raw, row.input.bases || [], camps[0] || null);
  plan.newCampaigns = plan.newCampaigns.slice(0, 1);
  // a change to a campaign we didn't read is advice only
  plan.changes = plan.changes.map((c: any) => (c.action !== 'manual' && c.campaignId && !known.has(c.campaignId) ? { ...c, action: 'manual' } : c));
  // a change that leaves things as they are (activate what is active, pause what is paused, the same budget) isn't shown
  const state = new Map<string, any>();
  for (const c of data.current || []) {
    state.set(String(c.id), { status: c.status, budget: c.dailyBudget });
    for (const st of c.adsets || []) state.set(String(st.id), { status: st.status, budget: st.dailyBudget, valueRuleSet: st.valueRuleSet });
    for (const a of c.ads || []) state.set(String(a.id), { status: a.status });
  }
  const skipped: string[] = [];
  plan.changes = plan.changes.filter((c: any) => {
    if (c.action === 'restore_ad_creative') {
      const wa = (data.weekAds || []).find((a: any) => a.adId === String(c.targetId));
      const id = String(c.params?.creativeId || '');
      if (wa?.currentCreative?.id === id) { skipped.push(`${c.targetName || c.targetId}: כבר עם הקריאייטיב של אז - אין מה לשחזר`); return false; }
      if (wa && !(wa.previousCreatives || []).some((x: any) => x.id === id)) { c.action = 'manual'; c.what = `${c.what || ''} (לא נמצאה במטא גרסה קודמת כזו - לבדוק ידנית)`.trim(); return true; }
    }
    const cur = state.get(String(c.targetId));
    if (!cur) return true;
    const noop = (/^activate_/.test(c.action) && cur.status === 'ACTIVE')
      || (/^pause_/.test(c.action) && /PAUSED|ARCHIVED|DELETED/.test(String(cur.status || '')))
      || (/daily_budget/.test(c.action) && cur.budget != null && Math.abs(Number(c.params?.dailyBudget) - Number(cur.budget)) < 0.01)
      || (c.action === 'apply_value_rule_set' && cur.valueRuleSet && String(cur.valueRuleSet) === String(c.params?.valueRuleSetId));
    if (noop) skipped.push(`${c.targetName || c.targetId}: ${c.what || c.action}`);
    return !noop;
  }).map((c: any) => (['ad_texts', 'ad_media'].includes(c.action) ? { ...c, action: 'manual', what: `${c.what || ''} (שחזור: להחזיר את מה שהיה אז, לא לכתוב חדש)`.trim() } : c)).map((c: any, i: number) => ({ ...c, id: `c${i + 1}` }));
  const s = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
  const output = {
    ...plan,
    week: {
      since, until, campaignId,
      then: (raw.then || []).map((x: any) => s(x, 400)).filter(Boolean).slice(0, 10),
      sinceThen: (raw.sinceThen || []).map((x: any) => s(x, 400)).filter(Boolean).slice(0, 12),
      why: (raw.why || []).map((x: any) => ({ cause: s(x?.cause ?? x, 400), confidence: ['high', 'medium', 'low'].includes(x?.confidence) ? x.confidence : 'medium' })).filter((x: any) => x.cause).slice(0, 8),
      caveats: (raw.caveats || []).map((x: any) => s(x, 400)).filter(Boolean).slice(0, 6),
      compare: (Array.isArray(ex.compare) ? ex.compare : []).map((x: any) => ({ area: s(x?.area, 30), item: s(x?.item, 120), then: s(x?.then, 80), now: s(x?.now, 80), state: ['same', 'different'].includes(x?.state) ? x.state : 'unknown' })).filter((x: any) => x.item || x.then || x.now).slice(0, 10),
      numbers: weekNumbers(data.crmWeeks || [], since),
      recheck: !!row.input.weekReview?.recheck,
      logEvents: row.input.logEvents || 0, logError: row.input.logError || null, skippedNoop: skipped,
    },
  };
  await p.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1 AND output IS NULL`, [jobId, JSON.stringify(output)]);
  return jobOut((await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1`, [jobId])).rows[0]);
}

// the good week's numbers next to the latest week, from the CRM weeks the chart shows (computed, not the AI's)
export function weekNumbers(weeks: any[], since: string) {
  const row = (w: any) => w && ({ from: w.from || w.since, to: w.to || w.until, leads: w.leads ?? null, booked: w.booked ?? null, spendIls: w.spendIls ?? null,
    cplIls: w.leads ? Math.round(w.spendIls / w.leads) : null, cpbIls: w.booked ? Math.round(w.spendIls / w.booked) : null, maturity: w.maturity });
  const then = weeks.find((w: any) => (w.from || w.since) === since);
  const last = weeks[weeks.length - 1];
  if (!then || !last || last === then) return null;
  return { then: row(then), now: row(last) };
}

export function registerWeekReviewRoutes(app: express.Express) {
  app.post('/api/analyst/week-review', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try { res.json({ success: true, job: await startWeekReview(req.body || {}) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.post('/api/analyst/week-review/:id/think', async (req, res) => {
    try { res.json({ success: true, job: await thinkWeekReview(Number(req.params.id)) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
