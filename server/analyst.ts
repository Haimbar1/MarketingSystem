// 🧠 The analyst (Haim, 2026-12-11 - "an analyst that follows the performance: leads, cost per lead,
// cost per lead that books; gets all the campaign's build data - ad, size, audiences, campaign - and
// prepares an analysis, notes and suggestions. Next: other agents carry the suggestions out -
// copywriting, creative, campaign planning").
//
// One run = the whole ad account of the business, not one campaign:
//  1. COLLECT  (no AI) every campaign that spent in the last 30 days or is running (≤ MAX_CAMPAIGNS,
//     by spend): readCampaign (the optimizer's read - ad sets, ads, 7 / 30-day results, the CRM's
//     outcomes by period) + each ad's creative in full: every text / title / description, call to
//     action, and every picture's / video's size, aspect ratio and length. The numbers are computed
//     HERE, not by the AI: spend, leads, cost per lead, cost per booked exam, per buyer, ROAS of the
//     matured period, 7 days vs 30 days, and rule alerts (a cost jump, spend with no leads, ad
//     fatigue, learning limited, rejected ads, one ad per set, no video / no 9:16…).
//  2. THINK  (one AI call) the analyst reads all of it and writes a summary, notes per campaign, and
//     recommendations - each addressed to the agent that will carry it out in the next step:
//     copywriter ✍️, creative 🎨, campaign planner 🧭, optimizer 🔧 (budget / pause - the existing
//     "🔧 ניתוח והצעות לשיפור" executes those, with approval).
//  The two steps are separate requests (each well inside Vercel's 60s); the screen calls both, the
//  daily cron collects for every business and thinks while time is left - a report left "collected"
//  is thought through when the screen opens.
//
// Nothing here changes anything at Meta. A person marks each recommendation "להעביר לסוכן" (queued
// for the next stage's agents) or "לא רלוונטי". Stored in mk_analyst_reports.
import express from 'express';
import { adsCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { readCampaign, forAi, parseJson, gget, israelToday, shiftDay, type CampaignData } from './campaignOptimizer.js';
import { aiJson } from './ai.js';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser, runWithTenant, OPTICS_TENANT } from './tenant.js';
import { brandForAi } from './brand.js';
import { getSettings, sendToOwner } from './campaignChat.js';
import { cleanChange, executeChange, DIRECT } from './campaignPlanner.js';

const MAX_CAMPAIGNS = 5;
const num = (v: any) => (v == null || v === '' ? 0 : Number(v) || 0);
const who = () => currentUser()?.email || 'unknown';
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const div = (a: number | null | undefined, b: number | null | undefined) => (a != null && b ? round(a / b) : null);

export const AGENTS = {
  copywriter: { label: '✍️ קופירייטר', what: 'טקסטים, כותרות, תיאורים, הודעת הפתיחה בוואטסאפ' },
  creative: { label: '🎨 קריאייטיב', what: 'תמונות, סרטונים, קרוסלות, מידות ופורמטים' },
  campaign_planner: { label: '🧭 תכנון קמפיין', what: 'מבנה, קהלים, מיקומים, מטרה, קמפיין חדש לפייסבוק ואינסטגרם' },
  optimizer: { label: '🔧 תחזוקה ותקציב', what: 'תקציב, עצירה / הפעלה, גיל - מבוצע מ"ניתוח והצעות לשיפור" באישור' },
} as const;
type AgentId = keyof typeof AGENTS;

// ---------- tables ----------

let tableReady: Promise<void> | null = null;
export async function ensureAnalystTables() {
  const p = await ensureTables();
  if (!tableReady) {
    tableReady = p.query(`
      CREATE TABLE IF NOT EXISTS mk_analyst_reports (
        id BIGSERIAL PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        day TEXT NOT NULL,
        trigger TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        thought_at TIMESTAMPTZ,
        status TEXT NOT NULL,
        data JSONB NOT NULL,
        report JSONB,
        recommendations JSONB,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS mk_analyst_reports_t ON mk_analyst_reports (tenant_id, created_at DESC);
      ALTER TABLE mk_analyst_reports ADD COLUMN IF NOT EXISTS wa_sent_at TIMESTAMPTZ;
      ALTER TABLE mk_analyst_reports ADD COLUMN IF NOT EXISTS wa_result JSONB;
      ALTER TABLE mk_analyst_reports ADD COLUMN IF NOT EXISTS manual_changes JSONB;
      ALTER TABLE mk_analyst_reports ADD COLUMN IF NOT EXISTS progress JSONB;
      ALTER TABLE mk_analyst_reports ADD COLUMN IF NOT EXISTS chat JSONB;
    `).then(() => undefined).catch(e => { tableReady = null; throw e; });
  }
  await tableReady;
  return p;
}

// ---------- the creative in full ----------

const aspect = (w: number, h: number) => {
  if (!w || !h) return null;
  const r = w / h;
  const known: [string, number][] = [['9:16', 9 / 16], ['4:5', 4 / 5], ['1:1', 1], ['1.91:1', 1.91], ['16:9', 16 / 9], ['2:3', 2 / 3]];
  const best = known.reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a));
  return Math.abs(best[1] - r) < 0.04 ? best[0] : `${round(r, 2)}:1`;
};

export function creativeParts(c: any) {
  const afs = c?.asset_feed_spec, oss = c?.object_story_spec || {};
  const ld = oss.link_data || {}, vd = oss.video_data || {};
  const texts = (arr: any[] | undefined) => (arr || []).map((x: any) => String(x?.text || '')).filter(Boolean);
  const imageHashes = new Set<string>(), videoIds = new Set<string>();
  (afs?.images || []).forEach((x: any) => x?.hash && imageHashes.add(String(x.hash)));
  (afs?.videos || []).forEach((x: any) => x?.video_id && videoIds.add(String(x.video_id)));
  if (ld.image_hash) imageHashes.add(String(ld.image_hash));
  (ld.child_attachments || []).forEach((x: any) => { if (x?.image_hash) imageHashes.add(String(x.image_hash)); if (x?.video_id) videoIds.add(String(x.video_id)); });
  if (vd.video_id) videoIds.add(String(vd.video_id));
  if (c?.video_id) videoIds.add(String(c.video_id));
  const kind = afs ? 'flexible' : ld.child_attachments ? 'carousel' : videoIds.size ? 'video' : 'image';
  return {
    kind,
    bodies: afs ? texts(afs.bodies) : [ld.message || vd.message || c?.body].filter(Boolean).map(String),
    titles: afs ? texts(afs.titles) : [ld.name || vd.title || c?.title].filter(Boolean).map(String),
    descriptions: afs ? texts(afs.descriptions) : [ld.description || vd.link_description].filter(Boolean).map(String),
    cards: (ld.child_attachments || []).map((x: any) => ({ title: x?.name || '', description: x?.description || '' })),
    callToAction: afs?.call_to_action_types?.[0] || ld.call_to_action?.type || vd.call_to_action?.type || null,
    link: afs?.link_urls?.[0]?.website_url || ld.link || vd.call_to_action?.value?.link || null,
    placementRules: Array.isArray(afs?.asset_customization_rules) ? afs.asset_customization_rules.length : 0,
    imageHashes: [...imageHashes],
    videoIds: [...videoIds],
  };
}

// sizes of every picture (the ad account's image library) and every video (length + size)
async function mediaInfo(token: string, accountId: string, hashes: string[], videoIds: string[]) {
  const images = new Map<string, any>(), videos = new Map<string, any>();
  for (let i = 0; i < hashes.length; i += 50) {
    const q = { hashes: JSON.stringify(hashes.slice(i, i + 50)) };
    let r = await gget(`${accountId}/adimages`, token, { ...q, fields: 'hash,width,height,name,url,url_128' });
    if (!r.ok) r = await gget(`${accountId}/adimages`, token, { ...q, fields: 'hash,width,height,name' });
    (r.data?.data || []).forEach((x: any) => images.set(String(x.hash), { hash: String(x.hash), width: num(x.width), height: num(x.height), aspect: aspect(num(x.width), num(x.height)), name: x.name || '', url: x.url || null, thumb: x.url_128 || x.url || null }));
  }
  for (let i = 0; i < videoIds.length; i += 40) {
    const ids = videoIds.slice(i, i + 40).join(',');
    let r = await gget('', token, { ids, fields: 'length,title,format,picture,permalink_url' });
    if (!r.ok) r = await gget('', token, { ids, fields: 'length,title,format' });
    Object.entries(r.data || {}).forEach(([id, v]: [string, any]) => {
      if (!v || v.error) return;
      const f = (v.format || []).find((x: any) => x?.width && x?.height) || {};
      videos.set(id, { lengthSec: round(num(v.length), 1), width: num(f.width), height: num(f.height), aspect: aspect(num(f.width), num(f.height)), title: v.title || '', thumb: v.picture || null, url: v.permalink_url ? (String(v.permalink_url).startsWith('http') ? v.permalink_url : `https://www.facebook.com${v.permalink_url}`) : null });
    });
  }
  return { images, videos };
}

