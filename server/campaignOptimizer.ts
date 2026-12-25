// Maintaining a running campaign (Haim, 2026-11-19 - "before a new campaign, let's maintain an
// existing one: analyse it, suggest changes, approve and execute"):
//
//  1. ANALYSE  POST /api/meta-ads/campaigns/:id/analyze - reads the campaign, its ad sets and ads,
//     their results (7 / 30 days, the last 14 days by day, placements, age & gender) and asks the AI
//     for findings and concrete suggestions. Each suggestion is checked here (`validate`) against a
//     fixed list of actions and hard limits; what the AI suggests outside that list is shown as advice
//     only ("manual"). The analysis + suggestions are stored (mk_optimizations) with every target's
//     value at the time ("before").
//  2. APPROVE + EXECUTE  POST /api/meta-ads/optimizations/:id/execute - only the suggestions the
//     person ticked (a budget can be edited). Each target is read again first: if it changed since
//     the analysis, it's skipped. Every change is written to mk_changes with before / after / who.
//  3. UNDO  POST /api/meta-ads/changes/:id/undo - writes "before" back (same re-read check).
//
// Nothing happens at Meta without a person's approval, and nothing at all without DATABASE_URL (a
// change to a live campaign must be recorded and undoable). Needs the token's ads_management.
import express from 'express';
import jwt from 'jsonwebtoken';
import { adsCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { aiJson } from './ai.js';
import { db, ensureTables } from './db.js';
import { currentUser } from './tenant.js';
import { currentTenant } from './tenant.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
type Creds = { token: string; accountId: string };

export async function gget(path: string, token: string, params: Record<string, string> = {}): Promise<{ ok: boolean; data: any }> {
  const url = path.startsWith('http') ? path : `${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token })}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch (e: any) {
    return { ok: false, data: { error: { message: e?.message || 'network' } } };
  }
}

export async function gpost(path: string, token: string, body: Record<string, string>): Promise<{ ok: boolean; data: any }> {
  try {
    const r = await fetch(`${GRAPH}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...body, access_token: token }),
      signal: AbortSignal.timeout(25000),
    });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch (e: any) {
    return { ok: false, data: { error: { message: e?.message || 'network' } } };
  }
}

export const metaErr = (d: any) => {
  const e = d?.error;
  if (!e) return 'שגיאה לא ידועה מ-Meta';
  return [e.error_user_title, e.error_user_msg || e.message, e.code ? `(#${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''].filter(Boolean).join(' · ');
};

async function allPages(path: string, token: string, params: Record<string, string>): Promise<{ ok: boolean; rows: any[]; error?: string }> {
  const first = await gget(path, token, { limit: '200', ...params });
  if (!first.ok) return { ok: false, rows: [], error: metaErr(first.data) };
  const rows = [...(first.data?.data || [])];
  let next = first.data?.paging?.next;
  for (let i = 0; next && i < 10; i++) {
    const p = await gget(next, token);
    if (!p.ok) break;
    rows.push(...(p.data?.data || []));
    next = p.data?.paging?.next;
  }
  return { ok: true, rows };
}

// ---------- reading the campaign ----------

const LEAD_TYPES = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'leadgen_grouped'];
// Bookings / purchases Meta attributed to the ads (from the pixel and the CRM's Conversions API events)
const SCHEDULE_TYPES = ['schedule_total', 'schedule_website', 'offsite_conversion.fb_pixel_schedule', 'schedule'];
const PURCHASE_TYPES = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'];
const actionOf = (row: any, types: string[]) => {
  for (const t of types) {
    const a = (row?.actions || []).find((x: any) => x.action_type === t);
    if (a) return Number(a.value) || 0;
  }
  return 0;
};
const leadsOf = (row: any) => {
  for (const t of LEAD_TYPES) {
    const a = (row?.actions || []).find((x: any) => x.action_type === t);
    if (a) return Number(a.value) || 0;
  }
  return 0;
};
const num = (v: any) => (v == null || v === '' ? 0 : Number(v) || 0);
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function metrics(row: any) {
  if (!row) return null;
  const spend = num(row.spend);
  const leads = leadsOf(row);
  return {
    spend: round(spend), impressions: num(row.impressions), reach: num(row.reach), frequency: round(num(row.frequency)),
    clicks: num(row.clicks), ctr: round(num(row.ctr)), cpm: round(num(row.cpm)), leads, cpl: leads ? round(spend / leads) : null,
  };
}

const INSIGHT_FIELDS = 'campaign_id,adset_id,ad_id,spend,impressions,reach,frequency,clicks,ctr,cpm,actions';
const ADSET_FIELDS = 'id,name,status,effective_status,optimization_goal,billing_event,bid_strategy,bid_amount,daily_budget,lifetime_budget,targeting,promoted_object,destination_type,learning_stage_info,value_rule_set_id,value_rules_applied,bid_adjustments,start_time';
const AD_FIELDS = 'id,name,adset_id,status,effective_status,created_time,creative{id,object_type,body,title,image_url,thumbnail_url,video_id,asset_feed_spec,object_story_spec}';

export function targetingSummary(t: any) {
  if (!t) return null;
  const geo = t.geo_locations || {};
  return {
    age: `${ageOf(t).min}-${ageOf(t).max}`,
    genders: t.genders || 'all',
    places: [
      ...(geo.countries || []),
      ...(geo.regions || []).map((r: any) => r.name),
      ...(geo.cities || []).map((c: any) => `${c.name}${c.radius ? ` +${c.radius}${c.distance_unit === 'mile' ? 'mi' : 'km'}` : ''}`),
      ...(geo.custom_locations || []).map((c: any) => `${c.name || c.address_string || 'point'} r${c.radius}${c.distance_unit === 'mile' ? 'mi' : 'km'}`),
    ],
    customAudiences: (t.custom_audiences || []).map((a: any) => a.name || a.id),
    excludedAudiences: (t.excluded_custom_audiences || []).map((a: any) => a.name || a.id),
    interests: (t.flexible_spec || []).flatMap((s: any) => Object.values(s || {}).flat().map((x: any) => x?.name)).filter(Boolean),
    advantageAudience: t.targeting_automation?.advantage_audience ?? null,
    placements: t.publisher_platforms ? { platforms: t.publisher_platforms, fb: t.facebook_positions, ig: t.instagram_positions } : 'advantage+',
  };
}

function creativeKind(c: any) {
  if (!c) return '';
  if (c.asset_feed_spec) return `flexible (${c.asset_feed_spec.images?.length || 0} images, ${c.asset_feed_spec.videos?.length || 0} videos, ${c.asset_feed_spec.bodies?.length || 0} texts)`;
  if (c.object_story_spec?.link_data?.child_attachments) return 'carousel';
  if (c.video_id || c.object_story_spec?.video_data) return 'video';
  return 'image';
}

// What the campaign's leads did in the CRM (booked / bought / revenue in ILS, by ad set and ad) -
// the CRM's POST /api/marketing/campaign-outcomes (server/campaignOutcomes.ts there), same matching
// as its ROI table. null = no CRM for this business / not reachable (the analysis goes on without it).
export async function crmOutcomes(body: any, timeoutMs = 15000): Promise<any | null> {
  const secret = process.env.SSO_SHARED_SECRET;
  if (!secret) return null;
  try {
    const token = jwt.sign({ typ: 'marketing-outcomes', portalTenantId: Number(currentTenant()) }, secret, { expiresIn: '2m' });
    const r = await fetch(`${process.env.CRM_URL || 'https://crm.smartesek.com'}/api/marketing/campaign-outcomes`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-marketing-token': token },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const d: any = await r.json().catch(() => null);
    return r.ok && d?.found ? d : null;
  } catch {
    return null;
  }
}

// The periods the CRM computes, in Israel calendar days, by MATURITY (Haim, 2026-11-19 - "we want to
// know what a period's leads did; last week's leads haven't bought yet, so no ROAS for them"):
//  last7  - the last 7 days (today included): leads / bookings only, too early for purchases;
//  last30 - the last 30 days: purchases still coming in (partial ROAS);
//  prev30 - 30-60 days ago: matured - the real ROAS.
// The same days as the dashboard's "7 ימים" / "30 יום" presets.
export const israelToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
export const shiftDay = (day: string, n: number) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + n)).toISOString().slice(0, 10);
export function outcomePeriods(today = israelToday()) {
  return [
    { key: 'last7', since: shiftDay(today, -6), until: today, label: '7 הימים האחרונים', maturity: 'early' },
    { key: 'last30', since: shiftDay(today, -29), until: today, label: '30 הימים האחרונים', maturity: 'partial' },
    { key: 'prev30', since: shiftDay(today, -59), until: shiftDay(today, -30), label: 'לפני 30–60 יום', maturity: 'mature' },
  ] as const;
}

// The chart's weeks: 9 periods of 7 Israel days ending today (~60 days), oldest first, each with its
// maturity like the table's periods.
export function outcomeWeeks(today = israelToday()) {
  return Array.from({ length: 9 }, (_, i) => {
    const back = 8 - i;
    const until = shiftDay(today, -7 * back), since = shiftDay(until, -6);
    return { key: `w${i}`, since, until, maturity: back === 0 ? 'early' : back <= 3 ? 'partial' : 'mature' };
  });
}

// ILS for one unit of the ad account's currency (the optics bills in USD), to compare spend with CRM
// revenue. null when it can't be read.
export async function ilsPerUnit(currency: string): Promise<number | null> {
  if (!currency || currency === 'ILS') return 1;
  try {
    const r = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}&symbols=ILS`, { signal: AbortSignal.timeout(6000) });
    const d: any = await r.json();
    return Number(d?.rates?.ILS) || null;
  } catch {
    return null;
  }
}

