// 🩺 The daily self-test of the paid campaigns (Haim, 2026-12-14 - "a self-test that runs every day and
// checks there are no faults like the ones I had lately: SMS verification required in the lead form, and
// audiences that were REQUIRED - someone had to be in the radius AND in the audience - which ruined the
// campaign; it should be only an addition, like a lookalike. Check the leads arrive as they should - about
// 10 a day at $3-5 a lead - and everything else that can slow the leads down. Think of more checks
// yourself, and give me access to them from the campaign maintenance module").
//
// One run reads the ad account (GET only - nothing changes at Meta), the lead forms of the running ads,
// the Page's webhook subscriptions, the token and the CRM's numbers for today / yesterday / the 7 days
// before, and returns a fixed list of checks (CHECKS), each ok / warn / fail / info / skip with what was
// found and how to fix it. Some findings carry a `fix` in the planner's vocabulary (e.g. Advantage+
// audience on, so a custom audience / lookalike becomes a suggestion and not a requirement): carried out
// only when the person taps it, with the same checks and log (mk_changes, undoable) as every other change.
//
// Stored in mk_health_checks; the targets (leads a day, cost per lead) per business in mk_health_settings.
// Daily: Vercel cron /api/cron/health (04:45 UTC), the result sent to the business's approvers through נועם.
import express from 'express';
import { adsCredsForCurrentBusiness, pageCredsForCurrentBusiness, readEdge, readNode } from './metaAdsSnapshot.js';
import { gget, metaErr, metrics, crmOutcomes, israelToday, shiftDay, ilsPerUnit, ageOf } from './campaignOptimizer.js';
import { executeChange } from './campaignPlanner.js';
import { formOtp, PREFILL } from './formRisks.js';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser, runWithTenant, OPTICS_TENANT } from './tenant.js';
import { getSettings, getSummaries, summaryRecipients, sendToOwner } from './campaignChat.js';

type Status = 'ok' | 'warn' | 'fail' | 'info' | 'skip';
type Link = { label: string; url: string };
type Finding = { status: Status; text: string; now?: string; links?: Link[]; recovered?: string; target?: { type: 'account' | 'campaign' | 'adset' | 'ad' | 'form' | 'page'; id: string; name: string }; fix?: Fix };
type Fix = { label: string; action: string; campaignId: string; targetId: string; params: Record<string, any>; what: string };
type CheckResult = { id: string; status: Status; findings: Finding[] };
export type Targets = { leadsPerDay: number; cplMin: number; cplMax: number; currency: 'USD' | 'ILS' };
const DEFAULT_TARGETS: Targets = { leadsPerDay: 10, cplMin: 3, cplMax: 5, currency: 'USD' };

// The checks in the order the screen shows them. `why` explains to a non-expert what it is and why it matters.
export const CHECKS: { id: string; area: string; title: string; why: string; want: string; howTo: string }[] = [
  // leads and targets
  { id: 'leads_yesterday', area: 'leads', title: 'לידים אתמול מול היעד', why: 'כמה לידים הגיעו אתמול (לפי ה-CRM, ואם אין - לפי מטא) לעומת היעד היומי שהגדרתם.', want: 'לפחות היעד היומי', howTo: 'בודקים קודם את הבדיקות האדומות למטה (טופס, קהל, הפצה) - הן הסיבה הנפוצה. אם הכל תקין: מודעות חדשות או תקציב גבוה יותר.' },
  { id: 'leads_today', area: 'leads', title: 'לידים היום עד עכשיו', why: 'אם עד הצהריים אין אף ליד למרות שיש הוצאה - משהו נתקע היום, עדיף לגלות לפני הערב.', want: 'לידים מגיעים לאורך היום', howTo: 'אם יש הוצאה בלי לידים: לפתוח מודעה ← "תצוגה מקדימה" ← לנסות למלא את הטופס בעצמכם ולראות שהוא נשלח.' },
  { id: 'cpl_yesterday', area: 'leads', title: 'עלות לליד אתמול', why: 'כמה עלה כל ליד אתמול לעומת הטווח שהגדרתם.', want: 'בטווח היעד', howTo: 'מחיר גבוה: לבדוק קהל (Advantage+), מודעות שנשחקו (תדירות), טופס. מחיר נמוך מאוד: לבדוק שהלידים אמיתיים.' },
  { id: 'cpl_trend', area: 'leads', title: 'עלות לליד: יומיים אחרונים מול השבוע', why: 'קפיצה פתאומית במחיר לליד היא בדרך כלל סימן לשינוי שנעשה, למודעה שנשחקה או לבעיה בטופס.', want: 'בלי קפיצה (עד +25%)', howTo: 'לבדוק ב"שינויים" מה שונה ביומיים האחרונים ולהחזיר אם צריך.' },
  { id: 'conversion_drop', area: 'leads', title: 'אחוז ההמרה מפתיחת הטופס לליד', why: 'אנשים לוחצים על המודעה אבל לא משאירים פרטים = משהו בטופס חוסם (אימות SMS, יותר מדי שאלות, שלב אישור). זו הבדיקה שתופסת גם תקלה שמטא לא מראה בשדה.', want: 'כמו בשבוע הקודם', howTo: 'מנהל המודעות ← המודעה ← "ערוך" ← הטופס: לבדוק אימות SMS, שאלות שנוספו, או שהטופס הוחלף.' },
  { id: 'crm_match', area: 'leads', title: 'כל הלידים ממטא הגיעו ל-CRM', why: 'אם מטא סופרת לידים וה-CRM לא קיבל אותם - החיבור בין הטופס ל-CRM שבור והלידים הולכים לאיבוד.', want: 'כל ליד ממטא מגיע ל-CRM', howTo: 'לבדוק שהחיבור בין הטופס ל-CRM פעיל (ראו "הדף מחובר לקבלת לידים"); מנהל המודעות ← הדף ← "Lead Access" / "CRM integration".' },
  // the lead form
  { id: 'form_verification', area: 'form', title: 'אימות SMS / קוד בטופס', why: 'כשמטא מחייבת את הלקוח לאמת את הטלפון בקוד SMS, רבים נוטשים באמצע - הלידים נעלמים כמעט לגמרי.', want: 'כבוי', howTo: 'מכאן: "📣 ממומן" ← "📋 טפסים" ← "✏️ עותק מתוקן" ← לחבר למודעה. או ידנית: מנהל המודעות ← המודעה ← "צור טופס" ← שכפול הטופס ← סוג "כמות גבוהה" (או בכוונה גבוהה: לכבות "אימות מספר טלפון") ← לבחור את הטופס החדש במודעה ← פרסום.' },
  { id: 'form_higher_intent', area: 'form', title: 'טופס "כוונה גבוהה" (מסך אישור נוסף)', why: 'סוג טופס עם מסך "בדקו את הפרטים" לפני השליחה, ושם גם מופעל אימות ה-SMS. מוריד כמות לידים (מעלה איכות).', want: 'כמות גבוהה', howTo: 'שכפול הטופס עם סוג "כמות גבוהה" (More volume) ובחירה שלו במודעה.' },
  { id: 'form_questions', area: 'form', title: 'מספר השאלות בטופס', why: 'כל שאלה שהלקוח צריך להקליד בעצמו מורידה את אחוז ההשלמה. 2-4 שאלות ממולאות מראש זה האידיאלי.', want: 'עד 4 שאלות, רובן ממולאות מראש', howTo: 'שכפול הטופס בלי השאלות הפתוחות (את הפרטים הנוספים נועם / הצוות ישאלו בטלפון).' },
  { id: 'form_status', area: 'form', title: 'הטופס פעיל', why: 'טופס בארכיון או מחוק = המודעה לא יכולה לאסוף לידים.', want: 'פעיל', howTo: 'לבחור במודעה טופס פעיל או ליצור חדש.' },
  // the audience
  { id: 'audience_and', area: 'audience', title: 'קהל מותאם / לוק-אלייק כתוספת ולא כחובה', why: 'כשקהל מותאם או לוק-אלייק מוגדר בסט בלי Advantage+ Audience, מטא מציגה רק למי שגם ברדיוס וגם בתוך הקהל - הקהל מתכווץ לכמעט כלום. עם Advantage+ Audience הקהל הוא רק הצעה ומטא מרחיבה לפי מי שמגיב.', want: 'תוספת (Advantage+ Audience דולק)', howTo: 'מנהל המודעות ← הסט ← קהל ← "Advantage+ audience" דולק ← הקהל המותאם עובר ל"הצעות קהל". לחלופין להסיר את הקהל המותאם מהסט.' },
  { id: 'interests_narrow', area: 'audience', title: 'תחומי עניין שמצמצמים את הקהל', why: 'תחומי עניין בלי Advantage+ Audience הם תנאי חובה נוסף - עוד צמצום.', want: 'הצעה בלבד', howTo: 'מנהל המודעות ← הסט ← קהל ← להדליק "Advantage+ audience", או למחוק את תחומי העניין.' },
  { id: 'radius', area: 'audience', title: 'רדיוס המיקום', why: 'רדיוס קטן מאוד (פחות מ-8 ק"מ) בלי הרחבה אוטומטית משאיר קהל קטן ומחיר גבוה.', want: '8 ק"מ ומעלה, או Advantage+', howTo: 'מנהל המודעות ← הסט ← מיקומים ← להגדיל את הרדיוס.' },
  { id: 'audience_size', area: 'audience', title: 'גודל הקהל המשוער', why: 'ההערכה של מטא כמה אנשים בחודש הסט יכול להגיע אליהם. קהל קטן מדי = מחיר יקר והפצה תקועה.', want: 'מעל 50,000 בחודש', howTo: 'להגדיל רדיוס, להדליק Advantage+ audience, להסיר תחומי עניין / קהלים מחייבים, לפתוח גילאים.' },
  { id: 'custom_audience_health', area: 'audience', title: 'הקהלים המותאמים תקינים', why: 'קהל מותאם קטן מדי, ריק או שמטא סימנה כלא תקין - פוגע בסט שמשתמש בו.', want: 'תקין, מעל 1,000 איש', howTo: 'מנהל המודעות ← קהלים ← לבדוק את הקהל (לרענן את הרשימה / לבנות לוק-אלייק מחדש).' },
  { id: 'audience_network', area: 'audience', title: 'Audience Network (אפליקציות חיצוניות)', why: 'הצגה באפליקציות ומשחקים מחוץ לפייסבוק ואינסטגרם מביאה הרבה לידים לא אמיתיים (לחיצות בטעות).', want: 'כבוי', howTo: 'מנהל המודעות ← הסט ← מיקומים ← "מיקומים ידניים" ← לבטל את Audience Network.' },
  { id: 'exclusions', area: 'audience', title: 'החרגות קהל', why: 'מי שמוחרג מהסט - טוב להחריג לקוחות קיימים, רע להחריג בטעות קהל גדול.', want: 'רק לקוחות קיימים', howTo: 'מנהל המודעות ← הסט ← קהל ← "החרגה" - להסיר מה שלא צריך.' },
  // delivery and budget
  { id: 'spend_yesterday', area: 'delivery', title: 'המודעות מוצגות (יש הוצאה)', why: 'קמפיין פעיל בלי הוצאה = מטא לא מציגה אותו (תשלום, אישור, קהל, הגבלת מחיר).', want: 'יש הוצאה כל יום', howTo: 'לבדוק לפי הסדר: תשלום בחשבון, מודעות שנדחו, קהל קטן, הגבלת מחיר.' },
  { id: 'underdelivery', area: 'delivery', title: 'התקציב מנוצל', why: 'אם מטא מוציאה הרבה פחות מהתקציב היומי - יש משהו שמגביל (קהל קטן, הגבלת מחיר, מודעות בבדיקה).', want: '80%-100% מהתקציב', howTo: 'להרחיב קהל, להסיר הגבלת מחיר, לוודא שיש מודעות פעילות ומאושרות.' },
  { id: 'budget_vs_target', area: 'delivery', title: 'התקציב מספיק ליעד הלידים', why: 'התקציב היומי חלקי המחיר לליד שאתם מצפים לו = כמה לידים אפשר לקבל ביום לכל היותר.', want: 'מספיק ליעד', howTo: 'להגדיל את התקציב היומי (בכפתור "בצע" בהצעות, או במנהל המודעות ← הקמפיין / הסט ← תקציב).' },
  { id: 'bid_cap', area: 'delivery', title: 'הגבלת מחיר (Bid cap / Cost cap)', why: 'הגבלת מחיר נמוכה מדי עוצרת את ההפצה בלי שום הודעה.', want: 'מחיר נמוך ביותר (בלי הגבלה)', howTo: 'מנהל המודעות ← הקמפיין / הסט ← אסטרטגיית הצעת מחיר ← "Highest volume".' },
  { id: 'optimization_goal', area: 'delivery', title: 'מטרת האופטימיזציה של הסט', why: 'קמפיין לידים שמבצע אופטימיזציה לקליקים או לחשיפות מביא תנועה זולה ולא לידים.', want: 'לידים', howTo: 'אי אפשר לשנות בסט קיים: לשכפל את הסט עם מטרת ביצועים "מקסום לידים".' },
  { id: 'learning', area: 'delivery', title: 'שלב הלמידה', why: '"למידה מוגבלת" = מטא לא מקבלת מספיק תוצאות כדי ללמוד את מי להציג. בדרך כלל קהל צר מדי או תקציב קטן מדי.', want: 'יצא מלמידה', howTo: 'לאחד סטים קטנים, להרחיב קהל, להגדיל תקציב, ולא לשנות את הסט כמה ימים.' },
  { id: 'end_dates', area: 'delivery', title: 'תאריכי סיום', why: 'סט או קמפיין שתאריך הסיום שלו עבר או מתקרב - יפסיק לרוץ.', want: 'בלי תאריך סיום קרוב', howTo: 'מנהל המודעות ← הסט / הקמפיין ← תזמון ← להסיר או להאריך את תאריך הסיום.' },
  { id: 'frequency', area: 'delivery', title: 'תדירות (עייפות קהל)', why: 'כמה פעמים בממוצע כל אדם ראה את המודעה בשבוע. מעל 3-4 - האנשים כבר מכירים אותה והמחיר עולה.', want: 'עד 3-4 בשבוע', howTo: 'להוסיף מודעות חדשות (בהצעות ← 🎨 / ✍️) או להרחיב קהל.' },
  { id: 'ctr_cpm', area: 'delivery', title: 'CTR ו-CPM אתמול מול השבוע', why: 'ירידה חדה באחוז ההקלקה או קפיצה במחיר לאלף חשיפות - סימן מוקדם לשחיקה או לתחרות.', want: 'יציב', howTo: 'מודעות חדשות אם ה-CTR יורד; אם ה-CPM קופץ - בדרך כלל עונה / תחרות, לעקוב.' },
  // ads
  { id: 'ads_rejected', area: 'ads', title: 'מודעות שנדחו / עם בעיה', why: 'מודעה שמטא דחתה או סימנה בבעיה לא רצה.', want: 'אין', howTo: 'מנהל המודעות ← המודעה ← "בקשת בדיקה חוזרת", או לתקן את הטקסט / התמונה לפי הסיבה.' },
  { id: 'ads_pending', area: 'ads', title: 'מודעות שתקועות בבדיקה', why: 'מודעה בבדיקה של מטא יותר מיום - שווה לבדוק.', want: 'עד יום', howTo: 'אם יותר מיום: מנהל המודעות ← המודעה ← לשמור שוב, או לפנות לתמיכה של מטא.' },
  { id: 'adset_active_ads', area: 'ads', title: 'בכל סט יש מודעות פעילות', why: 'סט פעיל בלי אף מודעה פעילה לא מוציא כלום; סט עם מודעה אחת בלבד נשחק מהר.', want: '2-4 מודעות פעילות בכל סט', howTo: 'להפעיל מודעה מושהית (בכפתור בצע בהצעות / בסטים ומודעות), או ליצור חדשה.' },
  { id: 'campaign_state', area: 'ads', title: 'מצב הקמפיינים', why: 'קמפיין שמטא סימנה "יש בעיה", או קמפיין פעיל שכל הסטים שלו כבויים.', want: 'פעיל, בלי בעיות', howTo: 'לפתוח את הקמפיין במנהל המודעות ולקרוא את הודעת הבעיה.' },
  // account
  { id: 'account_status', area: 'account', title: 'חשבון המודעות פעיל והתשלום תקין', why: 'חשבון מושבת, חוב בתשלום או בדיקת סיכון של מטא - עוצרים את כל הקמפיינים.', want: 'פעיל', howTo: 'מנהל המודעות ← חיוב ותשלומים ← להסדיר את אמצעי התשלום / לפנות לתמיכה.' },
  { id: 'spend_cap', area: 'account', title: 'תקרת הוצאה בחשבון', why: 'כשמגיעים לתקרת ההוצאה שהוגדרה בחשבון, הכל נעצר.', want: 'מתחת ל-75% מהתקרה', howTo: 'מנהל המודעות ← חיוב ותשלומים ← הגבלת הוצאה בחשבון ← להעלות / לאפס.' },
  { id: 'token', area: 'account', title: 'הטוקן וההרשאות של פייסבוק', why: 'טוקן שפג תוקפו או בלי הרשאה - המערכת (והחיבור ל-CRM) מפסיקים לעבוד.', want: 'תקף ולא פג', howTo: 'Business Manager ← משתמשי מערכת ← להפיק טוקן חדש (ads_management) ← לשמור בפורטל ← מזהים וחיבורים ← פייסבוק.' },
  // connections
  { id: 'leadgen_webhook', area: 'tracking', title: 'הדף מחובר לקבלת לידים (webhook)', why: 'כדי שליד מהטופס יגיע אוטומטית ל-CRM, אפליקציה צריכה להיות רשומה ל-"leadgen" של הדף.', want: 'מחובר', howTo: 'הגדרות העסק ← "Integrations" / "Leads access" ← לחבר את ה-CRM / Zapier לדף; או לפנות אלינו לחיבור.' },
  { id: 'pixel', area: 'tracking', title: 'הפיקסל שולח אירועים', why: 'קמפיין שמבצע אופטימיזציה לפי הפיקסל צריך שהפיקסל ישלח אירועים כל יום.', want: 'אירוע ב-24 השעות האחרונות', howTo: 'לבדוק שקוד הפיקסל עדיין בדף הנחיתה (Events Manager ← הפיקסל ← "בדיקת אירועים").' },
  { id: 'crm_reachable', area: 'tracking', title: 'ה-CRM עונה', why: 'בלי ה-CRM אין מספרי תורים ורכישות, ואין בדיקה שהלידים הגיעו.', want: 'עונה', howTo: 'לנסות שוב בעוד כמה דקות; אם נמשך - לבדוק שה-CRM עובד.' },
];
export const AREAS: Record<string, string> = {
  leads: '👥 לידים ויעדים', form: '📝 טופס הלידים', audience: '🎯 קהל', delivery: '🚚 הפצה ותקציב', ads: '📣 מודעות וקמפיינים', account: '🏦 חשבון ותשלום', tracking: '🔌 חיבורים',
};