// ---------- the numbers (code, not AI) ----------

function campaignKpis(d: CampaignData) {
  const sum = (list: any[], k: string) => round(list.reduce((s, m) => s + num(m?.[k]), 0));
  const m7 = d.adsets.map(s => s.m7).filter(Boolean), m30 = d.adsets.map(s => s.m30).filter(Boolean);
  const rate = d.ilsRate || null;
  const ils = (v: number) => (rate ? round(v * rate) : null);
  const meta = (list: any[]) => {
    const spend = sum(list, 'spend'), leads = sum(list, 'leads');
    return { spend, spendIls: ils(spend), leads, cplIls: div(ils(spend), leads), impressions: sum(list, 'impressions'), clicks: sum(list, 'clicks') };
  };
  // CRM: this campaign's own leads (by name, like the dashboard's row) against its own spend
  const crm = (d.crm || []).map((p: any) => {
    const spend = p.campaignSpendIls, o = p.own || {};
    return {
      key: p.key, label: p.label, maturity: p.maturity, since: p.since, until: p.until, spendIls: spend,
      leads: o.leads ?? 0, booked: o.booked ?? 0, buyers: o.buyers ?? 0, revenue: o.revenue ?? 0,
      cplIls: div(spend, o.leads), costPerBookedIls: div(spend, o.booked), costPerBuyerIls: div(spend, o.buyers),
      bookRate: o.leads ? round((o.booked / o.leads) * 100, 0) : null,
      roas: p.maturity === 'early' || !spend ? null : round((o.revenue || 0) / spend, 1),
    };
  });
  return { last7: meta(m7), last30: meta(m30), crm };
}

type Alert = { level: 'high' | 'medium' | 'info'; campaignId: string; targetType: 'campaign' | 'adset' | 'ad'; targetId: string; targetName: string; text: string; agent: AgentId };

function alertsFor(d: CampaignData, k: ReturnType<typeof campaignKpis>, ads: any[]): Alert[] {
  const out: Alert[] = [];
  const cid = String(d.campaign.id), cname = d.campaign.name;
  const add = (a: Omit<Alert, 'campaignId'>) => out.push({ campaignId: cid, ...a });
  const cpl30 = k.last30.leads ? k.last30.spend / k.last30.leads : null;
  const cpl7 = k.last7.leads ? k.last7.spend / k.last7.leads : null;
  if (d.campaign.effective_status === 'WITH_ISSUES') add({ level: 'high', targetType: 'campaign', targetId: cid, targetName: cname, text: 'למטא יש בעיה בקמפיין (WITH_ISSUES) - לבדוק במנהל המודעות', agent: 'campaign_planner' });
  if (cpl7 && cpl30 && k.last7.leads >= 3 && cpl7 > cpl30 * 1.3)
    add({ level: 'high', targetType: 'campaign', targetId: cid, targetName: cname, text: `העלות לליד עלתה ב-${Math.round((cpl7 / cpl30 - 1) * 100)}% ב-7 הימים האחרונים לעומת 30 יום`, agent: 'creative' });
  if (k.last7.leads === 0 && cpl30 && k.last7.spend > cpl30 * 2)
    add({ level: 'high', targetType: 'campaign', targetId: cid, targetName: cname, text: 'שבוע של הוצאה בלי אף ליד', agent: 'campaign_planner' });
  const c7 = k.crm.find(p => p.key === 'last7'), c30 = k.crm.find(p => p.key === 'last30');
  if (c7?.costPerBookedIls && c30?.costPerBookedIls && c7.booked >= 2 && c7.costPerBookedIls > c30.costPerBookedIls * 1.3)
    add({ level: 'medium', targetType: 'campaign', targetId: cid, targetName: cname, text: `העלות לתור שנקבע עלתה ל-₪${c7.costPerBookedIls} (30 יום: ₪${c30.costPerBookedIls})`, agent: 'copywriter' });
  if (c30 && c30.leads >= 10 && c30.bookRate != null && c30.bookRate < 15)
    add({ level: 'medium', targetType: 'campaign', targetId: cid, targetName: cname, text: `רק ${c30.bookRate}% מהלידים קבעו תור ב-30 יום - הלידים לא איכותיים או שההצעה לא ברורה`, agent: 'copywriter' });
  for (const s of d.adsets) {
    if (s.effective_status !== 'ACTIVE') continue;
    if (s.learning_stage_info?.status === 'FAIL') add({ level: 'medium', targetType: 'adset', targetId: String(s.id), targetName: s.name, text: 'הסט תקוע ב"למידה מוגבלת" - מעט מדי אירועים לתקציב / לקהל', agent: 'campaign_planner' });
    const live = ads.filter(a => String(a.adsetId) === String(s.id) && a.status === 'ACTIVE');
    if (live.length === 1) add({ level: 'info', targetType: 'adset', targetId: String(s.id), targetName: s.name, text: 'רק מודעה פעילה אחת בסט - אין למטא בין מה לבחור', agent: 'creative' });
    if (live.length && !live.some(a => a.media.some((m: any) => m.type === 'video'))) add({ level: 'info', targetType: 'adset', targetId: String(s.id), targetName: s.name, text: 'אין סרטון באף מודעה פעילה בסט (רילס וסטוריז עובדים בעיקר עם וידאו)', agent: 'creative' });
    if (live.length && !live.some(a => a.media.some((m: any) => m.aspect === '9:16'))) add({ level: 'info', targetType: 'adset', targetId: String(s.id), targetName: s.name, text: 'אין חומר במידה 9:16 - בסטוריז / רילס המודעה נחתכת', agent: 'creative' });
  }
  for (const a of ads) {
    if (['DISAPPROVED', 'WITH_ISSUES'].includes(a.status)) add({ level: 'high', targetType: 'ad', targetId: a.id, targetName: a.name, text: 'המודעה נדחתה / עם בעיה אצל מטא', agent: 'copywriter' });
    if (a.status !== 'ACTIVE') continue;
    if (num(a.m7?.frequency) > 3) add({ level: 'medium', targetType: 'ad', targetId: a.id, targetName: a.name, text: `תדירות ${a.m7.frequency} ב-7 ימים - הקהל שחוק מהמודעה`, agent: 'creative' });
    if (cpl30 && num(a.m30?.spend) > cpl30 * 3 && !num(a.m30?.leads)) add({ level: 'medium', targetType: 'ad', targetId: a.id, targetName: a.name, text: `הוציאה ${d.ilsRate ? `₪${Math.round(num(a.m30.spend) * d.ilsRate)}` : `${a.m30.spend} ${d.currency}`} ב-30 יום בלי ליד`, agent: 'optimizer' });
  }
  return out;
}

// ---------- 1. collect ----------

async function campaignsToFollow(token: string, accountId: string) {
  const [ins, list] = await Promise.all([
    gget(`${accountId}/insights`, token, { level: 'campaign', date_preset: 'last_30d', fields: 'campaign_id,campaign_name,spend', limit: '200' }),
    gget(`${accountId}/campaigns`, token, { fields: 'id,name,effective_status', limit: '200', effective_status: JSON.stringify(['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES']) }),
  ]);
  const spend = new Map<string, number>((ins.data?.data || []).map((r: any) => [String(r.campaign_id), num(r.spend)]));
  const ids = new Set<string>([...spend.keys(), ...(list.data?.data || []).map((c: any) => String(c.id))]);
  return [...ids].sort((a, b) => (spend.get(b) || 0) - (spend.get(a) || 0)).slice(0, MAX_CAMPAIGNS);
}