export async function readCampaign(creds: Creds, campaignId: string) {
  const { token, accountId } = creds;
  const regionsP = allPages(`${campaignId}/insights`, token, { level: 'campaign', time_range: JSON.stringify({ since: shiftDay(israelToday(), -59), until: israelToday() }), breakdowns: 'region', fields: 'spend,impressions,clicks,actions' });
  const [account, campaign, adsets, ads, ins7Adset, ins30Adset, ins7Ad, ins30Ad, daily, placements, ageGender, ruleSets] = await Promise.all([
    gget(accountId, token, { fields: 'currency,timezone_name,min_daily_budget,name' }),
    gget(campaignId, token, { fields: 'id,name,status,effective_status,objective,buying_type,bid_strategy,daily_budget,lifetime_budget,special_ad_categories,start_time,account_id' }),
    allPages(`${campaignId}/adsets`, token, { fields: ADSET_FIELDS }),
    allPages(`${campaignId}/ads`, token, { fields: AD_FIELDS }),
    allPages(`${campaignId}/insights`, token, { level: 'adset', date_preset: 'last_7d', fields: INSIGHT_FIELDS }),
    allPages(`${campaignId}/insights`, token, { level: 'adset', date_preset: 'last_30d', fields: INSIGHT_FIELDS }),
    allPages(`${campaignId}/insights`, token, { level: 'ad', date_preset: 'last_7d', fields: INSIGHT_FIELDS }),
    allPages(`${campaignId}/insights`, token, { level: 'ad', date_preset: 'last_30d', fields: INSIGHT_FIELDS }),
    allPages(`${campaignId}/insights`, token, { level: 'campaign', date_preset: 'last_14d', time_increment: '1', fields: 'spend,impressions,clicks,actions,date_start' }),
    allPages(`${campaignId}/insights`, token, { level: 'campaign', date_preset: 'last_30d', breakdowns: 'publisher_platform,platform_position', fields: 'spend,impressions,clicks,ctr,actions' }),
    allPages(`${campaignId}/insights`, token, { level: 'campaign', time_range: JSON.stringify({ since: shiftDay(israelToday(), -59), until: israelToday() }), breakdowns: 'age,gender', fields: 'spend,impressions,clicks,actions' }),
    allPages(`${accountId}/value_rule_set`, token, { fields: 'id,name,status' }),
  ]);
  const currency = account.data?.currency || '';
  const periods = outcomePeriods();
  const weeks = outcomeWeeks();
  const [crmRes, ilsRate] = await Promise.all([
    crmOutcomes({
      campaignId, campaignName: campaign.data?.name || '',
      adsets: adsets.rows.map((x: any) => ({ id: String(x.id), name: String(x.name || '') })),
      ads: ads.rows.map((x: any) => ({ id: String(x.id), name: String(x.name || '') })),
      periods: [...periods, ...weeks, { key: 'p60', since: shiftDay(israelToday(), -59), until: israelToday() }].map(p => ({ key: p.key, since: p.since, until: p.until })),
    }),
    ilsPerUnit(currency),
  ]);
  // each period: the CRM dashboard's bottom line for the same days - every Meta lead of the period
  // (by source, whatever its campaign name) and the whole account's spend, computed by the CRM exactly
  // like its ROI table (Haim, 2026-11-19: "don't match by campaign name - I may have renamed it; Meta
  // leads"). This campaign's own spend goes alongside; per ad set / ad stays by name where known.
  const crm = Array.isArray(crmRes?.periods)
    ? periods.map(p => {
        const r: any = crmRes.periods.find((x: any) => x.key === p.key) || {};
        const t = r.total;
        return {
          ...p, ...r,
          spendIls: t ? t.spendIls : r.spendIls ?? null,
          fbLeads: t ? t.fbLeads : r.fbLeads ?? null,
          leads: t ? t.leads : 0, booked: t ? t.booked : 0, buyers: t ? t.buyers : 0, revenue: t ? t.revenue : 0,
          campaignSpendIls: r.spendIls ?? null,
          // this campaign's own leads by name (like the dashboard's row) - the analyst's cost per booked / buyer
          own: { leads: r.leads ?? 0, booked: r.booked ?? 0, buyers: r.buyers ?? 0, revenue: r.revenue ?? 0 },
          campaignsWithSpend: t?.campaignsWithSpend ?? null,
        };
      })
    : null;
  // the weekly chart: the same bottom line per week (all Meta leads, the account's spend)
  const crmWeeks = Array.isArray(crmRes?.periods)
    ? weeks.map(w => {
        const r: any = crmRes.periods.find((x: any) => x.key === w.key) || {};
        const t = r.total;
        return { ...w, spendIls: t?.spendIls ?? null, leads: t?.leads ?? 0, booked: t?.booked ?? 0, buyers: t?.buyers ?? 0, revenue: t?.revenue ?? 0 };
      })
    : null;
  // the CRM's leads of the last 60 days by city (all Meta leads, like the dashboard's bottom line)
  const p60: any = Array.isArray(crmRes?.periods) ? crmRes.periods.find((x: any) => x.key === 'p60') : null;
  const crmCities = p60?.total?.byCity
    ? Object.entries(p60.total.byCity as Record<string, any>).map(([city, c]) => ({ city, ...c })).sort((a: any, b: any) => b.leads - a.leads)
    : null;
  if (!campaign.ok) throw new Error(metaErr(campaign.data));
  if (String(campaign.data?.account_id || '') && `act_${campaign.data.account_id}` !== accountId) throw new Error('הקמפיין לא שייך לחשבון המודעות של העסק');
  const by = (rows: any[], key: string) => new Map(rows.map(r => [String(r[key]), r]));
  const a7 = by(ins7Adset.rows, 'adset_id'), a30 = by(ins30Adset.rows, 'adset_id');
  const d7 = by(ins7Ad.rows, 'ad_id'), d30 = by(ins30Ad.rows, 'ad_id');
  return {
    currency,
    ilsRate,
    crm,
    crmWeeks,
    crmCities,
    timezone: account.data?.timezone_name || '',
    minDailyBudget: num(account.data?.min_daily_budget),
    campaign: campaign.data,
    adsets: adsets.rows.map(s => ({ ...s, m7: metrics(a7.get(String(s.id))), m30: metrics(a30.get(String(s.id))) })),
    ads: ads.rows.map(a => ({ ...a, m7: metrics(d7.get(String(a.id))), m30: metrics(d30.get(String(a.id))) })),
    daily: daily.rows.map(r => ({ date: r.date_start, spend: round(num(r.spend)), leads: leadsOf(r), clicks: num(r.clicks) })),
    placements: placements.rows.map(r => ({ platform: r.publisher_platform, position: r.platform_position, spend: round(num(r.spend)), impressions: num(r.impressions), ctr: round(num(r.ctr)), leads: leadsOf(r) })),
    ageGender: ageGender.rows.map(r => ({ age: r.age, gender: r.gender, spend: round(num(r.spend)), leads: leadsOf(r), booked: actionOf(r, SCHEDULE_TYPES), purchases: actionOf(r, PURCHASE_TYPES) })),
    regions: (await regionsP).rows.map(r => ({ region: r.region, spend: round(num(r.spend)), leads: leadsOf(r), booked: actionOf(r, SCHEDULE_TYPES), purchases: actionOf(r, PURCHASE_TYPES) })),
    valueRuleSets: ruleSets.rows,
    readErrors: [adsets, ads, ins7Adset, ins30Adset, daily, placements, ageGender].filter(x => !x.ok).map(x => x.error),
  };
}