// ---------- tables ----------

let ready = false;
async function tables() {
  const p = await ensureTables();
  if (ready) return p;
  await p.query(`CREATE TABLE IF NOT EXISTS mk_health_checks (
    id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, day TEXT NOT NULL, trigger TEXT NOT NULL, created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), result JSONB NOT NULL, fixes JSONB NOT NULL DEFAULT '{}'::jsonb, wa_sent_at TIMESTAMPTZ, wa_result JSONB)`);
  await p.query(`CREATE INDEX IF NOT EXISTS mk_health_checks_t ON mk_health_checks (tenant_id, id DESC)`);
  await p.query(`CREATE TABLE IF NOT EXISTS mk_health_settings (tenant_id TEXT PRIMARY KEY, targets JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_by TEXT)`);
  await p.query(`ALTER TABLE mk_health_settings ADD COLUMN IF NOT EXISTS report JSONB`);
  ready = true;
  return p;
}

export async function getTargets(): Promise<Targets> {
  if (!db()) return DEFAULT_TARGETS;
  const p = await tables();
  const r = (await p.query(`SELECT targets FROM mk_health_settings WHERE tenant_id = $1`, [currentTenant()])).rows[0];
  return cleanTargets(r?.targets);
}
function cleanTargets(t: any): Targets {
  const n = (v: any, d: number, min: number, max: number) => { const x = Number(v); return isFinite(x) && x >= min && x <= max ? Math.round(x * 100) / 100 : d; };
  const out = {
    leadsPerDay: n(t?.leadsPerDay, DEFAULT_TARGETS.leadsPerDay, 1, 1000),
    cplMin: n(t?.cplMin, DEFAULT_TARGETS.cplMin, 0, 10000),
    cplMax: n(t?.cplMax, DEFAULT_TARGETS.cplMax, 0.1, 10000),
    currency: t?.currency === 'ILS' ? 'ILS' as const : 'USD' as const,
  };
  if (out.cplMin > out.cplMax) out.cplMin = out.cplMax;
  return out;
}