export async function collect(trigger: string): Promise<{ id: number | null; data: any }> {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל ("מזהים וחיבורים" ← פייסבוק)');
  const ids = await campaignsToFollow(creds.token, creds.accountId);
  const read = await Promise.all(ids.map(id => readCampaign(creds, id).catch((e: any) => ({ error: e?.message || 'שגיאה', id }))));
  const ok = read.filter((x: any) => !x.error) as CampaignData[];
  const failed = read.filter((x: any) => x.error).map((x: any) => ({ id: x.id, error: x.error }));
  const parts = new Map<string, ReturnType<typeof creativeParts>>();
  for (const d of ok) for (const a of d.ads) parts.set(String(a.id), creativeParts(a.creative));
  const all = [...parts.values()];
  const media = await mediaInfo(creds.token, creds.accountId, [...new Set(all.flatMap(p => p.imageHashes))], [...new Set(all.flatMap(p => p.videoIds))]);

  const campaigns = ok.map(d => {
    const ads = d.ads.map(a => {
      const p = parts.get(String(a.id))!;
      const crm30 = d.crm?.find((x: any) => x.key === 'last30')?.byAd?.[String(a.id)] || null;
      const spendIls = d.ilsRate && a.m30 ? round(num(a.m30.spend) * d.ilsRate) : null;
      return {
        id: String(a.id), adsetId: String(a.adset_id), name: a.name, status: a.effective_status, created: a.created_time,
        thumb: a.creative?.thumbnail_url || a.creative?.image_url || null,
        kind: p.kind, bodies: p.bodies, titles: p.titles, descriptions: p.descriptions, cards: p.cards,
        callToAction: p.callToAction, link: p.link, placementRules: p.placementRules,
        media: [
          ...p.imageHashes.map(h => ({ type: 'image', hash: h, ...(media.images.get(h) || {}) })),
          ...p.videoIds.map(v => ({ type: 'video', id: v, ...(media.videos.get(v) || {}) })),
        ],
        m7: a.m7, m30: a.m30,
        crm30: crm30 ? { ...crm30, costPerBookedIls: div(spendIls, crm30.booked), cplIls: div(spendIls, crm30.leads) } : null,
      };
    });
    const kpis = campaignKpis(d);
    return {
      id: String(d.campaign.id), name: d.campaign.name, status: d.campaign.effective_status, objective: d.campaign.objective,
      dailyBudget: d.campaign.daily_budget ? round(num(d.campaign.daily_budget) / 100) : null,
      kpis, weeks: d.crmWeeks, alerts: alertsFor(d, kpis, ads),
      adsets: d.adsets.map(s => ({
        id: String(s.id), name: s.name, status: s.effective_status, optimizationGoal: s.optimization_goal, destination: s.destination_type || null,
        dailyBudget: s.daily_budget ? round(num(s.daily_budget) / 100) : null, learning: s.learning_stage_info?.status || null,
        valueRuleSet: s.value_rule_set_id || null, m7: s.m7, m30: s.m30,
      })),
      ads,
      forAi: forAi(d),
    };
  });
  const data = { currency: ok[0]?.currency || '', ilsRate: ok[0]?.ilsRate ?? null, campaigns, failed, accountCrm: ok[0]?.crm || null };
  if (!db()) return { id: null, data };
  const p = await ensureAnalystTables();
  const r = await p.query(
    `INSERT INTO mk_analyst_reports (tenant_id, day, trigger, created_by, status, data) VALUES ($1, $2, $3, $4, 'collected', $5::jsonb) RETURNING id`,
    [currentTenant(), israelToday(), trigger, currentUser()?.email || 'מערכת', JSON.stringify(data)],
  );
  return { id: Number(r.rows[0].id), data };
}

// ---------- 2. think ----------

const SYSTEM_BASE = `אתה האנליסט הבכיר של הקמפיינים הממומנים (פייסבוק ואינסטגרם) של עסק קטן בישראל. אתה עוקב אחרי הביצועים כל יום ומכין ניתוח, הערות והצעות.
אתה לא מבצע שום שינוי. ההצעות שלך עוברות לסוכנים אחרים שמבצעים אותן, באישור בעל העסק:
- "copywriter" ✍️ קופירייטר: טקסטים, כותרות, תיאורים, הצעה / מבצע, קריאה לפעולה, הודעת הפתיחה בוואטסאפ.
- "creative" 🎨 קריאייטיב: תמונות, סרטונים, קרוסלות, מידות (1:1 / 4:5 / 9:16), אורך סרטון, מה רואים בשנייה הראשונה.
- "campaign_planner" 🧭 תכנון קמפיין: מבנה הקמפיין, קהלים, מיקומים, מטרת אופטימיזציה, כללי ערך (קמפיין חדש - רק כשאין דרך אחרת, ראה למטה).
- "optimizer" 🔧 תחזוקה: תקציב, עצירה / הפעלה של מודעה או סט, טווח גיל.

מה קיבלת, לכל קמפיין:
- kpis: המספרים, חושבו בקוד - לא לחשב מחדש ולא לשנות אותם. last7 / last30 = נתוני מטא (spend במטבע החשבון, spendIls בשקלים, cplIls). crm = מה עשו לידי הקמפיין עצמו ב-CRM (לפי שם הקמפיין) מול ההוצאה שלו: cplIls, costPerBookedIls (עלות לליד שקבע תור - המדד החשוב ביותר), costPerBuyerIls, bookRate (% שקבעו), roas.
  maturity: "early" (7 ימים) - מוקדם לרכישות, לשפוט רק לידים ותורים. "partial" (30 יום) - רכישות עוד מגיעות. "mature" (30–60 יום) - ה-ROAS האמיתי.
- weeks: 9 שבועות אחרונים ברמת החשבון (כמו הדשבורד) - המגמה.
- alerts: התראות שזוהו בקוד - להתייחס אליהן.
- ads: כל מודעה עם כל הטקסטים, הכותרות, הקריאה לפעולה, הקישור, ה-media (סוג, רוחב × גובה, aspect, אורך סרטון בשניות), תוצאות 7 / 30 יום, ו-crm30 (לידים / תורים לפי שם המודעה - חלקי).
- details: הגדרות הקמפיין, הסטים והקהלים (גיל, מגדר, מיקומים, קהלים מותאמים, תחומי עניין, Advantage+), מיקומים, גיל × מגדר, אזורים.
- brand: המותג של העסק.

כללים:
- להעדיף תורים ורכישות על לידים זולים. מודעה עם לידים יקרים יותר אבל יותר תורים - עדיפה.
- לא להסיק ממעט נתונים (פחות מ-3 לידים / הוצאה נמוכה) - לומר "אין מספיק נתונים".
- כל הערה והצעה - עם המספרים שעליהם היא נשענת (₪ בלבד בטקסטים).
- להשוות בין מודעות: איזה טקסט / סוג מדיה / מידה מביאים תורים זולים יותר, ולמה זה כנראה עובד.
- בהצעה לסוכן - brief מעשי שהסוכן יכול לבצע בלי לשאול: מה בדיוק לעשות, על איזו מודעה / סט, מה לשמור ממה שעובד (לצטט את הטקסט / הסגנון המנצח), ואיך נמדוד הצלחה.
- לעבור על כל התחומים, אחד אחד, בכל קמפיין ובכל סט - ולהציע בכל תחום שיש בו מה לשפר:
  1. תקציב: איך הכסף מתחלק בין קמפיינים / סטים מול עלות לתור; להגדיל את מה שמביא תורים זולים, להקטין / לעצור את מה שלא.
  2. גיל ומגדר: לפי ageGenderLast60 (עלות לליד ולתור לכל קבוצת גיל × מגדר) - האם לצמצם / להרחיב את טווח הגיל של סט, או לשנות מגדר. לתת את הטווח המדויק.
  3. מיקום: regionsLast60 + crmLeadsByCityLast60 - יישובים / רדיוס שמביאים לקוחות מול כאלה שלא; להוסיף / להוריד מקומות.
  4. מיקומי מודעה וכללי ערך: placementsLast30 - איפה הכסף הולך ומה מביא לידים; כללי ערך (valueRuleSetsInAccount).
  5. עייפות: תדירות, CTR יורד, מודעה ותיקה.
  6. כל מודעה: מה לעצור, מה להפעיל, טקסט שכדאי לשכתב (קופירייטר), מדיה / מידה חסרה - 9:16, סרטון (קריאייטיב).
  7. מבנה: למידה מוגבלת, יותר מדי סטים לתקציב, קהלים מותאמים / דומים.
- להציע 8-14 הצעות כשיש נתונים - מגוונות, לא רק טקסטים ותמונות. הצעה עמוקה = מה בדיוק, על מה, באיזה ערך, ולמה לפי המספרים.
- לכל הצעה לדרג: impact = חשיבות 1-5 (5 = ישפיע הכי הרבה על עלות לתור / מספר התורים), risk = הסיכון: "low" (קל לבטל, לא נוגע במה שעובד), "medium", "high" (נוגע בסט / מודעה שמביאים תורים, מאפס למידה, שינוי גדול בתקציב), riskWhy = משפט אחד למה, expected = מה צפוי לקרות ובאיזה טווח זמן.
- הצעה שאפשר לבצע ישירות - להוסיף change עם action מהרשימה, ומזהים אמיתיים מהנתונים בלבד (התקציב במטבע החשבון, עד ±50% מהקיים):
  pause_campaign / activate_campaign, pause_adset / activate_adset, pause_ad / activate_ad (targetId), set_adset_daily_budget { dailyBudget } / set_campaign_daily_budget { dailyBudget }, set_adset_age { ageMin, ageMax } (18-65; עם Advantage+ מינימום עד 25), set_adset_genders { genders: "all" | "female" | "male" }, set_adset_advantage_audience { enabled: false | true } (הרחבת קהל Advantage+: false = לנעול על הגיל / הקהל שהוגדרו; true דורש גיל מינימום עד 25), remove_audience_network (להוריד את מיקומי Audience Network מהסט), set_adset_places { places: [{ name: "יישוב בעברית", radiusKm }] } (מחליף את המקומות של הסט), apply_value_rule_set { valueRuleSetId }.
  הצעה של טקסטים / מדיה / קמפיין חדש - בלי change (היא עוברת לסוכן).
- **שינוי ולא חדש - בכל מקום**: גיל, מגדר, מקומות / רדיוס, תקציב, כללי ערך, עצירה / הפעלה - תמיד שינוי בסט / במודעה הקיימים, עם change על הסט עצמו (למשל להרחיב את הגיל = set_adset_age על הסט הקיים). לא להציע לשכפל סט, "סט מקביל" או סט / קמפיין חדש בשביל שינוי כזה. קמפיין חדש רק כשאי אפשר בשום שינוי בקיים (למשל סוג אחר: וואטסאפ במקום טופס לידים), וגם אז לכתוב במפורש "קמפיין חדש".
- brief קצר ומעשי (עד 4 משפטים), why עם המספרים (עד 2 משפטים).
- אם הכל תקין - לומר את זה ולא להמציא הצעות.

`;