export type CampaignData = Awaited<ReturnType<typeof readCampaign>>;

// What the AI sees: compact, amounts in the account's currency (major units).
export function forAi(d: CampaignData) {
  const minor = (v: any) => (v == null || v === '' ? null : round(num(v) / 100));
  const crm: any[] | null = d.crm;
  return {
    currency: d.currency,
    ilsPerCurrencyUnit: d.ilsRate,
    crmByPeriod: crm
      ? crm.map((p: any) => ({
          period: p.label, from: p.since, to: p.until, maturity: p.maturity,
          spendIls: p.spendIls, metaLeads: p.fbLeads, crmLeads: p.leads, booked: p.booked, buyers: p.buyers, revenueIls: p.revenue,
          roas: p.maturity === 'early' || !p.spendIls ? null : Math.round((p.revenue / p.spendIls) * 10) / 10,
          leadsWithUnknownAdset: p.unattributedAdset,
          note: `account level, like the CRM dashboard: all Meta leads of the period and the spend of all ${p.campaignsWithSpend ?? '?'} campaigns that ran; this campaign's own spend: ${p.campaignSpendIls ?? '?'} ILS`,
          thisCampaignSpendIls: p.campaignSpendIls,
          campaignsThatRan: p.campaignsWithSpend,
        }))
      : 'no CRM data for this business',
    campaign: {
      id: d.campaign.id, name: d.campaign.name, status: d.campaign.effective_status, objective: d.campaign.objective,
      bidStrategy: d.campaign.bid_strategy, dailyBudget: minor(d.campaign.daily_budget), lifetimeBudget: minor(d.campaign.lifetime_budget),
      budgetLevel: d.campaign.daily_budget || d.campaign.lifetime_budget ? 'campaign (CBO)' : 'ad set',
    },
    adsets: d.adsets.map(s => ({
      id: s.id, name: s.name, status: s.effective_status, configuredStatus: s.status, optimizationGoal: s.optimization_goal, bidStrategy: s.bid_strategy,
      dailyBudget: minor(s.daily_budget), learning: s.learning_stage_info?.status || null, valueRuleSet: s.value_rule_set_id || null,
      targeting: targetingSummary(s.targeting), last7: s.m7, last30: s.m30,
      crm: crm ? Object.fromEntries(crm.map((p: any) => [p.key, p.byAdset?.[String(s.id)] || null])) : null,
    })),
    ads: d.ads.map(a => ({
      id: a.id, adsetId: a.adset_id, name: a.name, status: a.effective_status, configuredStatus: a.status, created: a.created_time,
      kind: creativeKind(a.creative), text: String(a.creative?.body || a.creative?.asset_feed_spec?.bodies?.[0]?.text || '').slice(0, 220),
      last7: a.m7, last30: a.m30,
      crm: crm ? Object.fromEntries(crm.map((p: any) => [p.key, p.byAd?.[String(a.id)] || null])) : null,
    })),
    last14DaysByDay: d.daily,
    placementsLast30: d.placements,
    ageGenderLast60: d.ageGender,
    regionsLast60: d.regions,
    crmLeadsByCityLast60: d.crmCities?.slice(0, 15) || null,
    valueRuleSetsInAccount: d.valueRuleSets.map((r: any) => ({ id: r.id, name: r.name })),
  };
}

const SYSTEM = `אתה מנהל קמפיינים בכיר של Meta (פייסבוק ואינסטגרם) שמתחזק קמפיין קיים של עסק קטן בישראל.
קיבלת את הגדרות הקמפיין, סטי המודעות והמודעות, והתוצאות שלהם (7 ו-30 יום, 14 ימים אחרונים לפי יום, מיקומים, גיל ומגדר). הסכומים במטבע החשבון.
המטרה: יותר לקוחות שקובעים תור וקונים, בעלות נמוכה יותר, בלי לשבור מה שעובד.

נתוני ה-CRM (crmByPeriod): מה עשו כל לידי Meta שנכנסו בכל תקופה - קבעו תור (booked), קנו (buyers), הכניסו (revenueIls), מול ההוצאה של כל החשבון באותה תקופה בשקלים (spendIls) - בדיוק השורה התחתונה של דשבורד ה-CRM (ברמת החשבון, לא לפי שם קמפיין; ההוצאה של הקמפיין הזה ב-thisCampaignSpendIls). בכל סט / מודעה שדה crm - רק לידים שיודעים לשייך לפי שם הסט / המודעה, ולכן חלקי.
- maturity: "early" = 7 הימים האחרונים - הלידים עוד לא הספיקו לקנות: לשפוט רק לידים ותורים, אין ROAS (roas = null) ואסור להסיק מהיעדר רכישות. "partial" = 30 הימים האחרונים - רכישות עוד מגיעות, ROAS חלקי. "mature" = לפני 30–60 יום - הלידים הבשילו: זה ה-ROAS האמיתי של הקמפיין.
- כשיש נתוני CRM - הם קובעים יותר מהעלות לליד: סט/מודעה עם לידים יקרים יותר אבל יותר תורים ורכישות עדיף על לידים זולים שלא קובעים.
- אם crm חסר בסט/מודעה - ייתכן שהלידים לא שויכו (leadsWithUnknownAdset); לא להסיק מזה שאין תוצאות.
- לציין בממצאים את העלות לתור ואת ה-ROAS כשאפשר.
- ageGenderLast60 / regionsLast60: הוצאה, לידים, ותורים / רכישות כפי שמטא שייכה אותם למודעות (חלקי - מטא משייכת רק חלק מהאירועים). crmLeadsByCityLast60: לידי Meta ב-CRM לפי עיר (רק לידים שהעיר שלהם ידועה). אפשר להציע שינוי גיל (set_adset_age) כשקבוצת גיל מוציאה הרבה ומביאה מעט.
- בטקסטים (summary / findings / why / expected) לכתוב סכומים בשקלים בלבד (₪, אחרי המרה לפי ilsPerCurrencyUnit), לא בדולרים ולא "USD". רק ב-params.dailyBudget - המספר במטבע החשבון.

כללים מקצועיים:
- לא להסיק מסקנות ממעט נתונים: מודעה/סט עם פחות מ-3 לידים או הוצאה נמוכה מפי 2 מהעלות לליד הממוצעת - "אין מספיק נתונים", לא לעצור.
- סט בשלב למידה (LEARNING) - לא לשנות בו תקציב או קהל, אלא אם הוא באמת שורף כסף בלי תוצאות.
- שינוי תקציב: עד 30% בבת אחת (שינוי גדול מאפס את הלמידה).
- לא לעצור את המודעה הפעילה האחרונה בסט.
- להעדיף: לעצור מודעות חלשות בבירור, להעביר תקציב לסט שמביא לידים זולים, להתריע על תדירות גבוהה (מעל ~3 ב-7 ימים = שחיקה - להציע קריאייטיב חדש).
- אם הכל תקין - לומר את זה, ולא להמציא שינויים.

פעולות שאפשר לבצע אוטומטית (action):
- "pause_ad" / "activate_ad" - targetId = מזהה מודעה.
- "pause_adset" / "activate_adset" - targetId = מזהה סט.
- "set_adset_daily_budget" - targetId = סט, params: { "dailyBudget": מספר במטבע החשבון } (רק כשהתקציב ברמת הסט).
- "set_campaign_daily_budget" - targetId = הקמפיין, params: { "dailyBudget": מספר } (רק כשהתקציב ברמת הקמפיין).
- "set_adset_age" - targetId = סט, params: { "ageMin": 18-65, "ageMax": 18-65 }.
- "apply_value_rule_set" - targetId = סט, params: { "valueRuleSetId": מזהה מתוך valueRuleSetsInAccount }.
- כל המלצה אחרת (קריאייטיב חדש, טקסט חדש, קהל חדש, מבנה אחר) - action "manual", בלי targetId חובה.

החזר JSON בלבד, בעברית:
{
 "summary": "2-4 משפטים: איך הקמפיין עובד עכשיו",
 "health": "good" | "ok" | "bad",
 "findings": ["ממצא קצר עם מספרים", ...] (3-7),
 "suggestions": [
   { "action": "...", "targetId": "...", "params": {...}, "title": "מה לעשות, קצר", "why": "למה, עם המספרים", "expected": "מה צפוי לקרות", "risk": "low" | "medium" | "high" }
 ] (0-8, החשובות קודם)
}`;