// ---------- the morning WhatsApp message (Haim, 2026-12-14 - "an option to send a message once a day with a
// summary of the previous day, the week so far and the month") ----------
// summary: yesterday / this week so far (Sunday → yesterday) / this month so far (1st → yesterday), from the
// CRM's bottom line (the same numbers as the dashboard and נועם's answers); health: the self-test's part -
// always / only when something is wrong / never.
export type ReportSettings = { summary: boolean; health: 'always' | 'problems' | 'never' };
const DEFAULT_REPORT: ReportSettings = { summary: true, health: 'always' };
const cleanReport = (r: any): ReportSettings => ({
  summary: r?.summary === undefined ? DEFAULT_REPORT.summary : !!r.summary,
  health: ['always', 'problems', 'never'].includes(r?.health) ? r.health : DEFAULT_REPORT.health,
});
export async function getReport(): Promise<ReportSettings> {
  if (!db()) return DEFAULT_REPORT;
  const p = await tables();
  return cleanReport((await p.query(`SELECT report FROM mk_health_settings WHERE tenant_id = $1`, [currentTenant()])).rows[0]?.report);
}
const HE_DAY = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const dmy = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}`;
export function summaryPeriods(today = israelToday()) {
  const y = shiftDay(today, -1);
  // the week starts on Sunday; on Sunday morning the week so far is empty → last week, whole
  const sunday = shiftDay(today, -dow(today));
  // (and on Monday it would be only yesterday again → last week, whole)
  const lastSunday = shiftDay(sunday, -7);
  const week = sunday >= y ? { key: 'w', since: lastSunday, until: shiftDay(lastSunday, 6), label: 'שבוע שעבר' } : { key: 'w', since: sunday, until: y, label: 'השבוע עד כה' };
  const first = `${today.slice(0, 8)}01`;
  // on the 1st / 2nd the month so far is empty / only yesterday → last month, whole
  const prevFirst = `${shiftDay(first, -1).slice(0, 8)}01`;
  const month = first >= y ? { key: 'm', since: prevFirst, until: shiftDay(first, -1), label: 'החודש שעבר' } : { key: 'm', since: first, until: y, label: 'החודש עד כה' };
  return [{ key: 'y', since: y, until: y, label: `אתמול (${HE_DAY[dow(y)]})` }, week, month];
}
export async function summaryText(targets?: Targets): Promise<string | null> {
  const periods = summaryPeriods();
  const r = await crmOutcomes({ campaignId: '0', campaignName: 'כל הקמפיינים', adsets: [], ads: [], periods: periods.map(p => ({ key: p.key, since: p.since, until: p.until })) }, 40000).catch(() => null);
  if (!r?.periods) return null;
  const t = targets || await getTargets();
  const ils = (v: any) => (v == null || !isFinite(Number(v)) ? '—' : `₪${Math.round(Number(v)).toLocaleString('he-IL')}`);
  const per = (spend: any, n: number) => (spend != null && n > 0 ? ils(Number(spend) / n) : '—');
  const today = israelToday();
  const lines = [`📅 *סיכום בוקר · יום ${HE_DAY[dow(today)]} ${dmy(today)}*`];
  for (const p of periods) {
    const x = r.periods.find((q: any) => q.key === p.key)?.total || {};
    const days = Math.round((Date.parse(p.until) - Date.parse(p.since)) / 86400000) + 1;
    const leads = n0(x.leads), booked = n0(x.booked), buyers = n0(x.buyers), spend = x.spendIls;
    const roas = spend ? n0(x.revenue) / Number(spend) : null;
    lines.push('', `*${p.label}* ${p.since === p.until ? dmy(p.since) : `${dmy(p.since)}–${dmy(p.until)}`}`);
    lines.push(`💸 ${ils(spend)} · 👥 ${leads} לידים (${per(spend, leads)} לליד)${days > 1 ? ` · ${r2(leads / days)} ביום (יעד ${t.leadsPerDay})` : ` · יעד ${t.leadsPerDay}`}`);
    lines.push(`📅 ${booked} תורים (${per(spend, booked)} לתור) · 🛍️ ${buyers} קנו${n0(x.revenue) ? ` · 💰 ${ils(x.revenue)}${roas != null && days > 7 ? ` (החזר ${roas.toFixed(1)}x)` : ''}` : ''}`);
  }
  lines.push('', '_לידים, תורים ורכישות לפי ה-CRM. רכישות של לידים מהימים האחרונים עוד מגיעות._');
  return lines.join('\n');
}

// ---------- helpers ----------

const ACTIVE_STATES = ['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES'];
const statusFilter = (states: string[]) => JSON.stringify([{ field: 'effective_status', operator: 'IN', value: states }]);
const n0 = (v: any) => (v == null || v === '' ? 0 : Number(v) || 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const israelHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const worst = (fs: Finding[]): Status => (['fail', 'warn', 'ok', 'info', 'skip'] as Status[]).find(s => fs.some(f => f.status === s)) || 'skip';
const linkClicks = (row: any) => n0(row?.inline_link_clicks);

// every lead_gen_form_id anywhere inside a creative (link_data / video_data / asset_feed_spec call to actions)
function formIdsIn(x: any, out = new Set<string>()): Set<string> {
  if (!x || typeof x !== 'object') return out;
  for (const [k, v] of Object.entries(x)) {
    if (k === 'lead_gen_form_id' && v) out.add(String(v));
    else if (typeof v === 'object') formIdsIn(v, out);
  }
  return out;
}

// Meta keeps the phone verification of a lead form under names that aren't documented the same everywhere:
// any key or question type that speaks of verification / OTP / SMS with a true-ish value counts
function verificationIn(form: any): string[] {
  const hits: string[] = [];
  const walk = (x: any, path: string) => {
    if (!x || typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x)) {
      const p = path ? `${path}.${k}` : k;
      if (/verif|otp|sms/i.test(k) && v && v !== 'false' && v !== '0' && !(Array.isArray(v) && !v.length)) hits.push(`${p}=${typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : v}`);
      else if (typeof v === 'string' && /otp|verif/i.test(v) && /type/i.test(k)) hits.push(`${p}=${v}`);
      else if (typeof v === 'object') walk(v, p);
    }
  };
  walk(form, '');
  return hits;
}

// ---------- the run ----------

export async function runHealthCheck(): Promise<any> {
  const creds = await adsCredsForCurrentBusiness();
  const targets = await getTargets();
  const res = new Map<string, Finding[]>();
  const add = (id: string, f: Finding) => { if (!res.has(id)) res.set(id, []); res.get(id)!.push(f); };
  const at = new Date().toISOString();
  if (!creds) {
    add('token', { status: 'fail', text: 'אין טוקן פרסום של פייסבוק (FB_ADS_ACCESS_TOKEN) או מזהה חשבון מודעות בפורטל - שום בדיקה לא אפשרית.' });
    return finish(res, { at, targets, numbers: null, account: null });
  }
  const { token, accountId } = creds;
  const today = israelToday(), yesterday = shiftDay(today, -1), weekStart = shiftDay(today, -7);
  const page = await pageCredsForCurrentBusiness().catch(() => null);

  const [account, campaigns, adsets, ads, daily, adset7, crm, dbgAds] = await Promise.all([
    readNode(accountId, token, ['id', 'name', 'account_status', 'disable_reason', 'currency', 'amount_spent', 'spend_cap', 'min_daily_budget', 'timezone_name', 'funding_source_details', 'business{id}']),
    readEdge(`${accountId}/campaigns`, token, ['id', 'name', 'status', 'effective_status', 'objective', 'daily_budget', 'lifetime_budget', 'stop_time', 'issues_info'], { filtering: statusFilter(ACTIVE_STATES) }),
    readEdge(`${accountId}/adsets`, token, ['id', 'name', 'campaign_id', 'status', 'effective_status', 'optimization_goal', 'bid_strategy', 'bid_amount', 'daily_budget', 'lifetime_budget', 'targeting', 'promoted_object', 'destination_type', 'learning_stage_info', 'end_time', 'issues_info'],
      { filtering: statusFilter([...ACTIVE_STATES, 'PENDING_REVIEW', 'DISAPPROVED']) }),
    readEdge(`${accountId}/ads`, token, ['id', 'name', 'adset_id', 'campaign_id', 'status', 'effective_status', 'issues_info', 'ad_review_feedback', 'updated_time', 'created_time', 'creative{id,object_story_spec,asset_feed_spec,call_to_action_type}'],
      { filtering: statusFilter([...ACTIVE_STATES, 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED']) }),
    readEdge(`${accountId}/insights`, token, ['campaign_id', 'campaign_name', 'spend', 'impressions', 'inline_link_clicks', 'clicks', 'ctr', 'cpm', 'actions'],
      { level: 'campaign', time_increment: '1', time_range: JSON.stringify({ since: weekStart, until: today }), limit: '500' }),
    readEdge(`${accountId}/insights`, token, ['adset_id', 'adset_name', 'campaign_id', 'spend', 'reach', 'impressions', 'frequency', 'actions'],
      { level: 'adset', time_range: JSON.stringify({ since: weekStart, until: yesterday }), limit: '200' }),
    crmOutcomes({ campaignId: '0', campaignName: 'כל הקמפיינים', adsets: [], ads: [], periods: [{ key: 't', since: today, until: today }, { key: 'y', since: yesterday, until: yesterday }, { key: 'w', since: weekStart, until: shiftDay(today, -1) }] }, 30000).catch(() => null),
    gget('debug_token', token, { input_token: token }),
  ]);

  // ---- account ----
  const acc = account.data || {};
  const currency = acc.currency || 'USD';
  const [rateAcc, rateUsd] = await Promise.all([ilsPerUnit(currency), ilsPerUnit('USD')]);
  // spend in the account's currency → the targets' currency
  const toTarget = (v: number | null) => {
    if (v == null) return null;
    if (targets.currency === currency) return v;
    if (!rateAcc) return null;
    const ils = v * rateAcc;
    return targets.currency === 'ILS' ? ils : rateUsd ? ils / rateUsd : null;
  };
  const sym = targets.currency === 'USD' ? '$' : '₪';
  const money = (v: number | null) => (v == null ? '—' : `${sym}${r2(v).toLocaleString('he-IL')}`);
  const accMoney = (minor: any) => `${r2(n0(minor) / 100).toLocaleString('he-IL')} ${currency}`;

  if (!account.ok) add('account_status', { status: 'fail', text: `לא הצלחתי לקרוא את חשבון המודעות: ${account.error}` });
  else {
    const S: Record<number, string> = { 1: 'פעיל', 2: 'מושבת', 3: 'חוב בתשלום - צריך להסדיר את אמצעי התשלום', 7: 'בבדיקת סיכון של מטא', 8: 'ממתין להסדר', 9: 'בתקופת חסד (תשלום נכשל)', 100: 'ממתין לסגירה', 101: 'סגור', 201: 'פעיל (עסקי)', 202: 'סגור (עסקי)' };
    const st = n0(acc.account_status);
    const target = { type: 'account' as const, id: accountId, name: acc.name || accountId };
    if (st === 1 || st === 201) add('account_status', { status: 'ok', now: 'פעיל', text: `חשבון "${acc.name}" פעיל${acc.funding_source_details?.display_string ? ` · תשלום: ${acc.funding_source_details.display_string}` : ''}.`, target });
    else add('account_status', { status: 'fail', now: S[st] || String(st), text: `חשבון המודעות במצב: ${S[st] || st}${acc.disable_reason ? ` (סיבה ${acc.disable_reason})` : ''}. כל הקמפיינים לא רצים עד שזה מטופל במנהל המודעות ← חיוב ותשלומים.`, target });
    const cap = n0(acc.spend_cap), spent = n0(acc.amount_spent);
    if (!cap) add('spend_cap', { status: 'ok', now: 'אין תקרה', text: 'אין תקרת הוצאה בחשבון.' });
    else {
      const pct = spent / cap;
      add('spend_cap', { status: pct >= 0.9 ? 'fail' : pct >= 0.75 ? 'warn' : 'ok', now: `${Math.round(pct * 100)}%`, text: `נוצלו ${Math.round(pct * 100)}% מתקרת ההוצאה (${accMoney(spent)} מתוך ${accMoney(cap)}).${pct >= 0.75 ? ' כשמגיעים לתקרה הכל נעצר - להעלות או לאפס אותה בהגדרות התשלום.' : ''}`, target });
    }
  }

  // ---- token ----
  const dt = dbgAds.data?.data;
  if (!dbgAds.ok || !dt) add('token', { status: 'info', text: `לא הצלחתי לבדוק את הטוקן (${metaErr(dbgAds.data)}). הקריאות האחרות עבדו${campaigns.ok ? '' : ' - לא'}.` });
  else {
    if (dt.is_valid === false) add('token', { status: 'fail', text: 'הטוקן של חשבון המודעות לא תקף - צריך להפיק טוקן חדש ולשמור בפורטל (מזהים וחיבורים ← פייסבוק).' });
    const exp = n0(dt.expires_at);
    if (exp) {
      const days = Math.floor((exp * 1000 - Date.now()) / 86400000);
      add('token', { status: days < 3 ? 'fail' : days < 10 ? 'warn' : 'ok', now: days < 0 ? 'פג' : `עוד ${days} ימים`, text: days < 0 ? 'הטוקן פג תוקף.' : `הטוקן יפוג בעוד ${days} ימים.${days < 10 ? ' כדאי טוקן של System User שלא פג.' : ''}` });
    } else if (dt.is_valid !== false) add('token', { status: 'ok', now: 'תקף, לא פג', text: 'הטוקן תקף ולא פג (System User).' });
    const scopes: string[] = dt.scopes || [];
    if (scopes.length && !scopes.includes('ads_management')) add('token', { status: 'warn', text: `לטוקן אין הרשאת ads_management (יש: ${scopes.join(', ')}) - קריאה עובדת, אבל שינויים מכאן ייכשלו.` });
  }

  if (!campaigns.ok) add('campaign_state', { status: 'fail', text: `לא הצלחתי לקרוא את הקמפיינים: ${campaigns.error}` });
  const camps = campaigns.data;
  const campName = (id: string) => camps.find((c: any) => c.id === id)?.name || id;
  const sets = adsets.data.filter((s: any) => camps.some((c: any) => c.id === s.campaign_id));
  const runningSets = sets.filter((s: any) => ACTIVE_STATES.includes(s.effective_status));
  const adsAll = ads.data.filter((a: any) => camps.some((c: any) => c.id === a.campaign_id));
  if (campaigns.ok && !camps.length) add('campaign_state', { status: 'warn', text: 'אין אף קמפיין פעיל בחשבון כרגע - לא יגיעו לידים ממומנים.' });

  // ---- numbers by day ----
  const byDay = (day: string, campaignId?: string) => {
    const rows = daily.data.filter((r: any) => r.date_start === day && (!campaignId || r.campaign_id === campaignId));
    const m = rows.map(metrics).filter(Boolean) as any[];
    return { spend: m.reduce((a, x) => a + x.spend, 0), leads: m.reduce((a, x) => a + x.leads, 0), clicks: rows.reduce((a: number, r: any) => a + linkClicks(r), 0), impressions: m.reduce((a, x) => a + x.impressions, 0) };
  };
  const days7 = Array.from({ length: 7 }, (_, i) => shiftDay(today, -7 + i)); // the 7 days before today
  const week = days7.map(d => byDay(d));
  const sum = (arr: any[], k: string) => arr.reduce((a, x) => a + x[k], 0);
  const wk = { spend: sum(week, 'spend'), leads: sum(week, 'leads'), clicks: sum(week, 'clicks'), impressions: sum(week, 'impressions') };
  const y = byDay(yesterday), t = byDay(today);
  const crmY = crm?.periods?.find((p: any) => p.key === 'y')?.total, crmT = crm?.periods?.find((p: any) => p.key === 't')?.total, crmW = crm?.periods?.find((p: any) => p.key === 'w')?.total;
  const leadsY = crmY ? n0(crmY.leads) : y.leads, leadsT = crmT ? n0(crmT.leads) : t.leads;
  const src = crmY ? 'לפי ה-CRM' : 'לפי מטא';
  const cplY = leadsY ? toTarget(y.spend / leadsY) : null;
  const numbers = {
    currency, targetCurrency: targets.currency,
    yesterday: { day: yesterday, spend: toTarget(y.spend), leads: leadsY, metaLeads: y.leads, crmLeads: crmY ? n0(crmY.leads) : null, cpl: cplY, clicks: y.clicks },
    today: { day: today, spend: toTarget(t.spend), leads: leadsT, metaLeads: t.leads, crmLeads: crmT ? n0(crmT.leads) : null, cpl: leadsT ? toTarget(t.spend / leadsT) : null },
    week: { since: weekStart, until: shiftDay(today, -1), spend: toTarget(wk.spend), leads: crmW ? n0(crmW.leads) : wk.leads, metaLeads: wk.leads, perDay: r2((crmW ? n0(crmW.leads) : wk.leads) / 7), cpl: wk.leads ? toTarget(wk.spend / (crmW ? Math.max(1, n0(crmW.leads)) : wk.leads)) : null },
  };

  // ---- leads vs targets ----
  if (camps.length || y.spend > 0) {
    const pct = leadsY / targets.leadsPerDay;
    add('leads_yesterday', { status: pct >= 0.8 ? 'ok' : pct >= 0.5 ? 'warn' : 'fail', now: `${leadsY} לידים (יעד ${targets.leadsPerDay})`, text: `אתמול ${leadsY} לידים (${src}) מול יעד של ${targets.leadsPerDay} ביום. ממוצע 7 הימים: ${numbers.week.perDay} ביום.` });
    const h = israelHour();
    if (h < 12) add('leads_today', { status: 'info', text: `השעה ${h}:00 - מוקדם לשפוט את היום. עד עכשיו ${leadsT} לידים.` });
    else {
      const expected = targets.leadsPerDay * Math.min(1, (h - 7) / 16);
      add('leads_today', { status: leadsT === 0 && t.spend > 0 ? 'fail' : leadsT < expected * 0.4 ? 'warn' : 'ok', now: `${leadsT} עד ${h}:00 (צפוי ~${Math.round(expected)})`, text: `היום עד ${h}:00: ${leadsT} לידים, הוצאה ${money(toTarget(t.spend))} (צפוי עד עכשיו בערך ${Math.round(expected)}).` });
    }
    if (cplY == null) add('cpl_yesterday', { status: y.spend > 0 ? 'fail' : 'info', now: y.spend > 0 ? `${money(toTarget(y.spend))} בלי לידים` : 'אין הוצאה', text: y.spend > 0 ? `אתמול הוצאו ${money(toTarget(y.spend))} ולא הגיע אף ליד.` : 'אתמול לא הייתה הוצאה.' });
    else add('cpl_yesterday', { status: cplY <= targets.cplMax ? 'ok' : cplY <= targets.cplMax * 1.3 ? 'warn' : 'fail', now: `${money(cplY)} (יעד ${money(targets.cplMin)}-${money(targets.cplMax)})`, text: `אתמול ${money(cplY)} לליד (יעד ${money(targets.cplMin)}-${money(targets.cplMax)}).${cplY < targets.cplMin ? ' זול מהצפוי - כדאי לבדוק את איכות הלידים.' : ''}` });
    // yesterday was bad but today's leads already arrive at a normal pace → say so on yesterday's rows
    // (Haim, 2026-12-14 — "show that today is already back to normal", not only tomorrow)
    {
      const hh = israelHour();
      const expectedNow = targets.leadsPerDay * Math.max(0, Math.min(1, (hh - 7) / 16));
      const cplT = leadsT ? toTarget(t.spend) / leadsT : null;
      const todayOk = leadsT > 0 && leadsT >= Math.max(1, expectedNow * 0.7) && (cplT == null || cplT <= targets.cplMax * 1.3);
      if (todayOk) for (const id of ['leads_yesterday', 'cpl_yesterday']) for (const f of res.get(id) || []) {
        if (f.status !== 'fail' && f.status !== 'warn') continue;
        f.status = 'warn';
        f.recovered = `היום כבר חזר לתקין: ${leadsT} לידים עד ${hh}:00${cplT != null ? `, ${money(cplT)} לליד` : ''}`;
        f.text += ` ${f.recovered}.`;
      }
    }
    // the last two days (yesterday + today so far) against the 7 before
    const twoSpend = y.spend + t.spend, twoLeads = leadsY + leadsT;
    const wLeads = numbers.week.leads;
    if (wLeads >= 5 && twoLeads > 0) {
      const cpl2 = twoSpend / twoLeads, cplW = wk.spend / wLeads;
      const ch = cpl2 / cplW - 1;
      add('cpl_trend', { status: ch > 0.5 ? 'fail' : ch > 0.25 ? 'warn' : 'ok', now: `${money(toTarget(cpl2))} מול ${money(toTarget(cplW))} (${ch >= 0 ? '+' : ''}${Math.round(ch * 100)}%)`, text: `יומיים אחרונים: ${money(toTarget(cpl2))} לליד, מול ${money(toTarget(cplW))} בשבוע שלפני (${ch >= 0 ? '+' : ''}${Math.round(ch * 100)}%).` });
    } else if (twoSpend > 0 && twoLeads === 0) add('cpl_trend', { status: 'fail', text: `ביומיים האחרונים הוצאו ${money(toTarget(twoSpend))} בלי אף ליד.` });
    else add('cpl_trend', { status: 'info', text: 'אין מספיק לידים בשבוע להשוואה.' });
    // clicks (form opens) → leads
    if (wk.clicks >= 50 && wk.leads > 0 && y.clicks >= 25) {
      const base = wk.leads / wk.clicks, now = y.leads / y.clicks;
      add('conversion_drop', { status: now < base * 0.4 ? 'fail' : now < base * 0.7 ? 'warn' : 'ok', now: `${Math.round(now * 100)}% (בשבוע ${Math.round(base * 100)}%)`, text: `אתמול ${Math.round(now * 100)}% מהלוחצים השאירו פרטים (${y.leads} מתוך ${y.clicks}), בשבוע שלפני ${Math.round(base * 100)}%.${now < base * 0.7 ? ' ירידה כזו בדרך כלל אומרת שמשהו בטופס חוסם - לבדוק אימות SMS / שאלות / שינוי בטופס.' : ''}` });
    } else add('conversion_drop', { status: 'info', text: `מעט מדי קליקים להשוואה (אתמול ${y.clicks}, בשבוע ${wk.clicks}).` });
  }
  // Meta's leads vs the CRM's
  if (!crm) add('crm_reachable', { status: 'warn', now: 'לא עונה', text: 'לא הצלחתי לקרוא את ה-CRM (אין חיבור / לא ענה בזמן) - הבדיקות נעשו לפי מטא בלבד.' });
  else {
    add('crm_reachable', { status: 'ok', now: 'עונה', text: 'ה-CRM ענה.' });
    const metaN = y.leads + t.leads, crmN = n0(crmY?.leads) + n0(crmT?.leads);
    if (metaN >= 3 && crmN < metaN * 0.6) add('crm_match', { status: 'fail', now: `מטא ${metaN} · CRM ${crmN}`, text: `אתמול-היום מטא ספרה ${metaN} לידים, וה-CRM קיבל ${crmN} לידים ממטא. לידים לא מגיעים ל-CRM - לבדוק את החיבור של הטופס (webhook / אינטגרציה).` });
    else if (metaN >= 3 && crmN < metaN * 0.85) add('crm_match', { status: 'warn', now: `מטא ${metaN} · CRM ${crmN}`, text: `מטא: ${metaN} לידים, ה-CRM: ${crmN} (אתמול-היום). פער קטן - יכול להיות כפולים או ליד שמטא שייכה ליום אחר.` });
    else add('crm_match', { status: metaN ? 'ok' : 'info', now: `מטא ${metaN} · CRM ${crmN}`, text: `מטא: ${metaN} לידים, ה-CRM: ${crmN} (אתמול-היום).` });
  }

  // ---- campaigns / delivery ----
  for (const c of camps) {
    const cs = sets.filter((s: any) => s.campaign_id === c.id);
    const target = { type: 'campaign' as const, id: c.id, name: c.name };
    if (c.effective_status === 'WITH_ISSUES' || c.issues_info?.length) add('campaign_state', { status: 'fail', text: `"${c.name}": מטא סימנה בעיה - ${(c.issues_info || []).map((i: any) => i.error_message || i.error_summary).join(' · ') || 'לפתוח במנהל המודעות'}`, target });
    else if (!cs.some((s: any) => ACTIVE_STATES.includes(s.effective_status))) add('campaign_state', { status: 'fail', text: `"${c.name}" פעיל, אבל אין בו אף סט פעיל - לא מוציא כלום.`, target });
    else add('campaign_state', { status: 'ok', text: `"${c.name}" פעיל.`, target });
    if (c.stop_time) {
      const left = (new Date(c.stop_time).getTime() - Date.now()) / 86400000;
      if (left < 3) add('end_dates', { status: left < 0 ? 'fail' : 'warn', text: `לקמפיין "${c.name}" ${left < 0 ? 'עבר תאריך הסיום' : `נשארו ${Math.max(0, Math.floor(left))} ימים עד תאריך הסיום`}.`, target });
    }
    const cy = byDay(yesterday, c.id);
    const budget = n0(c.daily_budget) || cs.filter((s: any) => ACTIVE_STATES.includes(s.effective_status)).reduce((a: number, s: any) => a + n0(s.daily_budget), 0);
    if (cy.spend === 0) add('spend_yesterday', { status: 'fail', now: 'אין הוצאה', text: `"${c.name}" פעיל ולא הוציא כלום אתמול - מטא לא מציגה אותו.`, target });
    else add('spend_yesterday', { status: 'ok', now: money(toTarget(cy.spend)), text: `"${c.name}": הוצאה אתמול ${money(toTarget(cy.spend))}.`, target });
    if (budget > 0) {
      const b = budget / 100;
      const use = cy.spend / b;
      if (cy.spend > 0) add('underdelivery', { status: use < 0.5 ? 'warn' : 'ok', now: `${Math.round(use * 100)}%`, text: `"${c.name}": נוצלו ${Math.round(use * 100)}% מהתקציב היומי (${money(toTarget(cy.spend))} מתוך ${money(toTarget(b))}).${use < 0.5 ? ' משהו מגביל את ההפצה - קהל קטן, הגבלת מחיר או מודעות בבדיקה.' : ''}`, target });
      const bT = toTarget(b);
      if (bT != null && targets.cplMax > 0) {
        const max = bT / targets.cplMax, mid = bT / ((targets.cplMin + targets.cplMax) / 2 || targets.cplMax);
        add('budget_vs_target', { status: 'info', text: `"${c.name}": תקציב ${money(bT)} ליום = בערך ${Math.floor(max)}-${Math.floor(mid)} לידים ביום במחיר היעד.`, target, ...{ _budget: bT } as any });
      }
    }
  }
  // the budget of all running campaigns together against the target
  const totalBudget = (res.get('budget_vs_target') || []).reduce((a, f: any) => a + (f._budget || 0), 0);
  (res.get('budget_vs_target') || []).forEach((f: any) => delete f._budget);
  if (totalBudget > 0 && targets.cplMax > 0) {
    const need = targets.leadsPerDay * ((targets.cplMin + targets.cplMax) / 2 || targets.cplMax);
    add('budget_vs_target', { status: totalBudget < need * 0.8 ? 'warn' : 'ok', now: `${money(totalBudget)} (צריך ~${money(need)})`, text: `כל הקמפיינים יחד: ${money(totalBudget)} ליום. ל-${targets.leadsPerDay} לידים במחיר ממוצע של ${money((targets.cplMin + targets.cplMax) / 2)} צריך בערך ${money(need)} ליום.` });
  }

  // ---- ad sets: audience / bidding / learning ----
  const freq = new Map(adset7.data.map((r: any) => [r.adset_id, n0(r.frequency)]));
  const customIds = new Set<string>();
  for (const s of runningSets) {
    const tg = s.targeting || {};
    const target = { type: 'adset' as const, id: s.id, name: `${s.name} (${campName(s.campaign_id)})` };
    const adv = Number(tg.targeting_automation?.advantage_audience) === 1;
    const customs = tg.custom_audiences || [];
    customs.forEach((a: any) => a?.id && customIds.add(String(a.id)));
    const geo = tg.geo_locations || {};
    const hasGeo = !!(geo.cities?.length || geo.custom_locations?.length || geo.regions?.length || geo.zips?.length);
    if (customs.length && !adv) {
      const age = ageOf(tg);
      add('audience_and', {
        status: 'fail', target, now: `חובה (${customs.map((a: any) => a.name || a.id).join(', ')})`,
        text: `בסט מוגדר${customs.length > 1 ? 'ים' : ''} ${customs.length} קהל${customs.length > 1 ? 'ים' : ''} (${customs.map((a: any) => a.name || a.id).join(', ')}) כתנאי חובה${hasGeo ? ' - מטא מציגה רק למי שגם במיקום/ברדיוס וגם בתוך הקהל' : ''}. כדי שיהיה רק תוספת (כמו לוק-אלייק) - להפעיל Advantage+ Audience, ואז הקהל הוא הצעה ומטא מרחיבה.${age.min > 25 ? ` (הגיל המינימלי ${age.min} - עם Advantage+ הגיל הופך להצעה, והמינימום הקשיח יורד ל-25 לכל היותר.)` : ''}`,
        fix: { label: '✅ להפוך לתוספת (Advantage+ Audience)', action: 'set_adset_advantage_audience', campaignId: s.campaign_id, targetId: s.id, params: { enabled: true }, what: `Advantage+ Audience בסט "${s.name}" - הקהלים המותאמים הופכים להצעה` },
      });
    } else if (customs.length) add('audience_and', { status: 'ok', now: 'תוספת', text: `${customs.length} קהלים מותאמים - כהצעה בלבד (Advantage+ Audience פעיל).`, target });
    else add('audience_and', { status: 'ok', now: 'אין קהל מחייב', text: 'אין קהל מותאם שמחייב.', target });

    const interests = (tg.flexible_spec || []).flatMap((x: any) => Object.values(x || {}).flat() as any[]).filter((x: any) => x?.name);
    if (interests.length && !adv) add('interests_narrow', { status: 'warn', now: `חובה: ${interests.length} תחומים`, text: `תחומי עניין כתנאי חובה: ${interests.slice(0, 6).map((x: any) => x.name).join(', ')}. עם Advantage+ Audience הם הופכים להצעה.`, target, fix: { label: '✅ להפוך להצעה (Advantage+ Audience)', action: 'set_adset_advantage_audience', campaignId: s.campaign_id, targetId: s.id, params: { enabled: true }, what: `Advantage+ Audience בסט "${s.name}"` } });
    else if (interests.length) add('interests_narrow', { status: 'ok', text: `תחומי עניין כהצעה בלבד (${interests.length}).`, target });

    const radii = [...(geo.cities || []), ...(geo.custom_locations || [])].map((x: any) => ({ name: x.name || x.address_string || 'נקודה', km: x.distance_unit === 'mile' ? n0(x.radius) * 1.609 : n0(x.radius) }));
    const small = radii.filter(r => r.km > 0 && r.km < 8);
    if (small.length && !adv && radii.every(r => r.km < 8)) add('radius', { status: 'warn', now: small.map(r => `${r.name} ${Math.round(r.km)} ק"מ`).join(', '), text: `רדיוס קטן: ${small.map(r => `${r.name} ${Math.round(r.km)} ק"מ`).join(', ')}.`, target });
    else if (radii.length) add('radius', { status: 'ok', text: radii.map(r => `${r.name}${r.km ? ` ${Math.round(r.km)} ק"מ` : ''}`).join(', '), target });

    const ex = tg.excluded_custom_audiences || [];
    if (ex.length) add('exclusions', { status: 'info', text: `מוחרגים: ${ex.map((a: any) => a.name || a.id).join(', ')}.`, target });

    // placements
    if (tg.publisher_platforms?.includes('audience_network')) add('audience_network', { status: 'warn', now: 'דולק', text: 'הסט מוצג גם ב-Audience Network.', target, fix: { label: '✅ להסיר את Audience Network', action: 'remove_audience_network', campaignId: s.campaign_id, targetId: s.id, params: {}, what: `הסרת Audience Network מהסט "${s.name}"` } });
    else if (!tg.publisher_platforms) add('audience_network', { status: 'info', now: 'אוטומטי (כולל)', text: 'מיקומים אוטומטיים (Advantage+ placements) - כוללים גם Audience Network. אם מגיעים לידים לא אמיתיים - להסיר.', target, fix: { label: '✅ להסיר את Audience Network', action: 'remove_audience_network', campaignId: s.campaign_id, targetId: s.id, params: {}, what: `הסרת Audience Network מהסט "${s.name}"` } });
    else add('audience_network', { status: 'ok', now: 'כבוי', text: `רק ${tg.publisher_platforms.join(', ')}.`, target });

    // bidding / optimisation / learning
    if (['LOWEST_COST_WITH_BID_CAP', 'COST_CAP', 'LOWEST_COST_WITH_MIN_ROAS'].includes(s.bid_strategy) || n0(s.bid_amount) > 0)
      add('bid_cap', { status: 'warn', now: 'יש הגבלה', text: `הגבלת מחיר: ${s.bid_strategy || ''}${s.bid_amount ? ` (${accMoney(s.bid_amount)})` : ''}. אם ההפצה תקועה - זה החשוד הראשון.`, target });
    else add('bid_cap', { status: 'ok', now: 'אין הגבלה', text: 'בלי הגבלת מחיר (מחיר נמוך ביותר).', target });
    const camp = camps.find((c: any) => c.id === s.campaign_id);
    const leadCampaign = /LEAD/.test(camp?.objective || '') || s.destination_type === 'ON_AD';
    if (leadCampaign && s.optimization_goal && !['LEAD_GENERATION', 'QUALITY_LEAD', 'OFFSITE_CONVERSIONS', 'CONVERSATIONS', 'QUALITY_CALL'].includes(s.optimization_goal))
      add('optimization_goal', { status: 'warn', now: s.optimization_goal, text: `קמפיין לידים שמבצע אופטימיזציה ל-${s.optimization_goal} - מטא תחפש ${s.optimization_goal === 'LINK_CLICKS' ? 'לוחצים' : 'חשיפות'}, לא אנשים שמשאירים פרטים.`, target });
    else if (s.optimization_goal) add('optimization_goal', { status: 'ok', now: 'לידים', text: `אופטימיזציה ל-${s.optimization_goal}.`, target });
    const ls = s.learning_stage_info?.status;
    if (ls === 'FAIL') add('learning', { status: 'warn', now: 'למידה מוגבלת', text: 'למידה מוגבלת - מעט מדי תוצאות. בדרך כלל: להרחיב קהל, לאחד סטים או להגדיל תקציב.', target });
    else if (ls === 'LEARNING') add('learning', { status: 'info', now: 'בלמידה', text: 'בשלב למידה - לא לשנות את הסט כמה ימים.', target });
    else if (ls) add('learning', { status: 'ok', now: 'יצא מלמידה', text: 'יצא משלב הלמידה.', target });
    if (s.end_time) {
      const left = (new Date(s.end_time).getTime() - Date.now()) / 86400000;
      if (left < 3) add('end_dates', { status: left < 0 ? 'fail' : 'warn', text: left < 0 ? 'תאריך הסיום של הסט עבר.' : `נשארו ${Math.max(0, Math.floor(left))} ימים עד סיום הסט.`, target });
    }
    const f = freq.get(s.id);
    if (f != null) add('frequency', { status: f > 4 ? 'warn' : 'ok', now: String(r2(f)), text: `תדירות ב-7 ימים: ${r2(f)}${f > 4 ? ' - הקהל ראה את המודעות הרבה; מודעות חדשות או קהל רחב יותר.' : ''}`, target });
    if (s.issues_info?.length) add('campaign_state', { status: 'fail', text: `בסט "${s.name}": ${s.issues_info.map((i: any) => i.error_message || i.error_summary).join(' · ')}`, target });
  }
  if (!runningSets.length && camps.length) add('audience_and', { status: 'skip', text: 'אין סטים פעילים לבדיקה.' });
  ['audience_and', 'radius', 'interests_narrow', 'exclusions'].forEach(id => { if (!res.has(id)) add(id, { status: id === 'exclusions' ? 'ok' : 'ok', text: id === 'exclusions' ? 'אין החרגות.' : id === 'interests_narrow' ? 'אין תחומי עניין מחייבים.' : 'אין מה לבדוק.' }); });

  // CTR / CPM yesterday vs the week before (all campaigns)
  {
    const yRows = daily.data.filter((r: any) => r.date_start === yesterday);
    const wRows = daily.data.filter((r: any) => days7.includes(r.date_start));
    const agg = (rows: any[]) => { const imp = rows.reduce((a, r) => a + n0(r.impressions), 0), clk = rows.reduce((a, r) => a + linkClicks(r), 0), sp = rows.reduce((a, r) => a + n0(r.spend), 0); return { ctr: imp ? clk / imp : 0, cpm: imp ? (sp / imp) * 1000 : 0, imp }; };
    const a = agg(yRows), b = agg(wRows);
    if (a.imp > 1000 && b.imp > 5000) {
      const ctrCh = b.ctr ? a.ctr / b.ctr - 1 : 0, cpmCh = b.cpm ? a.cpm / b.cpm - 1 : 0;
      add('ctr_cpm', { status: ctrCh < -0.35 || cpmCh > 0.5 ? 'warn' : 'ok', text: `אתמול: CTR ${r2(a.ctr * 100)}% (שבוע ${r2(b.ctr * 100)}%), CPM ${money(toTarget(a.cpm))} (שבוע ${money(toTarget(b.cpm))}).` });
    } else add('ctr_cpm', { status: 'info', text: 'מעט מדי חשיפות להשוואה.' });
  }

  // audience sizes (≤6 sets) and the custom audiences used
  const sizeTargets = runningSets.slice(0, 6);
  const [sizes, audiences] = await Promise.all([
    Promise.all(sizeTargets.map((s: any) => gget(`${s.id}/delivery_estimate`, token, { optimization_goal: s.optimization_goal || 'LEAD_GENERATION' }).catch(() => null))),
    customIds.size ? gget('', token, { ids: [...customIds].slice(0, 25).join(','), fields: 'name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status' }) : Promise.resolve(null),
  ]);
  sizeTargets.forEach((s: any, i: number) => {
    const d = sizes[i]?.data?.data?.[0];
    const target = { type: 'adset' as const, id: s.id, name: `${s.name} (${campName(s.campaign_id)})` };
    if (!sizes[i]?.ok || !d) { add('audience_size', { status: 'info', text: `מטא לא החזירה הערכה (${sizes[i] ? metaErr(sizes[i]!.data) : 'שגיאה'}).`, target }); return; }
    const lo = n0(d.estimate_mau_lower_bound), hi = n0(d.estimate_mau_upper_bound);
    add('audience_size', { status: hi && hi < 10000 ? 'fail' : hi && hi < 50000 ? 'warn' : 'ok', now: `${Math.round(lo / 1000)}K-${Math.round(hi / 1000)}K`, text: `${lo.toLocaleString('he-IL')}-${hi.toLocaleString('he-IL')} אנשים בחודש.${hi && hi < 50000 ? ' קהל קטן - להרחיב רדיוס / להפעיל Advantage+ Audience / להוריד תנאים.' : ''}`, target });
  });
  if (audiences?.ok) {
    for (const a of Object.values(audiences.data || {}) as any[]) {
      const size = n0(a.approximate_count_upper_bound) || n0(a.approximate_count_lower_bound);
      const bad = a.delivery_status?.code && Number(a.delivery_status.code) >= 300;
      const target = { type: 'account' as const, id: a.id, name: a.name };
      add('custom_audience_health', { status: bad || (size > 0 && size < 1000) ? 'warn' : 'ok', text: `${a.name}${a.subtype ? ` (${a.subtype})` : ''}: ${size ? `בערך ${size.toLocaleString('he-IL')} אנשים` : 'גודל לא ידוע'}${bad ? ` · ${a.delivery_status.description || 'מטא סימנה בעיה'}` : ''}.`, target });
    }
  } else if (!customIds.size) add('custom_audience_health', { status: 'ok', text: 'אין קהלים מותאמים בסטים הפעילים.' });

  // ---- ads ----
  for (const s of runningSets) {
    const own = adsAll.filter((a: any) => a.adset_id === s.id);
    const active = own.filter((a: any) => ACTIVE_STATES.includes(a.effective_status));
    const target = { type: 'adset' as const, id: s.id, name: `${s.name} (${campName(s.campaign_id)})` };
    if (!active.length) add('adset_active_ads', { status: 'fail', now: '0', text: 'אין בסט אף מודעה פעילה.', target });
    else add('adset_active_ads', { status: active.length === 1 ? 'info' : 'ok', now: String(active.length), text: `${active.length} מודעות פעילות${active.length === 1 ? ' - מודעה אחת נשחקת מהר, כדאי עוד 2-3' : ''}.`, target });
  }
  for (const a of adsAll) {
    const target = { type: 'ad' as const, id: a.id, name: `${a.name} (${campName(a.campaign_id)})` };
    if (a.effective_status === 'DISAPPROVED' || a.effective_status === 'WITH_ISSUES' || a.issues_info?.length) {
      const fb = a.ad_review_feedback?.global ? Object.entries(a.ad_review_feedback.global).map(([k, v]) => `${k}: ${v}`).join(' · ') : '';
      add('ads_rejected', { status: 'fail', now: a.effective_status === 'DISAPPROVED' ? 'נדחתה' : 'בעיה', text: `${a.effective_status === 'DISAPPROVED' ? 'נדחתה' : 'יש בעיה'}${fb ? ` - ${fb}` : ''}${a.issues_info?.length ? ` - ${a.issues_info.map((i: any) => i.error_message || i.error_summary).join(' · ')}` : ''}`.slice(0, 400), target });
    }
    if (a.effective_status === 'PENDING_REVIEW' || a.effective_status === 'IN_PROCESS') {
      const hrs = (Date.now() - new Date(a.updated_time || a.created_time).getTime()) / 3600000;
      add('ads_pending', { status: hrs > 24 ? 'warn' : 'info', now: `${Math.round(hrs)} שעות`, text: `בבדיקה של מטא ${Math.round(hrs)} שעות.`, target });
    }
  }
  if (!res.has('ads_rejected')) add('ads_rejected', { status: 'ok', now: 'אין', text: 'אין מודעות שנדחו.' });
  if (!res.has('ads_pending')) add('ads_pending', { status: 'ok', now: 'אין', text: 'אין מודעות בבדיקה.' });

  // ---- lead forms ----
  const formIds = new Set<string>();
  const formAds = new Map<string, string[]>();
  const formAdIds = new Map<string, string[]>();
  for (const a of adsAll.filter((x: any) => ACTIVE_STATES.includes(x.effective_status))) {
    for (const f of formIdsIn(a.creative)) { formIds.add(f); formAds.set(f, [...(formAds.get(f) || []), a.name]); formAdIds.set(f, [...(formAdIds.get(f) || []), a.id]); }
  }
  if (!formIds.size) {
    ['form_verification', 'form_higher_intent', 'form_questions', 'form_status'].forEach(id => add(id, { status: 'skip', text: 'אין במודעות הפעילות טופס לידים של מטא (קמפיין לאתר / וואטסאפ, או טופס שלא נמצא במודעה).' }));
  } else {
    const fields = ['id', 'name', 'status', 'locale', 'questions', 'is_optimized_for_quality', 'privacy_policy_url', 'thank_you_page', 'context_card', 'leads_count', 'block_display_for_non_targeted_viewer'];
    for (const fid of [...formIds].slice(0, 8)) {
      let r = page ? await readNode(fid, page.accessToken, fields) : { ok: false, data: null, error: 'אין טוקן דף' } as any;
      if (!r.ok) r = await readNode(fid, token, fields);
      const usedBy = (formAds.get(fid) || []).slice(0, 3).join(', ');
      if (!r.ok) { ['form_verification', 'form_status'].forEach(id => add(id, { status: 'info', text: `לא הצלחתי לקרוא את הטופס ${fid} (${r.error}) - לבדוק ידנית במנהל המודעות. משמש את: ${usedBy}` })); continue; }
      const f = r.data;
      const otp = await formOtp(fid, [page?.accessToken, token].filter(Boolean) as string[]); // Meta's own answer (v27)
      const target = { type: 'form' as const, id: fid, name: f.name || fid };
      add('form_status', { status: f.status && f.status !== 'ACTIVE' ? 'fail' : 'ok', now: f.status && f.status !== 'ACTIVE' ? f.status : 'פעיל', text: `"${f.name}": ${f.status || 'פעיל'} · משמש את: ${usedBy}`, target });
      const ver = otp === 'OTP_REQUIRED' ? ['חובה'] : otp ? [] : verificationIn(f);
      if (otp === 'NOT_ENABLED') add('form_verification', { status: 'ok', now: 'כבוי', text: `"${f.name}": מטא מאשרת שאין אימות SMS.`, target });
      else if (otp === 'OTP_OPTIONAL') add('form_verification', { status: 'warn', now: 'רשות', text: `"${f.name}": אימות SMS מוצע ללקוח, לא חובה. עדיף טופס בלי זה.`, target });
      else if (ver.length) add('form_verification', { status: 'fail', now: 'דולק', text: `בטופס "${f.name}" מופעל אימות טלפון (${ver.slice(0, 2).join(' · ')}). זה מוריד את הלידים כמעט לאפס - לשכפל את הטופס בלי אימות SMS ולהחליף במודעות (טופס קיים לא ניתן לעריכה במטא).`, target });
      else if (f.is_optimized_for_quality) add('form_verification', { status: 'warn', now: 'לא ידוע (טופס כוונה גבוהה)', text: `"${f.name}" הוא טופס "כוונה גבוהה" - ושם מטא מאפשרת אימות SMS. מטא לא מחזירה דרך ה-API אם האימות דולק, אז אי אפשר לאשר מכאן שהוא כבוי: לפתוח את הטופס במנהל המודעות ולוודא. גם "אחוז ההמרה" למעלה יקפוץ אם הוא חוסם.`, target });
      else add('form_verification', { status: 'ok', now: 'כבוי', text: `"${f.name}" - טופס רגיל (כמות גבוהה), בלי אימות SMS.`, target });
      add('form_higher_intent', { status: f.is_optimized_for_quality ? 'warn' : 'ok', now: f.is_optimized_for_quality ? 'כוונה גבוהה' : 'כמות גבוהה', text: f.is_optimized_for_quality ? `"${f.name}": כוונה גבוהה - מסך אישור נוסף לפני שליחה. פחות לידים, יותר איכותיים. אם הכמות חשובה יותר - טופס "כמות גבוהה".` : `"${f.name}": כמות גבוהה (בלי מסך אישור).`, target });
      const qs: any[] = f.questions || [];
      const typed = qs.filter(q => !PREFILL.includes(String(q.type || '').toUpperCase()));
      add('form_questions', { status: qs.length > 6 || typed.length > 2 ? 'warn' : 'ok', now: `${qs.length} שאלות, ${typed.length} פתוחות`, text: `"${f.name}": ${qs.length} שאלות, ${typed.length} שהלקוח מקליד/בוחר בעצמו${typed.length ? ` (${typed.slice(0, 4).map(q => q.label || q.key || q.type).join(', ')})` : ''}.`, target });
    }
  }

  // ---- connections: the Page's leadgen subscription, the pixel ----
  if (!page) add('leadgen_webhook', { status: formIds.size ? 'warn' : 'skip', text: 'אין בפורטל FB_PAGE_ID / טוקן דף - אי אפשר לבדוק שהלידים מהטופס נשלחים ל-CRM.' });
  else {
    const sub = await gget(`${page.pageId}/subscribed_apps`, page.accessToken, { fields: 'id,name,subscribed_fields' });
    if (!sub.ok) add('leadgen_webhook', { status: 'info', text: `לא הצלחתי לבדוק (${metaErr(sub.data)}).` });
    else {
      const apps = (sub.data?.data || []) as any[];
      const lead = apps.filter(a => (a.subscribed_fields || []).includes('leadgen'));
      // with a Page token Meta lists only the token's own app — a webhook of another app (the one that sends
      // the CRM its leads) isn't shown. The real test is whether Meta leads reach the CRM (Haim, 2026-12-14).
      const crmMeta = n0(crmY?.leads) + n0(crmT?.leads) + n0(crmW?.leads);
      if (!lead.length && crmMeta > 0) add('leadgen_webhook', { status: 'ok', now: 'מחובר', text: `לידים ממטא מגיעים ל-CRM (${crmMeta} בשבוע האחרון). הטוקן של הדף לא מראה את האפליקציה שמחוברת - זה רגיל כשהחיבור הוא דרך אפליקציה אחרת.`, target: { type: 'page', id: page.pageId, name: 'הדף העסקי' } });
      else if (!lead.length && formIds.size && crm && n0(y.leads) + n0(t.leads) === 0) add('leadgen_webhook', { status: 'info', now: 'לא ידוע', text: 'אין עדיין לידים לבדוק לפיהם שהחיבור עובד, והטוקן של הדף לא מראה אפליקציה מחוברת.', target: { type: 'page', id: page.pageId, name: 'הדף העסקי' } });
      else add('leadgen_webhook', { status: lead.length ? 'ok' : formIds.size ? 'fail' : 'warn', now: lead.length ? 'מחובר' : 'לא מחובר', text: lead.length ? `מחובר: ${lead.map(a => a.name || a.id).join(', ')}.` : `אף אפליקציה לא רשומה ל-leadgen של הדף${apps.length ? ` (רשומות: ${apps.map(a => a.name || a.id).join(', ')})` : ''} - לידים מהטופס לא יגיעו אוטומטית ל-CRM.`, target: { type: 'page', id: page.pageId, name: 'הדף העסקי' } });
    }
  }
  const pixelIds = [...new Set(runningSets.map((s: any) => s.promoted_object?.pixel_id).filter(Boolean))] as string[];
  if (!pixelIds.length) add('pixel', { status: 'skip', text: 'אין סט פעיל שמבצע אופטימיזציה לפי פיקסל.' });
  for (const pid of pixelIds.slice(0, 3)) {
    const px = await gget(pid, token, { fields: 'name,last_fired_time,is_unavailable' });
    const last = px.data?.last_fired_time ? new Date(px.data.last_fired_time) : null;
    const hrs = last ? (Date.now() - last.getTime()) / 3600000 : null;
    add('pixel', { status: !px.ok ? 'info' : hrs == null || hrs > 48 ? 'fail' : hrs > 24 ? 'warn' : 'ok', now: hrs == null ? 'אין אירועים' : `לפני ${Math.round(hrs)} שעות`, text: !px.ok ? `לא הצלחתי לקרוא את הפיקסל ${pid}.` : `${px.data.name || pid}: ${last ? `אירוע אחרון לפני ${Math.round(hrs!)} שעות` : 'לא שלח אירועים'}.`, target: { type: 'account', id: pid, name: px.data?.name || pid } });
  }

  // a link to the exact place in Meta where each problem is fixed, with this business's own ids
  addLinks(res, { act: String(accountId).replace(/^act_/, ''), pageId: page?.pageId, businessId: acc.business?.id, formAdIds });
  return finish(res, { at, targets, numbers, account: { id: accountId, name: acc.name, currency } });
}

// Deep links into Ads Manager / Business Suite / Events Manager for the "how to fix it yourself" part
// (Haim, 2026-12-14 — "give me a link to that place, with all my ids, so I don't have to work hard").
// Meta's URLs aren't documented and change: each link opens the closest stable screen, filtered to the object.
export function addLinks(res: Map<string, Finding[]>, ids: { act: string; pageId?: string; businessId?: string; formAdIds?: Map<string, string[]> }) {
  const am = 'https://adsmanager.facebook.com/adsmanager/manage';
  const act = ids.act;
  const biz = ids.businessId ? `business_id=${ids.businessId}` : '';
  const q = (...p: string[]) => p.filter(Boolean).join('&');
  const L = {
    campaigns: { label: 'מנהל המודעות · הקמפיינים', url: `${am}/campaigns?${q(`act=${act}`, biz)}` },
    campaign: (id: string) => ({ label: 'פתח את הקמפיין לעריכה', url: `${am}/campaigns/edit?${q(`act=${act}`, biz, `selected_campaign_ids=${id}`)}` }),
    adset: (id: string) => ({ label: 'פתח את הסט לעריכה', url: `${am}/adsets/edit?${q(`act=${act}`, biz, `selected_adset_ids=${id}`)}` }),
    ad: (id: string) => ({ label: 'פתח את המודעה לעריכה', url: `${am}/ads/edit?${q(`act=${act}`, biz, `selected_ad_ids=${id}`)}` }),
    billing: { label: 'חיוב ותשלומים של החשבון', url: `https://business.facebook.com/billing_hub/accounts/details?${q(`asset_id=${act}`, biz)}` },
    accountSettings: { label: 'הגדרות חשבון המודעות', url: `https://business.facebook.com/settings/ad-accounts/${act}?${biz}` },
    forms: ids.pageId ? { label: 'ספריית הטפסים של הדף', url: `https://business.facebook.com/latest/instant_forms?asset_id=${ids.pageId}${biz ? `&${biz}` : ''}` } : null,
    leadsAccess: { label: 'גישה ללידים (CRM מחוברים)', url: `https://business.facebook.com/settings/leads-accesses${ids.businessId ? `?business_id=${ids.businessId}` : ''}` },
    apps: { label: 'האפליקציה במטא למפתחים · Webhooks', url: 'https://developers.facebook.com/apps/' },
    systemUsers: { label: 'משתמשי מערכת (טוקן)', url: `https://business.facebook.com/settings/system-users${ids.businessId ? `?business_id=${ids.businessId}` : ''}` },
    pixel: (id: string) => ({ label: 'הפיקסל במנהל האירועים', url: `https://business.facebook.com/events_manager2/list/pixel/${id}/overview${biz ? `?${biz}` : ''}` }),
    crm: { label: 'ה-CRM', url: 'https://crm.smartesek.com' },
  };
  const byTarget = (f: Finding): Link[] => {
    const t = f.target;
    if (!t) return [];
    if (t.type === 'campaign') return [L.campaign(t.id)];
    if (t.type === 'adset') return [L.adset(t.id)];
    if (t.type === 'ad') return [L.ad(t.id)];
    if (t.type === 'form') {
      const ads = (ids.formAdIds?.get(t.id) || []).slice(0, 2);
      return [...ads.map((a, i) => ({ ...L.ad(a), label: `פתח מודעה עם הטופס${ads.length > 1 ? ` ${i + 1}` : ''} (שם מחליפים טופס)` })), ...(L.forms ? [L.forms] : [])];
    }
    return [];
  };
  const byCheck: Record<string, (f: Finding) => (Link | null)[]> = {
    account_status: () => [L.billing, L.accountSettings],
    spend_cap: () => [L.billing],
    token: () => [L.systemUsers],
    leadgen_webhook: () => [L.leadsAccess, L.apps],
    pixel: f => (f.target?.id ? [L.pixel(f.target.id)] : []),
    crm_reachable: () => [L.crm],
    crm_match: () => [L.leadsAccess, L.crm],
    leads_yesterday: () => [L.campaigns], leads_today: () => [L.campaigns], cpl_yesterday: () => [L.campaigns], cpl_trend: () => [L.campaigns],
    conversion_drop: () => [L.campaigns, L.forms], budget_vs_target: () => [L.campaigns],
  };
  for (const [checkId, findings] of res) {
    for (const f of findings) {
      if (f.status === 'ok' || f.status === 'skip') continue;
      const links = [...byTarget(f), ...(byCheck[checkId]?.(f) || [])].filter(Boolean) as Link[];
      const seen = new Set<string>();
      const uniq = links.filter(l => (seen.has(l.url) ? false : (seen.add(l.url), true)));
      if (!uniq.length) uniq.push(L.campaigns);
      f.links = uniq.slice(0, 3);
    }
  }
}

function finish(res: Map<string, Finding[]>, meta: any) {
  const checks: CheckResult[] = CHECKS.map(c => {
    const findings = res.get(c.id) || [];
    return { id: c.id, status: findings.length ? worst(findings) : 'skip', findings };
  });
  const count = (s: Status) => checks.filter(c => c.status === s).length;
  // v: 2 = every finding carries `now` (the screen re-runs an older stored run by itself)
  return { ...meta, v: 3, checks, summary: { fail: count('fail'), warn: count('warn'), ok: count('ok'), info: count('info'), skip: count('skip') } };
}

// ---------- store / read ----------

async function store(result: any, trigger: string) {
  const p = await tables();
  const r = await p.query(`INSERT INTO mk_health_checks (tenant_id, day, trigger, created_by, result) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id, created_at`,
    [currentTenant(), israelToday(), trigger, currentUser()?.email || 'מערכת', JSON.stringify(result)]);
  return { id: Number(r.rows[0].id), createdAt: r.rows[0].created_at, trigger, ...result };
}
export async function latestHealth(maxAgeHours = 36): Promise<any | null> {
  if (!db()) return null;
  const p = await tables();
  const r = (await p.query(`SELECT * FROM mk_health_checks WHERE tenant_id = $1 AND created_at > now() - ($2 || ' hours')::interval ORDER BY id DESC LIMIT 1`, [currentTenant(), String(maxAgeHours)])).rows[0];
  return r ? { id: Number(r.id), createdAt: r.created_at, trigger: r.trigger, fixes: r.fixes || {}, ...r.result } : null;
}
export async function runAndStore(trigger: string) {
  const result = await runHealthCheck();
  return db() ? store(result, trigger) : { id: null, trigger, ...result };
}

// ---------- WhatsApp text (the morning message, and נועם's "🩺 בדיקת תקינות") ----------

export function healthText(h: any): string {
  const title = (id: string) => CHECKS.find(c => c.id === id)?.title || id;
  const n = h.numbers;
  const sym = n?.targetCurrency === 'ILS' ? '₪' : '$';
  const m = (v: any) => (v == null ? '—' : `${sym}${r2(Number(v)).toLocaleString('he-IL')}`);
  const fails = h.checks.filter((c: any) => c.status === 'fail'), warns = h.checks.filter((c: any) => c.status === 'warn');
  const head = fails.length ? `🔴 *בדיקה יומית: ${fails.length} תקלות*` : warns.length ? `🟡 *בדיקה יומית: תקין, ${warns.length} דברים לבדוק*` : '🟢 *בדיקה יומית: הכל תקין*';
  const lines = [head];
  if (n) {
    lines.push('', `*אתמול:* ${n.yesterday.leads} לידים (יעד ${h.targets.leadsPerDay}) · ${m(n.yesterday.cpl)} לליד · הוצאה ${m(n.yesterday.spend)}`);
    lines.push(`*היום עד עכשיו:* ${n.today.leads} לידים · הוצאה ${m(n.today.spend)}`);
    lines.push(`*שבוע:* ${n.week.perDay} לידים ביום בממוצע · ${m(n.week.cpl)} לליד`);
  }
  const bad = (c: any, s: Status) => c.findings.filter((f: any) => f.status === s).slice(0, 2).map((f: any) => `   ${f.target?.name ? `${f.target.name}: ` : ''}${f.text}`.slice(0, 300));
  if (fails.length) lines.push('', '🔴 *תקלות:*', ...fails.flatMap((c: any) => [`• *${title(c.id)}*`, ...bad(c, 'fail')]));
  if (warns.length) lines.push('', '🟡 *לבדוק:*', ...warns.slice(0, 6).map((c: any) => `• ${title(c.id)}`));
  if (fails.length || warns.length) lines.push('', 'הפירוט והתיקון בלחיצה: מערכת השיווק ← 📣 ממומן ← 🧠 האנליסט ← 🩺 תקינות');
  return lines.join('\n').slice(0, 3800);
}

// the morning message as the business set it: the summary and / or the self-test (null = nothing to send)
export async function morningText(result: any | null, rs?: ReportSettings): Promise<string | null> {
  const s = rs || await getReport();
  const parts: string[] = [];
  if (s.summary) { const t = await summaryText(result?.targets).catch(() => null); parts.push(t || '📅 סיכום בוקר: לא הצלחתי לקרוא כרגע את ה-CRM.'); }
  const problems = result && (result.summary.fail || result.summary.warn);
  if (result && (s.health === 'always' || (s.health === 'problems' && problems))) parts.push(healthText(result));
  return parts.length ? parts.join('\n\n━━━━━━━━━━\n\n').slice(0, 3900) : null;
}

async function sendHealth(id: number, result: any) {
  const p = await tables();
  const approvers = await summaryRecipients('campaigns');
  if (!approvers.length) return { skipped: 'off (settings)' };
  const text = await morningText(result);
  if (!text) return { skipped: 'nothing-to-send (settings)' };
  const claim = (await p.query(`UPDATE mk_health_checks SET wa_sent_at = now() WHERE id = $1 AND tenant_id = $2 AND wa_sent_at IS NULL RETURNING id`, [id, currentTenant()])).rows[0];
  if (!claim) return { skipped: 'sent' };
  const out: any[] = [];
  for (const a of approvers) {
    const r = await sendToOwner(a.phone, [{ text }], `סיכום הבוקר של הקמפיינים${result.summary.fail ? ` · ${result.summary.fail} תקלות` : ''}`).catch((e: any) => ({ ok: false, error: e?.message }));
    out.push({ name: a.name, ok: r.ok, error: (r as any).error });
  }
  await p.query(`UPDATE mk_health_checks SET wa_result = $2::jsonb WHERE id = $1`, [id, JSON.stringify(out)]);
  return { sent: out.filter(x => x.ok).length, of: out.length };
}

// the daily run: every business with an ads token (the pilot always), once per Israel day
export async function dailyHealth() {
  if (!db()) return [];
  const p = await tables();
  const tenants = new Set<string>([OPTICS_TENANT]);
  for (const t of ['mk_wa_settings', 'mk_analyst_reports', 'mk_health_settings']) {
    if (!(await p.query(`SELECT to_regclass($1) AS t`, [t])).rows[0]?.t) continue;
    (await p.query(`SELECT DISTINCT tenant_id FROM ${t}`)).rows.forEach((r: any) => r.tenant_id && tenants.add(String(r.tenant_id)));
  }
  return Promise.all([...tenants].map(tenantId => runWithTenant({ tenantId, email: 'מערכת (בדיקה יומית)', role: 'system' }, async () => {
    try {
      if (!(await adsCredsForCurrentBusiness())) return { tenantId, skipped: 'no-ads-token' };
      const done = (await p.query(`SELECT id FROM mk_health_checks WHERE tenant_id = $1 AND day = $2 AND trigger = 'daily' LIMIT 1`, [tenantId, israelToday()])).rows[0];
      if (done) return { tenantId, skipped: 'already-today' };
      const h = await runAndStore('daily');
      const wa = await sendHealth(Number(h.id), h);
      return { tenantId, id: h.id, summary: h.summary, wa };
    } catch (e: any) { return { tenantId, error: e?.message }; }
  })));
}

// ---------- routes ----------

export function registerHealthCron(app: express.Express) {
  app.get('/api/cron/health', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret ? req.headers.authorization !== `Bearer ${secret}` : !String(req.headers['user-agent'] || '').includes('vercel-cron')) return res.status(401).json({ success: false });
    try { res.json({ success: true, results: await dailyHealth() }); } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
}

export function registerHealthRoutes(app: express.Express) {
  const meta = { checks: CHECKS, areas: AREAS };
  app.get('/api/health-check/latest', async (_req, res) => {
    try { res.json({ success: true, ...meta, latest: await latestHealth(24 * 7), targets: await getTargets(), report: await getReport(), autoSend: db() ? (await getSummaries()).campaigns : null }); }
    catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
  app.post('/api/health-check/run', async (_req, res) => {
    try { res.json({ success: true, ...meta, latest: await runAndStore('manual') }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.put('/api/health-check/targets', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const t = cleanTargets(req.body || {});
      const p = await tables();
      await p.query(`INSERT INTO mk_health_settings (tenant_id, targets, updated_by) VALUES ($1, $2::jsonb, $3) ON CONFLICT (tenant_id) DO UPDATE SET targets = EXCLUDED.targets, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [currentTenant(), JSON.stringify(t), currentUser()?.email || 'unknown']);
      res.json({ success: true, targets: t });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
  // the morning message: its settings, a preview, and "send now" (works also while the automatic one is
  // off) to the people picked for it, else to every approver
  app.put('/api/health-check/report', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const r = cleanReport(req.body || {});
      const p = await tables();
      await p.query(`INSERT INTO mk_health_settings (tenant_id, targets, report, updated_by) VALUES ($1, $2::jsonb, $3::jsonb, $4) ON CONFLICT (tenant_id) DO UPDATE SET report = EXCLUDED.report, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [currentTenant(), JSON.stringify(await getTargets()), JSON.stringify(r), currentUser()?.email || 'unknown']);
      res.json({ success: true, report: r });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
  app.post('/api/health-check/report/preview', async (req, res) => {
    try {
      const text = await morningText(await latestHealth(36), req.body?.summary !== undefined ? cleanReport(req.body) : undefined);
      res.json({ success: true, text: text || '(לפי ההגדרות - לא תישלח הודעה)' });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
  app.post('/api/health-check/report/send', async (_req, res) => {
    try {
      const text = await morningText(await latestHealth(36));
      if (!text) return res.json({ success: false, error: 'לפי ההגדרות אין מה לשלוח' });
      const all = (await getSettings()).approvers, picked = (await getSummaries()).campaigns.to;
      const approvers = picked.length ? all.filter(a => picked.includes(a.phone.slice(-9))) : all;
      if (!approvers.length) return res.json({ success: false, error: 'אין מורשים בוואטסאפ - מוסיפים ב-⚙️ בראש "📣 ממומן"' });
      const out: any[] = [];
      for (const a of approvers) {
        const r = await sendToOwner(a.phone, [{ text }], 'סיכום הקמפיינים').catch((e: any) => ({ ok: false, error: e?.message }));
        out.push({ name: a.name || a.phone, ok: r.ok, error: (r as any).error });
      }
      res.json({ success: out.some(x => x.ok), results: out, error: out.filter(x => !x.ok).map(x => `${x.name}: ${x.error}`).join(' · ') || undefined });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
  // a finding's fix - taken from the stored run (never from the browser), claimed once per finding
  app.post('/api/health-check/:id/fix', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await tables();
      const id = Number(req.params.id);
      const checkId = String(req.body?.checkId || ''), idx = Number(req.body?.index);
      const key = `${checkId}:${idx}`;
      const row = (await p.query(`SELECT result, fixes FROM mk_health_checks WHERE id = $1 AND tenant_id = $2`, [id, currentTenant()])).rows[0];
      if (!row) return res.json({ success: false, error: 'הבדיקה לא נמצאה' });
      const fix: Fix | undefined = row.result?.checks?.find((c: any) => c.id === checkId)?.findings?.[idx]?.fix;
      if (!fix) return res.json({ success: false, error: 'אין תיקון לממצא הזה' });
      const claim = (await p.query(`UPDATE mk_health_checks SET fixes = fixes || jsonb_build_object($3::text, jsonb_build_object('state', 'running', 'at', now()::text))
        WHERE id = $1 AND tenant_id = $2 AND COALESCE(fixes->$3->>'state', '') NOT IN ('running', 'done') RETURNING id`, [id, currentTenant(), key])).rows[0];
      if (!claim) return res.json({ success: false, error: 'התיקון כבר בוצע או רץ כרגע' });
      const out = await executeChange({ action: fix.action, campaignId: fix.campaignId, targetId: fix.targetId, params: fix.params }, null, `בדיקה יומית: ${fix.what}`);
      const state = { state: out.success ? 'done' : 'failed', at: new Date().toISOString(), by: currentUser()?.email || '', error: out.error || null, note: out.note || null };
      const upd = await p.query(`UPDATE mk_health_checks SET fixes = fixes || jsonb_build_object($3::text, $4::jsonb) WHERE id = $1 AND tenant_id = $2 RETURNING fixes`, [id, currentTenant(), key, JSON.stringify(state)]);
      res.json({ success: !!out.success, error: out.error, note: out.note, fixes: upd.rows[0].fixes });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