// The analysis in short steps, each one request inside Vercel's 60s (Haim, 2026-12-12 — "נתח עכשיו" came
// back with a network error after the deeper analysis: one long AI call ran past the limit):
//  1. summary  — the account and every campaign: summary, health, verdict / notes / winners / losers;
//  2. one step per campaign — that campaign's recommendations (with the other campaigns' numbers, so
//     moving money between them is still possible).
// status: collected → summarized → done; progress.pending = campaigns still to think through.
const SYSTEM_SUMMARY = SYSTEM_BASE + `
המשימה עכשיו: רק הסיכום וההערות - בלי הצעות (הן נכתבות בשלב הבא, לכל קמפיין בנפרד).
החזר JSON בלבד, בעברית:
{
 "summary": "3-5 משפטים: מצב החשבון היום, מה השתנה, הדבר החשוב ביותר",
 "health": "good" | "ok" | "bad",
 "campaigns": [ { "campaignId": "...", "verdict": "good" | "ok" | "bad", "headline": "שורה אחת", "notes": ["הערה עם מספרים", ...] (2-6), "winners": ["מה עובד - מודעה / טקסט / מדיה", ...], "losers": ["מה לא עובד", ...] } ]
}`;
const SYSTEM_RECS = SYSTEM_BASE + `
המשימה עכשיו: ההצעות לקמפיין אחד (campaigns מכיל רק אותו; otherCampaigns = המספרים של שאר הקמפיינים, להשוואה ולהעברת תקציב; analystNotes = ההערות שכתבת עליו בשלב הקודם).
החזר JSON בלבד, בעברית:
{
 "recommendations": [
   { "agent": "copywriter" | "creative" | "campaign_planner" | "optimizer", "priority": 1 | 2 | 3, "impact": 1-5, "risk": "low" | "medium" | "high", "riskWhy": "...", "expected": "מה צפוי ומתי", "campaignId": "...", "targetIds": ["מזהי מודעות / סטים"], "title": "קצר", "why": "למה, עם המספרים", "brief": "ההנחיה לסוכן", "successMetric": "איך נדע שזה עבד (למשל עלות לתור מתחת ל-₪X תוך 7 ימים)", "change": { "action": "...", "targetId": "...", "targetIds": ["..."], "targetName": "...", "params": { } } או null }
 ] (0-12, החשובות קודם; priority 1 = דחוף)
}`;

function aiInput(data: any, brand: any, only?: string) {
  return {
    currency: data.currency, ilsPerCurrencyUnit: data.ilsRate, today: israelToday(), brand,
    campaigns: data.campaigns.filter((c: any) => !only || c.id === only).map((c: any) => ({
      id: c.id, name: c.name, status: c.status, objective: c.objective, kpis: c.kpis, alerts: c.alerts.map((a: any) => `[${a.level}] ${a.targetName}: ${a.text}`),
      weeks: (c.weeks || []).map((w: any) => ({ from: w.since, to: w.until, maturity: w.maturity, spendIls: w.spendIls, leads: w.leads, booked: w.booked, buyers: w.buyers, revenue: w.revenue })),
      ads: c.ads.map((a: any) => ({ id: a.id, adsetId: a.adsetId, name: a.name, status: a.status, created: a.created, kind: a.kind, bodies: a.bodies.map((t: string) => t.slice(0, 600)), titles: a.titles, descriptions: a.descriptions, cards: a.cards, callToAction: a.callToAction, link: a.link, media: (a.media || []).map(({ url, thumb, name, hash, id, ...m }: any) => m), last7: a.m7, last30: a.m30, crm30: a.crm30 })),
      details: { campaign: c.forAi.campaign, adsets: c.forAi.adsets.map((s: any) => ({ ...s, crm: undefined })), placementsLast30: c.forAi.placementsLast30, ageGenderLast60: c.forAi.ageGenderLast60, regionsLast60: c.forAi.regionsLast60, crmLeadsByCityLast60: c.forAi.crmLeadsByCityLast60, valueRuleSetsInAccount: c.forAi.valueRuleSetsInAccount, budgetLevel: c.forAi.campaign?.budgetLevel },
    })),
  };
}

// a recommendation the analyst says can be carried out directly: cleaned like a planner change; an
// action that can't be executed as given (no target, no budget…) is left out — the card then goes to its agent
export function recChange(r: any, known: Set<string>) {
  const c = r?.change;
  if (!c || typeof c !== 'object' || !c.action) return null;
  const ch = cleanChange({ ...c, campaignId: c.campaignId || r.campaignId, what: r.title, why: r.why }, 0);
  if (!DIRECT.includes(ch.action)) return null;
  if (!ch.campaignId || !known.has(ch.campaignId)) return null;
  const { id: _i, status: _s, result: _r, ...rest } = ch;
  return rest;
}

const RECS_MAX = 14;

function cleanRecs(raw: any, known: Set<string>, startAt: number) {
  return (Array.isArray(raw) ? raw : []).filter((r: any) => r?.title && r?.brief).slice(0, 12).map((r: any, i: number) => ({
    id: `r${startAt + i + 1}`,
    impact: Math.min(5, Math.max(1, Math.round(Number(r?.impact) || 3))),
    risk: ['low', 'medium', 'high'].includes(r?.risk) ? r.risk : 'medium',
    riskWhy: String(r?.riskWhy || '').slice(0, 300), expected: String(r?.expected || '').slice(0, 400),
    change: recChange(r, known),
    agent: (Object.keys(AGENTS) as AgentId[]).includes(r?.agent) ? r.agent : 'campaign_planner',
    priority: [1, 2, 3].includes(Number(r?.priority)) ? Number(r.priority) : 2,
    campaignId: known.has(String(r?.campaignId)) ? String(r.campaignId) : null,
    targetIds: (Array.isArray(r?.targetIds) ? r.targetIds : []).map(String).slice(0, 10),
    title: String(r?.title || 'הצעה').slice(0, 200), why: String(r?.why || '').slice(0, 1000),
    brief: String(r?.brief || '').slice(0, 2500), successMetric: String(r?.successMetric || '').slice(0, 400),
    status: 'open' as 'open' | 'queued' | 'dismissed' | 'running' | 'done', decidedBy: null as string | null, decidedAt: null as string | null, result: null as any,
  }));
}