// ---------- checking each suggestion ----------

export const EXEC_ACTIONS = ['pause_ad', 'activate_ad', 'pause_adset', 'activate_adset', 'pause_campaign', 'activate_campaign', 'set_adset_daily_budget', 'set_campaign_daily_budget', 'set_adset_age', 'apply_value_rule_set'] as const;
type ExecAction = typeof EXEC_ACTIONS[number];

export interface Suggestion {
  id: string;
  action: ExecAction | 'manual';
  targetType?: 'ad' | 'adset' | 'campaign';
  targetId?: string;
  targetName?: string;
  params?: Record<string, any>;
  title: string;
  why: string;
  expected?: string;
  risk: 'low' | 'medium' | 'high';
  executable: boolean;
  note?: string; // why it isn't executable / what was adjusted
  before?: Record<string, any>;
  after?: Record<string, any>;
}

function validate(raw: any, d: CampaignData, idx: number): Suggestion {
  const base: Suggestion = {
    id: `s${idx + 1}`,
    action: 'manual',
    title: String(raw?.title || '').slice(0, 200) || 'המלצה',
    why: String(raw?.why || '').slice(0, 800),
    expected: raw?.expected ? String(raw.expected).slice(0, 400) : undefined,
    risk: ['low', 'medium', 'high'].includes(raw?.risk) ? raw.risk : 'medium',
    executable: false,
  };
  const action = String(raw?.action || 'manual');
  if (!EXEC_ACTIONS.includes(action as ExecAction)) return base;
  const asAdvice = (note: string): Suggestion => ({ ...base, note });
  const targetId = String(raw?.targetId || '');
  const p = raw?.params || {};
  const adset = d.adsets.find(s => String(s.id) === targetId);
  const ad = d.ads.find(a => String(a.id) === targetId);
  const s: Suggestion = { ...base, action: action as ExecAction, targetId, params: p, executable: true };

  switch (action) {
    case 'pause_ad':
    case 'activate_ad': {
      if (!ad) return asAdvice('המודעה לא נמצאה בקמפיין');
      const to = action === 'pause_ad' ? 'PAUSED' : 'ACTIVE';
      if (ad.status === to) return asAdvice(to === 'PAUSED' ? 'המודעה כבר מושהית' : 'המודעה כבר פעילה');
      if (to === 'PAUSED') {
        const live = d.ads.filter(a => String(a.adset_id) === String(ad.adset_id) && a.status === 'ACTIVE');
        if (live.length <= 1) return asAdvice('זו המודעה הפעילה האחרונה בסט - עצירה שלה עוצרת את הסט כולו');
      }
      return { ...s, targetType: 'ad', targetName: ad.name, before: { status: ad.status }, after: { status: to } };
    }
    case 'pause_campaign':
    case 'activate_campaign': {
      if (String(d.campaign?.id) !== targetId) return asAdvice('הקמפיין לא נמצא');
      const to = action === 'pause_campaign' ? 'PAUSED' : 'ACTIVE';
      if (d.campaign.status === to) return asAdvice(to === 'PAUSED' ? 'הקמפיין כבר מושהה' : 'הקמפיין כבר פעיל');
      return { ...s, targetType: 'campaign', targetName: d.campaign.name, before: { status: d.campaign.status }, after: { status: to } };
    }
    case 'pause_adset':
    case 'activate_adset': {
      if (!adset) return asAdvice('הסט לא נמצא בקמפיין');
      const to = action === 'pause_adset' ? 'PAUSED' : 'ACTIVE';
      if (adset.status === to) return asAdvice(to === 'PAUSED' ? 'הסט כבר מושהה' : 'הסט כבר פעיל');
      if (to === 'PAUSED' && d.adsets.filter(x => x.status === 'ACTIVE').length <= 1) return asAdvice('זה הסט הפעיל האחרון - עצירה שלו עוצרת את הקמפיין');
      return { ...s, targetType: 'adset', targetName: adset.name, before: { status: adset.status }, after: { status: to } };
    }
    case 'set_adset_daily_budget':
    case 'set_campaign_daily_budget': {
      const isCampaign = action === 'set_campaign_daily_budget';
      const obj: any = isCampaign ? (String(d.campaign.id) === targetId ? d.campaign : null) : adset;
      if (!obj) return asAdvice('היעד לא נמצא בקמפיין');
      if (!obj.daily_budget) return asAdvice(isCampaign ? 'לקמפיין אין תקציב יומי ברמת הקמפיין' : 'לסט אין תקציב יומי משלו (התקציב ברמת הקמפיין)');
      const cur = num(obj.daily_budget); // minor units
      let next = Math.round(num(p.dailyBudget) * 100);
      if (!next) return asAdvice('לא צוין תקציב חדש');
      // hard limits: at most +50% / -50% in one change, never under the account's minimum
      const capped = Math.min(Math.max(next, Math.round(cur * 0.5)), Math.round(cur * 1.5));
      const curHe = ({ USD: 'דולר', EUR: 'יורו', ILS: 'ש"ח' } as Record<string, string>)[d.currency] || d.currency;
      const note = capped !== next ? `הוגבל ל-${round(capped / 100)} ${curHe}${d.ilsRate && d.currency !== 'ILS' ? ` (≈₪${Math.round((capped / 100) * d.ilsRate)})` : ''} ליום (שינוי של עד 50% בבת אחת)` : undefined;
      next = Math.max(capped, d.minDailyBudget || 0);
      if (next === cur) return asAdvice('התקציב החדש זהה לקיים');
      return {
        ...s, note, targetType: isCampaign ? 'campaign' : 'adset', targetName: obj.name, params: { dailyBudget: round(next / 100) },
        before: { daily_budget: cur }, after: { daily_budget: next },
      };
    }
    case 'set_adset_age': {
      if (!adset) return asAdvice('הסט לא נמצא בקמפיין');
      const t = adset.targeting || {};
      const now = ageOf(t);
      const min = Math.round(num(p.ageMin) || now.min), max = Math.round(num(p.ageMax) || now.max);
      if (min < 18 || max > 65 || min > max) return asAdvice('טווח גילאים לא תקין');
      if (now.min === min && now.max === max) return asAdvice('טווח הגילאים זהה לקיים');
      const advNote = t.targeting_automation?.advantage_audience === 1 ? 'בסט הזה Advantage+ קהל דלוק: הגיל נכתב כ"הצעת קהל" של מטא (מה שרואים במנהל המודעות), ומטא עדיין רשאית להראות את המודעה גם לגילאים אחרים כשהיא מוצאת שם לקוחות. כדי לחסום גילאים אחרים לגמרי - לכבות את Advantage+.' : undefined;
      return { ...s, note: [s.note, advNote].filter(Boolean).join(' ') || undefined, targetType: 'adset', targetName: adset.name, params: { ageMin: min, ageMax: max }, before: { age_min: now.min, age_max: now.max }, after: { age_min: min, age_max: max } };
    }
    case 'apply_value_rule_set': {
      if (!adset) return asAdvice('הסט לא נמצא בקמפיין');
      const rs = d.valueRuleSets.find((r: any) => String(r.id) === String(p.valueRuleSetId));
      if (!rs) return asAdvice('ערכת כללי הערך לא נמצאה בחשבון');
      if (adset.bid_adjustments) return asAdvice('לסט יש מכפילי הצעה (bid multipliers) - אי אפשר יחד עם כללי ערך');
      if (String(adset.value_rule_set_id || '') === String(rs.id)) return asAdvice('הסט כבר משתמש בערכה הזו');
      return { ...s, targetType: 'adset', targetName: adset.name, params: { valueRuleSetId: rs.id, valueRuleSetName: rs.name }, before: { value_rule_set_id: adset.value_rule_set_id || null }, after: { value_rule_set_id: String(rs.id) } };
    }
  }
  return base;
}

export function parseJson(text: string): any {
  try { return JSON.parse(text); } catch { /* try the outermost braces */ }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch { /* fall through */ } }
  return null;
}

// ---------- applying one change ----------

// a value rule set's rules with their criteria, in one plain shape (valueRules.ts; undo / verify go through here too)
export const RULES_FIELD = 'rules{name,adjust_sign,adjust_value,status,criterias{criteria_type,operator,criteria_values,criteria_value_types}}';
export function rulesOf(o: any): any[] {
  const l = (x: any) => (Array.isArray(x) ? x : Array.isArray(x?.data) ? x.data : []);
  return l(o?.rules).filter((r: any) => r.status !== 'DELETED').map((r: any) => ({ name: r.name, adjust_sign: r.adjust_sign, adjust_value: Number(r.adjust_value),
    criterias: l(r.criterias).map((c: any) => ({ criteria_type: c.criteria_type, operator: c.operator || 'CONTAINS', criteria_values: l(c.criteria_values).map(String), ...(l(c.criteria_value_types).length ? { criteria_value_types: l(c.criteria_value_types) } : {}) })) }));
}
export async function readTarget(token: string, type: string, id: string) {
  const fields = type === 'value_rule_set' ? `id,name,${RULES_FIELD}` : type === 'ad' ? 'id,status,creative{id}' : type === 'campaign' ? 'id,status,daily_budget' : 'id,status,daily_budget,targeting,value_rule_set_id,value_rules_applied,bid_adjustments';
  return gget(id, token, { fields });
}

// Is the object still as it was ("before")? Compares only the fields the change touches.
export function stillAsBefore(obj: any, before: Record<string, any>): boolean {
  return Object.entries(before).every(([k, v]) => {
    if (k === 'age_min' || k === 'age_max') return (k === 'age_min' ? ageOf(obj?.targeting).min : ageOf(obj?.targeting).max) === num(v);
    if (k === 'daily_budget') return num(obj?.[k]) === num(v);
    if (k === 'rules') { const sig = (l: any[]) => JSON.stringify(l.map(r => [r.adjust_sign, Number(r.adjust_value), r.criterias.map((c: any) => [c.criteria_type, [...c.criteria_values].map((x: any) => String(x).toLowerCase()).sort()])])); return sig(rulesOf(obj)) === sig(rulesOf({ rules: v })); }
    if (k === 'value_rule_set_id' && obj?.value_rules_applied === false) return !v; // taken off: Meta may keep the id
    if (k === 'creative_id') return String(obj?.creative?.id ?? '') === String(v ?? '');
    // location / gender / custom audiences ("📍 מיקום ומגדר", "🗑️ הסר מהסט"): compared on those only - Meta adds its own keys to targeting
    if (k === 'targeting') { const ids = (l: any) => (Array.isArray(l) ? l : []).map((a: any) => String(a?.id)).sort(); const pick = (t: any) => JSON.stringify({ g: t?.geo_locations?.cities || t?.geo_locations?.regions || t?.geo_locations?.countries || null, s: t?.genders || null, a: ids(t?.custom_audiences), x: ids(t?.excluded_custom_audiences) }); 
      // placements ("📍 מיקומי מודעה"): the platforms, and the positions the written value names
      const list = (l: any) => JSON.stringify([...(Array.isArray(l) ? l : [])].map(String).sort());
      const samePlaces = list(obj?.targeting?.publisher_platforms) === list(v?.publisher_platforms)
        && ['facebook_positions', 'instagram_positions'].every(f => !Array.isArray(v?.[f]) || list(obj?.targeting?.[f]) === list(v[f]));
      return samePlaces && pick(obj?.targeting) === pick(v); }
    return String(obj?.[k] ?? '') === String(v ?? '');
  });
}

// the age a person sees in Ads Manager: with Advantage+ audience on it's the age SUGGESTION (age_range);
// age_min / age_max are then only hard limits (min ≤ 25, max 65) - Haim, 2026-12-12: "the age didn't change"
export function ageOf(t: any): { min: number; max: number } {
  const adv = t?.targeting_automation?.advantage_audience === 1;
  if (adv && Array.isArray(t?.age_range) && t.age_range.length === 2) return { min: num(t.age_range[0]) || 18, max: num(t.age_range[1]) || 65 };
  return { min: num(t?.age_min) || 18, max: num(t?.age_max) || 65 };
}

export async function writeTarget(token: string, type: string, id: string, current: any, values: Record<string, any>) {
  const body: Record<string, string> = {};
  if ('rules' in values) body.rules = JSON.stringify(values.rules);
  if ('status' in values) body.status = String(values.status);
  if ('daily_budget' in values) body.daily_budget = String(values.daily_budget);
  if ('creative_id' in values) body.creative = JSON.stringify({ creative_id: String(values.creative_id) });
  if ('age_min' in values || 'age_max' in values) {
    const t: any = { ...(current?.targeting || {}) };
    const min = 'age_min' in values ? Number(values.age_min) : ageOf(t).min;
    const max = 'age_max' in values ? Number(values.age_max) : ageOf(t).max;
    if (t.targeting_automation?.advantage_audience === 1) {
      // Advantage+ audience: the asked age is the suggestion; the hard limits stay open (min ≤ 25, max 65)
      t.age_range = [min, max];
      t.age_min = Math.min(Number(t.age_min) || 18, min, 25);
      t.age_max = 65;
    } else {
      t.age_min = min; t.age_max = max;
      delete t.age_range; // Meta refuses age_range without Advantage+ audience (#100/1487079)
    }
    body.targeting = JSON.stringify(t);
  }
  if ('targeting' in values && values.targeting) body.targeting = JSON.stringify(values.targeting);
  if ('value_rule_set_id' in values) {
    if (values.value_rule_set_id) { body.value_rule_set_id = String(values.value_rule_set_id); body.value_rules_applied = 'true'; }
    else body.value_rules_applied = 'false';
  }
  return gpost(id, token, body);
}