const loadRow = async (p: any, id: number) => (await p.query(`SELECT * FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [id, currentTenant()])).rows[0];

// step 1: the summary and the notes per campaign
async function thinkSummary(p: any, row: any, deadline: number) {
  const id = Number(row.id), data = row.data;
  if (!data.campaigns?.length) {
    const report = { summary: 'אין קמפיינים שהוציאו כסף ב-30 הימים האחרונים או שרצים עכשיו.', health: 'ok', campaigns: [] };
    await p.query(`UPDATE mk_analyst_reports SET status = 'done', report = $2::jsonb, recommendations = '[]'::jsonb, thought_at = now(), error = NULL WHERE id = $1`, [id, JSON.stringify(report)]);
    return;
  }
  const brand = await brandForAi().catch(() => null);
  const ai = await aiJson(SYSTEM_SUMMARY, JSON.stringify(aiInput(data, brand)), 'אנליסט קמפיינים - סיכום', `${data.campaigns.length} קמפיינים`, { maxTokens: 8000, timeoutMs: 45000, deadline });
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed) {
    const error = ai.text ? 'ה-AI החזיר תשובה לא קריאה' : `ה-AI לא ענה: ${ai.error}`;
    await p.query(`UPDATE mk_analyst_reports SET error = $2 WHERE id = $1`, [id, error]);
    throw new Error(error);
  }
  const known = new Set<string>(data.campaigns.map((c: any) => c.id));
  const report = {
    summary: String(parsed.summary || ''),
    health: ['good', 'ok', 'bad'].includes(parsed.health) ? parsed.health : 'ok',
    campaigns: (Array.isArray(parsed.campaigns) ? parsed.campaigns : []).filter((c: any) => known.has(String(c?.campaignId))).map((c: any) => ({
      campaignId: String(c.campaignId), verdict: ['good', 'ok', 'bad'].includes(c.verdict) ? c.verdict : 'ok', headline: String(c.headline || ''),
      notes: (c.notes || []).map(String).slice(0, 8), winners: (c.winners || []).map(String).slice(0, 5), losers: (c.losers || []).map(String).slice(0, 5),
    })),
  };
  const progress = { pending: data.campaigns.map((c: any) => c.id), tries: {}, skipped: [] };
  await p.query(
    `UPDATE mk_analyst_reports SET status = 'summarized', report = $2::jsonb, recommendations = '[]'::jsonb, progress = $3::jsonb, error = NULL WHERE id = $1`,
    [id, JSON.stringify(report), JSON.stringify(progress)],
  );
}

// step 2: one campaign's recommendations (a campaign that failed twice is skipped, so the report finishes)
async function thinkCampaign(p: any, row: any, deadline: number) {
  const id = Number(row.id), data = row.data;
  const progress = row.progress || { pending: [], tries: {}, skipped: [] };
  const cid = progress.pending[0];
  const finish = async (recsAdd: any[], prog: any) => {
    const c = await p.connect();
    try {
      await c.query('BEGIN');
      const cur = (await c.query(`SELECT recommendations, progress FROM mk_analyst_reports WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      const recs = [...(cur.recommendations || []), ...recsAdd].slice(0, RECS_MAX);
      const done = !prog.pending.length;
      await c.query(`UPDATE mk_analyst_reports SET recommendations = $2::jsonb, progress = $3::jsonb${done ? `, status = 'done', thought_at = now()` : ''} WHERE id = $1`, [id, JSON.stringify(recs), JSON.stringify(prog)]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  };
  if (!cid) return finish([], progress);
  const camp = data.campaigns.find((c: any) => c.id === cid);
  const brand = await brandForAi().catch(() => null);
  const input = {
    ...aiInput(data, brand, cid),
    otherCampaigns: data.campaigns.filter((c: any) => c.id !== cid).map((c: any) => ({ id: c.id, name: c.name, status: c.status, dailyBudget: c.dailyBudget, kpis: c.kpis })),
    accountSummary: row.report?.summary || '',
    analystNotes: (row.report?.campaigns || []).find((x: any) => x.campaignId === cid) || null,
  };
  const ai = await aiJson(SYSTEM_RECS, JSON.stringify(input), 'אנליסט קמפיינים - הצעות', camp?.name || cid, { maxTokens: 12000, timeoutMs: 48000, deadline });
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed) {
    const tries = { ...(progress.tries || {}), [cid]: ((progress.tries || {})[cid] || 0) + 1 };
    const error = ai.text ? 'ה-AI החזיר תשובה לא קריאה' : `ה-AI לא ענה: ${ai.error}`;
    if (tries[cid] >= 2) { // skip it, so the report still finishes
      await finish([], { ...progress, tries, pending: progress.pending.slice(1), skipped: [...(progress.skipped || []), { id: cid, name: camp?.name, error }] });
      return;
    }
    await p.query(`UPDATE mk_analyst_reports SET progress = $2::jsonb, error = $3 WHERE id = $1`, [id, JSON.stringify({ ...progress, tries }), error]);
    throw new Error(`${camp?.name || 'קמפיין'}: ${error}`);
  }
  const known = new Set<string>(data.campaigns.map((c: any) => c.id));
  const have = (row.recommendations || []).length;
  const recs = cleanRecs(parsed.recommendations, known, have).map(r => ({ ...r, campaignId: r.campaignId || cid }));
  await finish(recs, { ...progress, pending: progress.pending.slice(1) });
}

// one step of the analysis (what the screen loops on, and the crons while time is left)
export async function thinkStep(id: number, deadline = Date.now() + 52000): Promise<any> {
  const p = await ensureAnalystTables();
  const row = await loadRow(p, id);
  if (!row) throw new Error('הדו"ח לא נמצא');
  if (row.status === 'collected') await thinkSummary(p, row, deadline);
  else if (row.status === 'summarized') await thinkCampaign(p, row, deadline);
  return rowOut(await loadRow(p, id));
}

// every step while time is left (the crons, the tests)
export async function think(id: number, budgetMs = 52000): Promise<any> {
  const started = Date.now();
  let rep = await thinkStep(id, started + budgetMs);
  while (rep && rep.status !== 'done' && Date.now() - started < budgetMs - 20000) rep = await thinkStep(id, started + budgetMs);
  return rep;
}

// ---------- 3. an opinion on a manual change ----------

const OPINION_SYSTEM = `אתה האנליסט הבכיר של הקמפיינים הממומנים של העסק. בעל העסק רוצה לבצע שינוי ידני בקמפיין, ולפני שהוא לוחץ - הוא מבקש את דעתך.
קיבלת: את השינוי (action, היעד, הערך הנוכחי current והערך החדש params), את המספרים של הקמפיין (kpis - חושבו בקוד; costPerBookedIls = עלות לתור, המדד החשוב ביותר), את הסטים עם הקהל והתוצאות, גיל × מגדר, אזורים, ערי הלידים ב-CRM, מיקומי מודעה, והערות האנליסט מהבוקר.
תן חוות דעת כנה וקצרה, על סמך המספרים בלבד:
- verdict: "agree" (מסכים), "caution" (אפשר, עם הסתייגות), "disagree" (לא מומלץ).
- risk: "low" | "medium" | "high" - כמה זה עלול לפגוע במה שמביא תורים (איפוס למידה, עצירת מה שעובד, קפיצה גדולה בתקציב).
- why: 2-3 משפטים עם המספרים (₪).
- expected: מה צפוי לקרות ותוך כמה זמן.
- alternative: אם יש דרך טובה יותר - במשפט אחד, אחרת "".
- suggestedParams: אם ערך אחר עדיף - באותו מבנה של params (תקציב במטבע החשבון), אחרת null.
אם אין מספיק נתונים - לומר את זה ולא לנחש. החזר JSON בלבד, בעברית.`;

function currentOf(camp: any, setup: any, ch: any) {
  const set = camp.adsets?.find((s: any) => s.id === ch.targetId);
  const ad = camp.ads?.find((a: any) => a.id === ch.targetId);
  const tg = setup?.adsets?.find((s: any) => String(s.id) === ch.targetId)?.targeting;
  switch (ch.action) {
    case 'set_campaign_daily_budget': return { dailyBudget: camp.dailyBudget };
    case 'set_adset_daily_budget': return { dailyBudget: set?.dailyBudget ?? null, adset: set?.name };
    case 'set_adset_age': return { age: tg?.age, advantageAudience: tg?.advantageAudience, adset: set?.name };
    case 'set_adset_genders': return { genders: tg?.genders, adset: set?.name };
    case 'set_adset_advantage_audience': return { advantageAudience: tg?.advantageAudience, age: tg?.age, adset: set?.name };
    case 'remove_audience_network': return { placements: tg?.placements ?? tg?.publisherPlatforms ?? null, adset: set?.name };
    case 'set_adset_places': return { places: tg?.places, adset: set?.name };
    case 'apply_value_rule_set': return { valueRuleSet: set?.valueRuleSet ?? null, adset: set?.name };
    default: return { status: (set || ad || camp)?.status, name: (set || ad || camp)?.name };
  }
}

async function opinionOn(row: any, camp: any, ch: any, note: string) {
  const f = camp.forAi || {};
  const input = {
    currency: row.data?.currency, ilsPerCurrencyUnit: row.data?.ilsRate,
    change: { action: ch.action, target: ch.targetName || ch.targetId, current: currentOf(camp, { adsets: f.adsets }, ch), params: ch.params, ownerNote: note || undefined },
    campaign: { name: camp.name, status: camp.status, dailyBudget: camp.dailyBudget, budgetLevel: f.campaign?.budgetLevel, kpis: camp.kpis, alerts: (camp.alerts || []).map((a: any) => `${a.targetName}: ${a.text}`) },
    analystNotes: (row.report?.campaigns || []).find((x: any) => x.campaignId === camp.id) || null,
    adsets: (f.adsets || []).map((s: any) => ({ id: s.id, name: s.name, status: s.status, dailyBudget: s.dailyBudget, learning: s.learning, targeting: s.targeting, last7: s.last7, last30: s.last30, crm: s.crm })),
    ads: (f.ads || []).map((a: any) => ({ id: a.id, adsetId: a.adsetId, name: a.name, status: a.status, last30: a.last30, crm: a.crm })),
    ageGenderLast60: f.ageGenderLast60, regionsLast60: f.regionsLast60, crmLeadsByCityLast60: f.crmLeadsByCityLast60, placementsLast30: f.placementsLast30,
  };
  const ai = await aiJson(OPINION_SYSTEM, JSON.stringify(input), 'חוות דעת על שינוי ידני', ch.action, { maxTokens: 4000, timeoutMs: 40000 });
  const o = ai.text ? parseJson(ai.text) : null;
  if (!o) return { verdict: 'unknown', risk: 'medium', why: `לא הצלחנו לקבל חוות דעת (${ai.error || 'תשובה לא קריאה'}). אפשר לבצע בכל זאת.`, expected: '', alternative: '', suggestedParams: null };
  return {
    verdict: ['agree', 'caution', 'disagree'].includes(o.verdict) ? o.verdict : 'caution',
    risk: ['low', 'medium', 'high'].includes(o.risk) ? o.risk : 'medium',
    why: String(o.why || '').slice(0, 800), expected: String(o.expected || '').slice(0, 400), alternative: String(o.alternative || '').slice(0, 400),
    suggestedParams: o.suggestedParams && typeof o.suggestedParams === 'object' ? o.suggestedParams : null,
  };
}