// ---------- executing approved changes ----------

// Runs the approved items of a stored optimization (AI suggestions or a manual change): re-reads each
// target, skips it if it changed in Meta since, writes, and logs to mk_changes (undoable).
async function executeItems(p: any, creds: Creds, opt: any, items: any[]) {
    const results: any[] = [];
    for (const item of items) {
      const sug: Suggestion | undefined = (opt.suggestions || []).find((x: Suggestion) => x.id === item?.suggestionId);
      if (!sug || !sug.executable || !sug.targetId || !sug.targetType || !sug.before || !sug.after) {
        results.push({ suggestionId: item?.suggestionId, ok: false, error: 'ההמלצה לא ניתנת לביצוע אוטומטי' });
        continue;
      }
      let after = { ...sug.after };
      // a budget the person changed before approving - same ±50% limit from the value at analysis
      if ('daily_budget' in after && item.dailyBudget != null) {
        const cur = num(sug.before.daily_budget);
        const wanted = Math.round(num(item.dailyBudget) * 100);
        if (!wanted || wanted < cur * 0.5 || wanted > cur * 1.5) {
          results.push({ suggestionId: sug.id, ok: false, error: `תקציב מחוץ לטווח המותר (${round(cur * 0.5 / 100)}–${round(cur * 1.5 / 100)})` });
          continue;
        }
        after = { daily_budget: wanted };
      }
      const now = await readTarget(creds.token, sug.targetType, sug.targetId);
      if (!now.ok) { results.push({ suggestionId: sug.id, ok: false, error: metaErr(now.data) }); continue; }
      if (!stillAsBefore(now.data, sug.before)) {
        results.push({ suggestionId: sug.id, ok: false, error: 'השתנה במטא מאז הניתוח - לא בוצע. נתחו שוב.' });
        continue;
      }
      const w = await writeTarget(creds.token, sug.targetType, sug.targetId, now.data, after);
      const ok = w.ok && w.data?.success !== false;
      await p.query(
        `INSERT INTO mk_changes (tenant_id, optimization_id, suggestion_id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14)`,
        [currentTenant(), opt.id, sug.id, opt.campaign_id, sug.targetType, sug.targetId, sug.targetName || null, sug.action, sug.title,
          JSON.stringify(sug.before), JSON.stringify(after), ok ? 'done' : 'failed', ok ? null : metaErr(w.data), who()],
      );
      results.push({ suggestionId: sug.id, ok, error: ok ? undefined : metaErr(w.data) });
    }
  return results;
}

// ---------- routes ----------

const who = () => currentUser()?.email || 'unknown';