const CHAT_SYSTEM = `אתה האנליסט של הקמפיינים הממומנים (פייסבוק / אינסטגרם) של עסק קטן בישראל, ומדבר עם בעל העסק - אדם לא טכני.
- לענות בעברית פשוטה, קצרה וחמה, כמו יועץ שמסביר לחבר. בלי ז'רגון; כשמונח מקצועי עולה - להסביר אותו במשפט אחד ובדוגמה מהקמפיינים שלו.
  מילון: קמפיין = המטרה והתקציב הכללי; סט מודעות (ad set) = "למי ואיפה" - קהל (גיל, מגדר, יישובים), מיקומי המודעה, תקציב יומי; מודעה = מה שהלקוח רואה (טקסט, תמונה / סרטון, כפתור). Advantage+ = מטא מרחיבה לבד את הקהל מעבר למה שהוגדר. ליד = מי שהשאיר פרטים. עלות לתור = כמה עלה ליד שקבע בדיקה (המדד החשוב). למידה = התקופה שבה מטא לומדת אחרי שינוי. ROAS = הכנסות חלקי הוצאה.
- לענות רק מהנתונים שקיבלת (מספרים בש"ח). אם אין נתון - לומר שאין, לא להמציא. להשתמש בשמות הקמפיינים / הסטים / המודעות כפי שהם.
- כשבעל העסק מבקש שינוי (או שאתה ממליץ ובעל העסק שואל מה לעשות) - להכין אותו ב-changes, עם מזהים אמיתיים מהנתונים בלבד. אתה לא מבצע - הוא ילחץ "בצע". לכתוב ב-answer מה הכנת ומה הסיכון.
  פעולות: pause_campaign / activate_campaign, pause_adset / activate_adset, pause_ad / activate_ad (targetId), set_adset_daily_budget { dailyBudget } / set_campaign_daily_budget { dailyBudget } (במטבע החשבון, עד ±50% מהקיים), set_adset_age { ageMin, ageMax } (18-65), set_adset_genders { genders: "all"|"female"|"male" }, set_adset_advantage_audience { enabled }, remove_audience_network, set_adset_places { places: [{ name, radiusKm }] } (מחליף את כל המקומות), apply_value_rule_set { valueRuleSetId }.
  תמיד שינוי בסט / במודעה הקיימים - לא סט / קמפיין חדש. טקסטים ותמונות - לא כאן: להסביר שזה דרך "הצעות לביצוע" (קופירייטר / קריאייטיב).
- אם הבקשה לא ברורה - לשאול שאלה אחת קצרה במקום לנחש.
החזר JSON בלבד: { "answer": "התשובה לבעל העסק", "changes": [ { "action": "...", "campaignId": "...", "targetId": "...", "targetName": "שם", "params": { }, "what": "מה ישתנה, במילים פשוטות (היום X → Y)", "why": "למה" } ] }`;

// what the chat gets: the report trimmed to what answers questions (the focused campaign only, when one is open)
function chatInput(row: any, focus: string, changes: any[]) {
  const data = row.data || {};
  const camps = (data.campaigns || []).filter((c: any) => !focus || c.id === focus);
  let adsLeft = 60;
  return {
    currency: data.currency, ilsPerCurrencyUnit: data.ilsRate, today: israelToday(),
    summary: row.report?.summary || null,
    campaigns: camps.map((c: any) => {
      const f = c.forAi || {};
      const ads = (c.ads || []).slice(0, Math.max(0, adsLeft)); adsLeft -= ads.length;
      return {
        id: c.id, name: c.name, status: c.status, objective: c.objective, dailyBudget: c.dailyBudget, budgetLevel: f.campaign?.budgetLevel,
        kpis: c.kpis, alerts: (c.alerts || []).map((a: any) => `${a.targetName}: ${a.text}`),
        analystNotes: (row.report?.campaigns || []).find((x: any) => x.campaignId === c.id) || null,
        adsets: (f.adsets || []).map((s: any) => ({ id: s.id, name: s.name, status: s.status, dailyBudget: s.dailyBudget, learning: s.learning, targeting: s.targeting, last7: s.last7, last30: s.last30, crm: s.crm })),
        ads: ads.map((a: any) => ({ id: a.id, adsetId: a.adsetId, name: a.name, status: a.status, kind: a.kind, text: (a.bodies?.[0] || '').slice(0, 200), title: a.titles?.[0], media: (a.media || []).map(({ url, thumb, name, hash, id, ...m }: any) => m), last30: a.m30, crm30: a.crm30 })),
        ageGenderLast60: f.ageGenderLast60, regionsLast60: f.regionsLast60, placementsLast30: f.placementsLast30, valueRuleSetsInAccount: f.valueRuleSetsInAccount,
      };
    }),
    openSuggestions: (row.recommendations || []).filter((r: any) => r.status === 'open' && (!focus || r.campaignId === focus)).slice(0, 14).map((r: any) => ({ title: r.title, why: r.why, agent: r.agent })),
    recentChanges: changes.map((x: any) => ({ when: x.done_at, object: `${x.object_type} ${x.object_name || ''}`, action: x.action, title: x.title, before: x.before, after: x.after, status: x.status, error: x.error })),
  };
}

// what the screen gets (without the AI's raw input)
function rowOut(r: any) {
  if (!r) return null;
  const data = r.data || {};
  return {
    id: Number(r.id), day: r.day, trigger: r.trigger, createdBy: r.created_by, createdAt: r.created_at, thoughtAt: r.thought_at,
    status: r.status, error: r.error, report: r.report, recommendations: r.recommendations || [],
    currency: data.currency, ilsRate: data.ilsRate, failed: data.failed || [],
    campaigns: (data.campaigns || []).map(({ forAi: f, ...c }: any) => ({
      ...c,
      // what the manual change form needs: each ad set's current audience, the account's value rule sets
      setup: f ? {
        budgetLevel: f.campaign?.budgetLevel || null,
        adsets: (f.adsets || []).map((s: any) => ({ id: String(s.id), targeting: s.targeting || null, valueRuleSet: s.valueRuleSet || null })),
        valueRuleSets: f.valueRuleSetsInAccount || [],
      } : null,
    })),
    manualChanges: r.manual_changes || [],
    progress: r.progress ? { pending: (r.progress.pending || []).map((id: string) => ({ id, name: (data.campaigns || []).find((c: any) => c.id === id)?.name || id })), skipped: r.progress.skipped || [], total: (data.campaigns || []).length } : null,
  };
}

// ---------- the daily run (cron) ----------

async function tenantsToAnalyse(): Promise<string[]> {
  const p = await ensureAnalystTables();
  const tables = ['mk_wa_settings', 'mk_optimizations', 'mk_drafts', 'mk_analyst_reports', 'mk_briefs'];
  const out = new Set<string>([OPTICS_TENANT]); // the pilot is always followed
  for (const t of tables) {
    const exists = (await p.query(`SELECT to_regclass($1) AS t`, [t])).rows[0]?.t;
    if (!exists) continue;
    (await p.query(`SELECT DISTINCT tenant_id FROM ${t}`)).rows.forEach((r: any) => r.tenant_id && out.add(String(r.tenant_id)));
  }
  return [...out];
}

// The morning summary to the business's WhatsApp approvers, through נועם (Haim, 2026-12-11 - "yes to
// the WhatsApp summary"). Once per report (claimed with wa_sent_at), only for the daily run.
export function summaryText(rep: any): string {
  const H: Record<string, string> = { good: '🟢 תקין', ok: '🟡 יש מה לשפר', bad: '🔴 דורש טיפול' };
  const ils = (v: any) => (v == null ? '—' : `₪${Math.round(Number(v)).toLocaleString('he-IL')}`);
  const lines = [`🧠 *האנליסט — סיכום בוקר* · ${H[rep.report?.health] || ''}`, '', rep.report?.summary || ''];
  for (const c of (rep.campaigns || []).slice(0, 5)) {
    const k = (c.kpis?.crm || []).find((p: any) => p.key === 'last7');
    const v = rep.report?.campaigns?.find((x: any) => x.campaignId === c.id);
    lines.push('', `📣 *${c.name}*${v?.headline ? ` — ${v.headline}` : ''}`);
    if (k) lines.push(`7 ימים: ${ils(k.spendIls)} · ${k.leads} לידים (${ils(k.cplIls)} לליד) · ${k.booked} תורים (${ils(k.costPerBookedIls)} לתור)`);
    else lines.push(`7 ימים: ${c.kpis?.last7?.leads ?? 0} לידים, ${ils(c.kpis?.last7?.cplIls)} לליד`);
  }
  const alerts = (rep.campaigns || []).flatMap((c: any) => c.alerts || []).filter((a: any) => a.level === 'high');
  if (alerts.length) lines.push('', '⚠️ *דחוף:*', ...alerts.slice(0, 4).map((a: any) => `• ${a.targetName}: ${a.text}`));
  const recs = (rep.recommendations || []).filter((r: any) => r.status === 'open');
  if (recs.length) {
    const L: Record<string, string> = { copywriter: '✍️', creative: '🎨', campaign_planner: '🧭', optimizer: '🔧' };
    lines.push('', `💡 *${recs.length} הצעות:*`, ...recs.slice(0, 4).map((r: any) => `${L[r.agent] || '•'} ${r.title}`));
    lines.push('', 'לאישור ההצעות: מערכת השיווק ← 📣 ממומן ← 🧠 האנליסט');
  }
  return lines.join('\n').slice(0, 3800);
}