export function registerOptimizerRoutes(app: express.Express) {
  app.post('/api/meta-ads/campaigns/:id/analyze', async (req, res) => {
    try {
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const campaignId = String(req.params.id).replace(/\D/g, '');
      const data = await readCampaign(creds, campaignId);
      // the campaign screen only reads the numbers (no AI, no credits) - suggestions live in the analyst
      // (Haim, 2026-12-12: "one place for analysis, on demand")
      const noAi = req.query.noAi === '1' || req.body?.noAi === true;
      let parsed: any = { summary: '', health: 'ok', findings: [], suggestions: [] };
      if (!noAi) {
        const ai = await aiJson(SYSTEM, JSON.stringify(forAi(data)), 'ניתוח קמפיין ממומן', data.campaign.name);
        if (!ai.text) return res.json({ success: false, error: `הניתוח נכשל: ${ai.error}` });
        parsed = parseJson(ai.text);
        if (!parsed) return res.json({ success: false, error: 'ה-AI החזיר תשובה לא קריאה - נסו שוב' });
      }
      const suggestions: Suggestion[] = (Array.isArray(parsed.suggestions) ? parsed.suggestions : []).slice(0, 8).map((x: any, i: number) => validate(x, data, i));
      const analysis = {
        summary: String(parsed.summary || ''), health: ['good', 'ok', 'bad'].includes(parsed.health) ? parsed.health : 'ok',
        findings: (Array.isArray(parsed.findings) ? parsed.findings : []).map(String).slice(0, 8),
        currency: data.currency,
        totals: { last7: sumMetrics(data.adsets.map(s => s.m7)), last30: sumMetrics(data.adsets.map(s => s.m30)) },
        crmPeriods: data.crm ? data.crm.map((p: any) => ({ key: p.key, label: p.label, since: p.since, until: p.until, maturity: p.maturity, spendIls: p.spendIls, fbLeads: p.fbLeads, leads: p.leads ?? 0, booked: p.booked ?? 0, buyers: p.buyers ?? 0, revenue: p.revenue ?? 0, campaignSpendIls: p.campaignSpendIls ?? null, campaignsWithSpend: p.campaignsWithSpend ?? null })) : null,
        ilsRate: data.ilsRate,
        crmWeeks: data.crmWeeks,
        campaign: { id: String(data.campaign.id), name: data.campaign.name, dailyBudget: data.campaign.daily_budget ? round(num(data.campaign.daily_budget) / 100) : null, status: data.campaign.effective_status },
        audience: {
          since: shiftDay(israelToday(), -59), until: israelToday(),
          ageGender: data.ageGender, regions: data.regions, crmCities: data.crmCities,
        },
        adsets: data.adsets.map(s => ({ id: s.id, name: s.name, status: s.effective_status, configuredStatus: s.status, ageMin: ageOf(s.targeting).min, ageMax: ageOf(s.targeting).max, advantageAudience: s.targeting?.targeting_automation?.advantage_audience === 1, learning: s.learning_stage_info?.status || null, dailyBudget: s.daily_budget ? round(num(s.daily_budget) / 100) : null, m7: s.m7, m30: s.m30, crm: data.crm ? Object.fromEntries(data.crm.map((p: any) => [p.key, p.byAdset?.[String(s.id)] || null])) : null })),
        ads: data.ads.map(a => ({ id: a.id, adsetId: a.adset_id, name: a.name, status: a.effective_status, configuredStatus: a.status, thumb: a.creative?.thumbnail_url || a.creative?.image_url || null, m7: a.m7, m30: a.m30, crm: data.crm ? Object.fromEntries(data.crm.map((p: any) => [p.key, p.byAd?.[String(a.id)] || null])) : null })),
        daily: data.daily,
        readErrors: data.readErrors,
        dataOnly: noAi,
      };
      let optimizationId: number | null = null;
      if (db()) {
        const p = await ensureTables();
        const r = await p.query(
          `INSERT INTO mk_optimizations (tenant_id, campaign_id, campaign_name, created_by, analysis, suggestions) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING id`,
          [currentTenant(), campaignId, data.campaign.name || null, who(), JSON.stringify(analysis), JSON.stringify(suggestions)],
        );
        optimizationId = Number(r.rows[0].id);
      }
      res.json({ success: true, optimizationId, campaign: { id: campaignId, name: data.campaign.name, objective: data.campaign.objective }, analysis, suggestions, canExecute: !!db() });
    } catch (e: any) {
      console.error('[optimizer analyze]', e?.message);
      res.json({ success: false, error: e?.message || 'שגיאה בניתוח' });
    }
  });

  // body: { items: [{ suggestionId, dailyBudget? }] }
  app.post('/api/meta-ads/optimizations/:id/execute', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'כדי לבצע שינויים צריך מסד נתונים (DATABASE_URL ב-Vercel) - כל שינוי נשמר עם אפשרות ביטול' });
    try {
      const p = await ensureTables();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const r = await p.query('SELECT * FROM mk_optimizations WHERE id = $1 AND tenant_id = $2', [Number(req.params.id), currentTenant()]);
      const opt = r.rows[0];
      if (!opt) return res.status(404).json({ success: false, error: 'הניתוח לא נמצא' });
      if (Date.now() - new Date(opt.created_at).getTime() > 24 * 3600_000) return res.json({ success: false, error: 'הניתוח ישן מיותר מיום - נתחו שוב לפני ביצוע' });
      const items: any[] = Array.isArray(req.body?.items) ? req.body.items.slice(0, 20) : [];
      const results = await executeItems(p, creds, opt, items);
      res.json({ success: true, results });
    } catch (e: any) {
      console.error('[optimizer execute]', e?.message);
      res.json({ success: false, error: e?.message || 'שגיאה בביצוע' });
    }
  });

  // The latest stored analysis of a campaign (the screen shows it instead of re-running; Haim,
  // 2026-11-19 - "the data hardly changes within an hour").
  app.get('/api/meta-ads/campaigns/:id/latest', async (req, res) => {
    if (!db()) return res.json({ success: true, latest: null });
    try {
      const p = await ensureTables();
      const r = await p.query(
        `SELECT id, created_at, created_by, analysis, suggestions FROM mk_optimizations
          WHERE tenant_id = $1 AND campaign_id = $2 AND NOT (analysis ? 'manual') ORDER BY created_at DESC LIMIT 1`,
        [currentTenant(), String(req.params.id).replace(/\D/g, '')],
      );
      const row = r.rows[0];
      res.json({ success: true, latest: row ? { optimizationId: Number(row.id), createdAt: row.created_at, createdBy: row.created_by, analysis: row.analysis, suggestions: row.suggestions } : null });
    } catch (e: any) {
      res.json({ success: false, error: e?.message });
    }
  });

  // A change the person makes by hand (age range, daily budget, pause / activate an ad set or ad):
  // the same checks as an AI suggestion (validate), then executed and logged the same way (undoable).
  // body: { action, targetId, params }
  app.post('/api/meta-ads/campaigns/:id/manual-change', async (req, res) => res.json(await manualChange(req.params.id, req.body)));

  app.get('/api/meta-ads/campaigns/:id/changes', async (req, res) => {
    if (!db()) return res.json({ success: true, changes: [], noDatabase: true });
    try {
      const p = await ensureTables();
      const r = await p.query(
        `SELECT id, object_type, object_id, object_name, action, title, before, after, status, error, done_by, done_at, undone_at, undone_by, undo_of
           FROM mk_changes WHERE tenant_id = $1 AND campaign_id = $2 ORDER BY done_at DESC LIMIT 100`,
        [currentTenant(), String(req.params.id).replace(/\D/g, '')],
      );
      res.json({ success: true, changes: r.rows });
    } catch (e: any) {
      res.json({ success: false, error: e?.message });
    }
  });

  // 🔍 is the change really there in Meta now? (Haim, 2026-12-12 — "it doesn't look like it was done; were all
  // the suggestions really done?") - reads the object from Meta and compares with what we wrote
  app.post('/api/meta-ads/changes/verify', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'אין מסד נתונים' });
    try {
      const p = await ensureTables();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean).slice(0, 30);
      const rows = (await p.query(`SELECT * FROM mk_changes WHERE tenant_id = $1 AND id = ANY($2::bigint[])`, [currentTenant(), ids])).rows;
      const out: any[] = [];
      for (const ch of rows) {
        if (ch.status !== 'done' || ch.undone_at || !ch.after || ['create_ad', 'create_campaign', 'delete'].includes(ch.action) || String(ch.action).startsWith('undo:')) { out.push({ id: Number(ch.id), state: 'skip' }); continue; }
        const now = await readTarget(creds.token, ch.object_type, ch.object_id);
        if (!now.ok) { out.push({ id: Number(ch.id), state: 'error', text: metaErr(now.data) }); continue; }
        const t = now.data?.targeting || {};
        const a = ageOf(t);
        const nowText = [
          'age_min' in ch.after || 'age_max' in ch.after ? `גיל ${a.min}–${a.max}${t.targeting_automation?.advantage_audience === 1 ? ' (הצעת קהל, Advantage+ דלוק)' : ''}` : '',
          'daily_budget' in ch.after ? `תקציב ${Math.round(num(now.data?.daily_budget) / 100)} ליום` : '',
          'status' in ch.after ? `סטטוס ${now.data?.status}` : '',
          'creative_id' in ch.after ? `קריאייטיב ${now.data?.creative?.id || '?'}` : '',
          'targeting' in ch.after ? `מגדר ${t.genders ? (t.genders[0] === 1 ? 'גברים' : 'נשים') : 'כולם'}` : '',
        ].filter(Boolean).join(' · ');
        out.push({ id: Number(ch.id), state: stillAsBefore(now.data, ch.after) ? 'ok' : 'differs', text: nowText });
      }
      res.json({ success: true, results: out });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  // 🔁 write a change again (it failed, or Meta shows something else now) and read it back to confirm.
  // Not for a creative swap (the creative it would put back may be the unwanted one) or create / delete.
  app.post('/api/meta-ads/changes/:id/reapply', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'אין מסד נתונים' });
    try {
      const p = await ensureTables();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const ch = (await p.query(`SELECT * FROM mk_changes WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!ch) return res.json({ success: false, error: 'השינוי לא נמצא' });
      if (!ch.after || ['replace_creative', 'create_ad', 'create_campaign', 'delete'].includes(ch.action) || String(ch.action).startsWith('undo:') || ch.undone_at)
        return res.json({ success: false, error: 'את השינוי הזה לא מבצעים שוב מכאן' });
      const now = await readTarget(creds.token, ch.object_type, ch.object_id);
      if (!now.ok) return res.json({ success: false, error: metaErr(now.data) });
      if (stillAsBefore(now.data, ch.after)) return res.json({ success: true, already: true });
      const w = await writeTarget(creds.token, ch.object_type, ch.object_id, now.data, ch.after);
      let ok = w.ok && w.data?.success !== false;
      let error = ok ? null : metaErr(w.data);
      if (ok) { // read back: Meta may answer success and keep another value
        const back = await readTarget(creds.token, ch.object_type, ch.object_id);
        if (back.ok && !stillAsBefore(back.data, ch.after)) { ok = false; error = 'מטא ענתה "הצלחה" אבל הערך במטא לא השתנה'; }
      }
      await p.query(
        `INSERT INTO mk_changes (tenant_id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12)`,
        [currentTenant(), ch.campaign_id, ch.object_type, ch.object_id, ch.object_name, ch.action, `ניסיון חוזר: ${ch.title || ch.action}`, JSON.stringify(ch.before), JSON.stringify(ch.after), ok ? 'done' : 'failed', error, who()],
      );
      if (ok && ch.status !== 'done') await p.query(`UPDATE mk_changes SET status = 'retried' WHERE id = $1`, [ch.id]);
      res.json({ success: ok, error: error || undefined });
    } catch (e: any) { res.json({ success: false, error: e?.message }); }
  });

  app.post('/api/meta-ads/changes/:id/undo', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'אין מסד נתונים' });
    try {
      const p = await ensureTables();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const r = await p.query(`SELECT * FROM mk_changes WHERE id = $1 AND tenant_id = $2`, [Number(req.params.id), currentTenant()]);
      const ch = r.rows[0];
      if (!ch) return res.status(404).json({ success: false, error: 'השינוי לא נמצא' });
      if (ch.status !== 'done' || ch.undone_at || ch.undo_of) return res.json({ success: false, error: 'אי אפשר לבטל את השינוי הזה' });
      if (ch.action === 'delete') return res.json({ success: false, error: 'מחיקה במטא היא סופית - אי אפשר לבטל אותה' });
      // several swaps of the same ad's creative one after another (pictures added one by one): undoing one
      // takes the ad back to how it was before it, undoing the later ones with it (Haim, 2026-12-12)
      if (ch.action === 'replace_creative') {
        const chain = (await p.query(
          `SELECT * FROM mk_changes WHERE tenant_id = $1 AND object_id = $2 AND action = 'replace_creative' AND status = 'done' AND undone_at IS NULL AND undo_of IS NULL AND done_at >= $3 ORDER BY done_at, id`,
          [currentTenant(), ch.object_id, ch.done_at])).rows;
        const last = chain[chain.length - 1] || ch;
        const nowAd = await readTarget(creds.token, ch.object_type, ch.object_id);
        if (!nowAd.ok) return res.json({ success: false, error: metaErr(nowAd.data) });
        if (!stillAsBefore(nowAd.data, last.after)) return res.json({ success: false, error: 'המודעה שונתה שוב במטא מאז (לא דרך המערכת) - לא בוטל' });
        const w = await writeTarget(creds.token, ch.object_type, ch.object_id, nowAd.data, ch.before);
        const ok = w.ok && w.data?.success !== false;
        await p.query(
          `INSERT INTO mk_changes (tenant_id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by, undo_of)
           VALUES ($1, $2, $3, $4, $5, 'undo:replace_creative', $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12)`,
          [currentTenant(), ch.campaign_id, ch.object_type, ch.object_id, ch.object_name, chain.length > 1 ? `ביטול ${chain.length} החלפות - המודעה חזרה למה שהיה` : `ביטול: ${ch.title || ch.action}`,
            JSON.stringify(last.after), JSON.stringify(ch.before), ok ? 'done' : 'failed', ok ? null : metaErr(w.data), who(), ch.id],
        );
        if (ok) await p.query(`UPDATE mk_changes SET undone_at = now(), undone_by = $2 WHERE id = ANY($1::bigint[])`, [chain.map(x => x.id).concat([ch.id]), who()]);
        return res.json({ success: ok, undone: chain.length, error: ok ? undefined : metaErr(w.data) });
      }
      const now = await readTarget(creds.token, ch.object_type, ch.object_id);
      if (!now.ok) return res.json({ success: false, error: metaErr(now.data) });
      // a new ad is undone by archiving it whatever its status became (someone may have turned it on)
      if (ch.action !== 'create_ad' && ch.action !== 'create_campaign' && !stillAsBefore(now.data, ch.after)) return res.json({ success: false, error: 'הערך השתנה שוב במטא מאז - לא בוטל' });
      const w = await writeTarget(creds.token, ch.object_type, ch.object_id, now.data, ch.before);
      const ok = w.ok && w.data?.success !== false;
      await p.query(
        `INSERT INTO mk_changes (tenant_id, optimization_id, suggestion_id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by, undo_of)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, $15)`,
        [currentTenant(), ch.optimization_id, ch.suggestion_id, ch.campaign_id, ch.object_type, ch.object_id, ch.object_name, `undo:${ch.action}`,
          `ביטול: ${ch.title || ch.action}`, JSON.stringify(ch.after), JSON.stringify(ch.before), ok ? 'done' : 'failed', ok ? null : metaErr(w.data), who(), ch.id],
      );
      if (ok) await p.query(`UPDATE mk_changes SET undone_at = now(), undone_by = $2 WHERE id = $1`, [ch.id, who()]);
      res.json({ success: ok, error: ok ? undefined : metaErr(w.data) });
    } catch (e: any) {
      res.json({ success: false, error: e?.message });
    }
  });
}

function sumMetrics(list: any[]) {
  const t = list.filter(Boolean).reduce((a, m) => ({ spend: a.spend + m.spend, leads: a.leads + m.leads, clicks: a.clicks + m.clicks, impressions: a.impressions + m.impressions }), { spend: 0, leads: 0, clicks: 0, impressions: 0 });
  return { ...t, spend: round(t.spend), cpl: t.leads ? round(t.spend / t.leads) : null, ctr: t.impressions ? round((t.clicks / t.impressions) * 100) : null };
}

export async function manualChange(campaignIdIn: string, b0: any): Promise<any> {
    if (!db()) return ({ success: false, error: 'כדי לבצע שינויים צריך מסד נתונים (DATABASE_URL ב-Vercel)' });
    try {
      const p = await ensureTables();
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return ({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const campaignId = String(campaignIdIn).replace(/\D/g, '');
      const { token, accountId } = creds;
      const [account, campaign, adsets, ads, ruleSets] = await Promise.all([
        gget(accountId, token, { fields: 'currency,min_daily_budget' }),
        gget(campaignId, token, { fields: 'id,name,status,daily_budget,lifetime_budget,account_id' }),
        allPages(`${campaignId}/adsets`, token, { fields: ADSET_FIELDS }),
        allPages(`${campaignId}/ads`, token, { fields: 'id,name,adset_id,status' }),
        allPages(`${accountId}/value_rule_set`, token, { fields: 'id,name,status' }),
      ]);
      if (!campaign.ok) return ({ success: false, error: metaErr(campaign.data) });
      if (String(campaign.data?.account_id || '') && `act_${campaign.data.account_id}` !== accountId) return ({ success: false, error: 'הקמפיין לא שייך לחשבון המודעות של העסק' });
      const currency = account.data?.currency || '';
      const d: any = { currency, ilsRate: await ilsPerUnit(currency), minDailyBudget: num(account.data?.min_daily_budget), campaign: campaign.data, adsets: adsets.rows, ads: ads.rows, valueRuleSets: ruleSets.rows };
      const b = b0 || {};
      const sug = validate({ action: b.action, targetId: b.targetId, params: b.params || {}, title: String(b.title || 'שינוי ידני'), why: 'שינוי ידני', risk: 'low' }, d, 0);
      if (!sug.executable) return ({ success: false, error: sug.note || 'השינוי הזה לא אפשרי' });
      // a budget the person typed is executed as typed or not at all (an AI suggestion is trimmed instead)
      if (sug.note && sug.before && 'daily_budget' in sug.before) {
        const cur = num(sug.before.daily_budget) / 100;
        return ({ success: false, error: `אפשר לשנות תקציב בעד 50% בבת אחת: בין ${round(cur * 0.5)} ל-${round(cur * 1.5)} ${({ USD: 'דולר', EUR: 'יורו', ILS: 'ש"ח' } as Record<string, string>)[currency] || currency} ליום${d.ilsRate && currency !== 'ILS' ? ` (₪${Math.round(cur * 0.5 * d.ilsRate)}–₪${Math.round(cur * 1.5 * d.ilsRate)})` : ''}` });
      }
      sug.id = 'm1';
      const ins = await p.query(
        `INSERT INTO mk_optimizations (tenant_id, campaign_id, campaign_name, created_by, analysis, suggestions) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING id, created_at, campaign_id`,
        [currentTenant(), campaignId, campaign.data?.name || null, who(), JSON.stringify({ manual: true }), JSON.stringify([sug])],
      );
      const results = await executeItems(p, creds, { ...ins.rows[0], suggestions: [sug] }, [{ suggestionId: 'm1' }]);
      return ({ success: !!results[0]?.ok, error: results[0]?.error, note: sug.note, change: { before: sug.before, after: sug.after, targetName: sug.targetName } });
    } catch (e: any) {
      console.error('[optimizer manual]', e?.message);
      return ({ success: false, error: e?.message || 'שגיאה בשינוי' });
    }
}