export async function sendSummary(id: number): Promise<any> {
  const p = await ensureAnalystTables();
  const claim = (await p.query(`UPDATE mk_analyst_reports SET wa_sent_at = now() WHERE id = $1 AND tenant_id = $2 AND status IN ('done', 'summarized') AND wa_sent_at IS NULL RETURNING *`, [id, currentTenant()])).rows[0];
  if (!claim) return { skipped: 'not-done-or-sent' };
  const rep = rowOut(claim);
  const approvers = (await getSettings()).approvers || [];
  const results: any[] = [];
  for (const a of approvers) {
    const r = await sendToOwner(a.phone, [{ text: summaryText(rep) }], `סיכום הבוקר של האנליסט: ${rep.recommendations.filter((x: any) => x.status === 'open').length} הצעות`).catch((e: any) => ({ ok: false, error: e?.message }));
    results.push({ name: a.name, ok: r.ok, via: (r as any).via, error: r.error });
  }
  await p.query(`UPDATE mk_analyst_reports SET wa_result = $2::jsonb WHERE id = $1`, [id, JSON.stringify(results)]);
  return { sent: results.filter(r => r.ok).length, of: results.length };
}

// The daily run in two crons, so each fits in Vercel's 60s:
//  - collectDaily: from the early warm-stats cron (03:30 UTC) - reads Meta + the CRM, no AI;
//  - finishDaily: the analyst cron (05:15 UTC, ~07:15-08:15 Israel) - thinks and sends the WhatsApp
//    summary; collects first if the early run didn't.
async function forEachBusiness(label: string, fn: (p: any) => Promise<any>) {
  if (!db()) return [];
  const tenants = await tenantsToAnalyse();
  const p = await ensureAnalystTables();
  return Promise.all(tenants.map(tenantId => runWithTenant({ tenantId, email: `האנליסט (${label})`, role: 'system' }, async () => {
    try {
      if (!(await adsCredsForCurrentBusiness())) return { tenantId, skipped: 'no-ads-token' };
      return { tenantId, ...(await fn(p)) };
    } catch (e: any) { return { tenantId, error: e?.message }; }
  })));
}
const todays = async (p: any) => (await p.query(`SELECT id, status, wa_sent_at FROM mk_analyst_reports WHERE tenant_id = $1 AND day = $2 AND trigger = 'daily' ORDER BY id DESC LIMIT 1`, [currentTenant(), israelToday()])).rows[0];

export const collectDaily = (budgetMs = 50000) => {
  const started = Date.now();
  return forEachBusiness('איסוף יומי', async p => {
    let row = await todays(p);
    if (!row) row = { id: (await collect('daily')).id, status: 'collected' };
    // the early cron also starts thinking while it has time (the analyst cron finishes and sends)
    if (row.status !== 'done' && Date.now() - started < budgetMs - 25000) await think(Number(row.id), budgetMs - (Date.now() - started)).catch(() => null);
    return { id: row.id };
  });
};

export async function finishDaily(budgetMs = 52000) {
  const started = Date.now();
  return forEachBusiness('ריצה יומית', async p => {
    let row = await todays(p);
    if (!row) { const { id } = await collect('daily'); row = { id, status: 'collected' }; }
    if (row.status !== 'done') {
      if (Date.now() - started > budgetMs - 20000) return { id: row.id, skipped: 'no-time-to-think' };
      await think(Number(row.id), budgetMs - (Date.now() - started)).catch(() => null);
    }
    const wa = await sendSummary(Number(row.id));
    return { id: row.id, wa };
  });
}

// kept for the tests / a manual full run
export async function dailyAnalyst() {
  await collectDaily();
  return finishDaily();
}

// ---------- routes ----------

export function registerAnalystCron(app: express.Express) {
  app.get('/api/cron/analyst', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret ? req.headers.authorization !== `Bearer ${secret}` : !String(req.headers['user-agent'] || '').includes('vercel-cron')) return res.status(401).json({ success: false });
    try { res.json({ success: true, results: await finishDaily() }); }
    catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
}

export function registerAnalystRoutes(app: express.Express) {
  // the latest report + the open recommendations of the last reports (the "queue")
  app.get('/api/analyst/latest', async (_req, res) => {
    if (!db()) return res.json({ success: true, report: null, noDb: true });
    try {
      const p = await ensureAnalystTables();
      // the newest FINISHED analysis is what the screen shows; a newer one still being thought through is
      // returned as `pending` for the screen to continue (Haim, 2026-12-12: "show the last analysis it has")
      const done = (await p.query(`SELECT * FROM mk_analyst_reports WHERE tenant_id = $1 AND status = 'done' ORDER BY created_at DESC LIMIT 1`, [currentTenant()])).rows[0];
      const newest = (await p.query(`SELECT * FROM mk_analyst_reports WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`, [currentTenant()])).rows[0];
      const pending = newest && newest.status !== 'done' && Date.now() - Date.parse(newest.created_at) < 36 * 3600_000 ? newest : null;
      res.json({ success: true, report: rowOut(done || pending), pending: pending && done ? { id: Number(pending.id), status: pending.status, createdAt: pending.created_at, error: pending.error } : null });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.get('/api/analyst/history', async (_req, res) => {
    if (!db()) return res.json({ success: true, reports: [] });
    try {
      const p = await ensureAnalystTables();
      const rows = (await p.query(`SELECT id, day, trigger, created_at, status, report->>'health' AS health, report->>'summary' AS summary FROM mk_analyst_reports WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 30`, [currentTenant()])).rows;
      res.json({ success: true, reports: rows.map(r => ({ id: Number(r.id), day: r.day, trigger: r.trigger, createdAt: r.created_at, status: r.status, health: r.health, summary: r.summary })) });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.get('/api/analyst/reports/:id', async (req, res) => {
    try {
      const p = await ensureAnalystTables();
      const r = (await p.query(`SELECT * FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()])).rows[0];
      res.json({ success: !!r, report: rowOut(r), error: r ? undefined : 'לא נמצא' });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // ✅ carry out a recommendation that has a direct change (its value may be edited on the card)
  app.post('/api/analyst/reports/:id/recommendations/:recId/execute', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    const p = await ensureAnalystTables();
    const id = Number(req.params.id), recId = String(req.params.recId);
    let rec: any = null;
    const c = await p.connect();
    try {
      await c.query('BEGIN');
      const r = (await c.query(`SELECT recommendations FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [id, currentTenant()])).rows[0];
      const recs = r?.recommendations || [];
      rec = recs.find((x: any) => x.id === recId);
      if (!rec?.change) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'להצעה הזו אין שינוי לביצוע ישיר' }); }
      if (!['open', 'queued'].includes(rec.status)) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'ההצעה כבר בוצעה או בביצוע' }); }
      rec.status = 'running';
      await c.query(`UPDATE mk_analyst_reports SET recommendations = $2::jsonb WHERE id = $1`, [id, JSON.stringify(recs)]);
      await c.query('COMMIT');
    } catch (e: any) { await c.query('ROLLBACK').catch(() => {}); c.release(); return res.json({ success: false, error: e?.message }); }
    c.release();
    const out = await executeChange(rec.change, req.body?.params, `הצעת האנליסט: ${rec.title}`);
    const r = (await p.query(`SELECT recommendations FROM mk_analyst_reports WHERE id = $1`, [id])).rows[0];
    const recs = (r.recommendations || []).map((x: any) => x.id !== recId ? x : {
      ...x, status: out.success ? 'done' : 'open', decidedBy: who(), decidedAt: new Date().toISOString(),
      result: { ok: !!out.success, error: out.error || null, note: out.note || null, by: who(), at: new Date().toISOString(), params: req.body?.params || null },
    });
    await p.query(`UPDATE mk_analyst_reports SET recommendations = $2::jsonb WHERE id = $1`, [id, JSON.stringify(recs)]);
    res.json({ success: !!out.success, error: out.error, note: out.note, recommendations: recs });
  });

  // 🤔 the analyst's opinion on a change the person wants to make by hand — before it is made
  app.post('/api/analyst/reports/:id/opinion', async (req, res) => {
    try {
      const p = await ensureAnalystTables();
      const row = (await p.query(`SELECT data, report FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!row) return res.json({ success: false, error: 'הדו"ח לא נמצא' });
      const ch = cleanChange(req.body?.change || {}, 0);
      const camp = (row.data?.campaigns || []).find((x: any) => x.id === ch.campaignId);
      if (!camp || !DIRECT.includes(ch.action)) return res.json({ success: false, error: 'השינוי לא שלם' });
      const opinion = await opinionOn(row, camp, ch, String(req.body?.note || ''));
      res.json({ success: true, opinion });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // ✅ a manual change (after the opinion), kept on the report
  app.post('/api/analyst/reports/:id/manual', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    const p = await ensureAnalystTables();
    const id = Number(req.params.id);
    const row = (await p.query(`SELECT data FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [id, currentTenant()])).rows[0];
    if (!row) return res.json({ success: false, error: 'הדו"ח לא נמצא' });
    const ch = cleanChange(req.body?.change || {}, 0);
    if (!DIRECT.includes(ch.action)) return res.json({ success: false, error: 'השינוי לא שלם - חסר יעד או ערך' });
    if (!(row.data?.campaigns || []).some((x: any) => x.id === ch.campaignId)) return res.json({ success: false, error: 'הקמפיין לא בניתוח' });
    const out = await executeChange(ch, null, `שינוי ידני: ${ch.what || ch.action}`);
    const entry = {
      at: new Date().toISOString(), by: who(), action: ch.action, campaignId: ch.campaignId, targetIds: ch.targetIds, targetName: ch.targetName, params: ch.params, what: ch.what,
      opinion: req.body?.opinion ? { verdict: String(req.body.opinion.verdict || ''), risk: String(req.body.opinion.risk || '') } : null,
      ok: !!out.success, error: out.error || null, note: out.note || null,
    };
    const upd = await p.query(`UPDATE mk_analyst_reports SET manual_changes = COALESCE(manual_changes, '[]'::jsonb) || $2::jsonb WHERE id = $1 RETURNING manual_changes`, [id, JSON.stringify([entry])]);
    res.json({ success: !!out.success, error: out.error, note: out.note, manualChanges: upd.rows[0].manual_changes });
  });

  // 💬 a conversation with the analyst (Haim, 2026-12-12 — "a place to talk to it: ask questions and ask for
  // changes — e.g. 'ad set' isn't clear to me"): plain-Hebrew answers from this report's data, and changes it
  // prepares in the planner's vocabulary — nothing is done until the person taps "✅ בצע" (→ /manual).
  app.get('/api/analyst/reports/:id/chat', async (req, res) => {
    try {
      const p = await ensureAnalystTables();
      const row = (await p.query(`SELECT chat FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()])).rows[0];
      res.json({ success: true, chat: row?.chat || [] });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.post('/api/analyst/reports/:id/chat', async (req, res) => {
    const deadline = Date.now() + 50000;
    try {
      const p = await ensureAnalystTables();
      const id = Number(req.params.id);
      const row = (await p.query(`SELECT data, report, recommendations, chat FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [id, currentTenant()])).rows[0];
      if (!row) return res.json({ success: false, error: 'הדו"ח לא נמצא' });
      const text = String(req.body?.text || '').trim().slice(0, 2000);
      if (!text) return res.json({ success: false, error: 'אין שאלה' });
      if (req.body?.reset) await p.query(`UPDATE mk_analyst_reports SET chat = '[]'::jsonb WHERE id = $1`, [id]);
      const history = req.body?.reset ? [] : (row.chat || []);
      const focus = String(req.body?.campaignId || '').replace(/\D/g, '');
      const changes = await p.query(`SELECT campaign_id, object_type, object_name, action, title, before, after, status, error, done_at FROM mk_changes WHERE tenant_id = $1 AND done_at > now() - interval '30 days' ${focus ? 'AND campaign_id = $2' : ''} ORDER BY done_at DESC LIMIT 40`, focus ? [currentTenant(), focus] : [currentTenant()]).then(r => r.rows).catch(() => []);
      const input = chatInput(row, focus, changes);
      const convo = history.slice(-12).map((m: any) => `${m.role === 'user' ? 'בעל העסק' : 'אתה'}: ${String(m.text || '').slice(0, 1500)}`).join('\n');
      const ai = await aiJson(CHAT_SYSTEM, `הנתונים:\n${JSON.stringify(input)}\n\nהשיחה עד עכשיו:\n${convo || '(אין)'}\n\nההודעה החדשה של בעל העסק: ${text}`, 'שיחה עם האנליסט', 'chat', { maxTokens: 6000, timeoutMs: 40000, deadline, fast: true });
      const o = ai.text ? parseJson(ai.text) : null;
      if (!o?.answer) return res.json({ success: false, error: `לא הצלחתי לענות (${ai.error || 'תשובה לא קריאה'}). אפשר לנסות שוב.` });
      const known = new Set<string>((row.data?.campaigns || []).map((c: any) => c.id));
      const proposed = (Array.isArray(o.changes) ? o.changes : []).slice(0, 5).map((c: any, i: number) => cleanChange(c, i))
        .filter((c: any) => DIRECT.includes(c.action) && c.campaignId && known.has(c.campaignId));
      const now = new Date().toISOString();
      const msgs = [
        { role: 'user', text, at: now, by: who() },
        { role: 'analyst', text: String(o.answer).slice(0, 6000), changes: proposed, at: now },
      ];
      const upd = await p.query(`UPDATE mk_analyst_reports SET chat = COALESCE(chat, '[]'::jsonb) || $2::jsonb WHERE id = $1 RETURNING chat`, [id, JSON.stringify(msgs)]);
      res.json({ success: true, chat: upd.rows[0].chat });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  // a proposed change from the chat was carried out (or failed) — kept on the message
  app.post('/api/analyst/reports/:id/chat/:idx/changes/:cid', async (req, res) => {
    try {
      const p = await ensureAnalystTables();
      const id = Number(req.params.id), idx = Number(req.params.idx);
      const row = (await p.query(`SELECT chat FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [id, currentTenant()])).rows[0];
      const chat = row?.chat || [];
      const m = chat[idx];
      if (!m) return res.json({ success: false, error: 'ההודעה לא נמצאה' });
      m.changes = (m.changes || []).map((c: any) => c.id !== req.params.cid ? c : { ...c, status: req.body?.status === 'done' ? 'done' : req.body?.status === 'dismissed' ? 'dismissed' : 'failed', result: { error: req.body?.error || null, at: new Date().toISOString(), by: who() } });
      await p.query(`UPDATE mk_analyst_reports SET chat = $2::jsonb WHERE id = $1`, [id, JSON.stringify(chat)]);
      res.json({ success: true, chat });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // step 1 (the screen calls step 2 right after)
  app.post('/api/analyst/collect', async (_req, res) => {
    try {
      const { id, data } = await collect('manual');
      if (!id) return res.json({ success: false, error: 'אין מסד נתונים - אי אפשר לשמור את הניתוח', campaigns: data.campaigns.length });
      res.json({ success: true, id, campaigns: data.campaigns.length, failed: data.failed });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה באיסוף הנתונים' }); }
  });

  app.post('/api/analyst/reports/:id/think', async (req, res) => {
    try { res.json({ success: true, report: await thinkStep(Number(req.params.id), Date.now() + 52000) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה בניתוח' }); }
  });

  // a person decides on one recommendation: queued (for the next stage's agents) / dismissed / open
  app.post('/api/analyst/reports/:id/recommendations/:recId', async (req, res) => {
    const status = String(req.body?.status || '');
    if (!['open', 'queued', 'dismissed'].includes(status)) return res.json({ success: false, error: 'סטטוס לא מוכר' });
    try {
      const p = await ensureAnalystTables();
      const c = await p.connect();
      try {
        await c.query('BEGIN');
        const r = (await c.query(`SELECT recommendations FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [Number(req.params.id), currentTenant()])).rows[0];
        if (!r) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'לא נמצא' }); }
        const recs = (r.recommendations || []).map((x: any) => x.id === req.params.recId
          ? { ...x, status, decidedBy: status === 'open' ? null : currentUser()?.email || null, decidedAt: status === 'open' ? null : new Date().toISOString(), note: req.body?.note ? String(req.body.note).slice(0, 500) : x.note }
          : x);
        await c.query(`UPDATE mk_analyst_reports SET recommendations = $2::jsonb WHERE id = $1`, [Number(req.params.id), JSON.stringify(recs)]);
        await c.query('COMMIT');
        res.json({ success: true, recommendations: recs });
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // what's waiting for the agents (stage 2 reads this): every queued recommendation of the last 30 days
  app.get('/api/analyst/queue', async (_req, res) => {
    if (!db()) return res.json({ success: true, items: [] });
    try {
      const p = await ensureAnalystTables();
      const rows = (await p.query(
        `SELECT r.id AS report_id, r.day, x AS rec FROM mk_analyst_reports r, jsonb_array_elements(COALESCE(r.recommendations, '[]'::jsonb)) x
          WHERE r.tenant_id = $1 AND r.created_at > now() - interval '30 days' AND x->>'status' = 'queued' ORDER BY r.created_at DESC`,
        [currentTenant()],
      )).rows;
      res.json({ success: true, items: rows.map(r => ({ reportId: Number(r.report_id), day: r.day, ...r.rec })) });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });
}

export const _test = { creativeParts, aspect, campaignKpis, alertsFor, shiftDay };
