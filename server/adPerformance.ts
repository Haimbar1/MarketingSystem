// The Ads Manager columns inside "📣 ממומן" (Haim, 2026-12-25 — "so I won't have to go into Meta"): impressions,
// spend, results + cost per result, clicks, cost per unique click, leads (site / form), CTR, CPM - for the chosen
// period, per campaign, ad set and ad. Read only. Every level is asked from Meta on its own: people counted once
// (unique clicks) can't be added up from the ads. The periods are Meta's own presets, in the ad account's time zone,
// so the numbers match Ads Manager's.
import express from 'express';
import { adsCredsForCurrentBusiness, readEdge, type SnapshotPart } from './metaAdsSnapshot.js';
import { kvGet, kvSet, markThrottled, stillThrottled, THROTTLE_HE } from './mediaPerf.js';

const PRESETS: Record<string, string> = {
  today: 'today', yesterday: 'yesterday', '7': 'last_7d', '14': 'last_14d', '30': 'last_30d', month: 'this_month', lastmonth: 'last_month', all: 'maximum',
};
const FIELDS = ['impressions', 'spend', 'clicks', 'ctr', 'cpm', 'cost_per_unique_click', 'actions'];
const FRESH_MS = 10 * 60000;

const act = (r: any, ...types: string[]) => {
  for (const t of types) { const a = (r?.actions || []).find((x: any) => x.action_type === t); if (a) return Number(a.value) || 0; }
  return 0;
};
const num = (v: any) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// Meta's own "results" ([{ indicator, values: [{ value }] }]); null when it doesn't give one number
export function resultOf(r: any): { value: number; indicator: string } | null {
  const list = Array.isArray(r?.results) ? r.results.filter((x: any) => x?.values?.length) : [];
  if (list.length !== 1) return null;
  const value = num(list[0].values[0]?.value);
  return value == null ? null : { value, indicator: String(list[0].indicator || '') };
}

export function perfRow(r: any) {
  const website = act(r, 'offsite_conversion.fb_pixel_lead'), form = act(r, 'onsite_conversion.lead_grouped', 'leadgen_grouped');
  return {
    impressions: num(r.impressions) || 0, spend: num(r.spend) || 0, clicks: num(r.clicks) || 0,
    ctr: num(r.ctr), cpm: num(r.cpm), costPerUniqueClick: num(r.cost_per_unique_click),
    leads: act(r, 'lead') || website + form, websiteLeads: website, formLeads: form,
    // for the cost per result when Meta doesn't return `results`: the screen picks by the ad set's goal
    conversations: act(r, 'onsite_conversion.messaging_conversation_started_7d'),
    purchases: act(r, 'purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase'),
    linkClicks: act(r, 'link_click'), landing: act(r, 'landing_page_view', 'omni_landing_page_view'),
    result: resultOf(r),
  };
}

const throttled = (p: SnapshotPart) => !p.ok && /#(4|17|32|613|80000|80004)\b|too many|request limit|rate limit/i.test(String(p.error || ''));

async function readLevel(accountId: string, token: string, level: 'campaign' | 'adset' | 'ad', range: Record<string, string>) {
  const id = `${level}_id`;
  const extra = { level, limit: '500', ...range };
  let r = await readEdge(`${accountId}/insights`, token, [id, ...FIELDS, 'results'], extra);
  // `results` is a newer field: without it the rest still comes
  if (!r.ok && /#100\b/.test(String(r.error || ''))) r = await readEdge(`${accountId}/insights`, token, [id, ...FIELDS], extra);
  if (throttled(r)) { markThrottled(); throw new Error(THROTTLE_HE); }
  if (!r.ok) throw new Error(r.error || 'מטא לא החזירה תוצאות');
  return Object.fromEntries(r.data.map(x => [String(x[id]), perfRow(x)]));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ilDay = (at: number) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

export function registerAdPerformanceRoutes(app: express.Express) {
  // GET /api/meta-ads/performance?period=today|yesterday|7|14|30|month|lastmonth|all  or  ?since=&until=  (&fresh=1)
  app.get('/api/meta-ads/performance', async (req, res) => {
    try {
      const since = String(req.query.since || ''), until = String(req.query.until || '');
      const custom = !!(since || until);
      if (custom && (!DAY.test(since) || !DAY.test(until) || since > until)) return res.status(400).json({ success: false, error: 'התאריכים לא תקינים' });
      const period = PRESETS[String(req.query.period || '')] || PRESETS['30'];
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const key = `ads:perf:${creds.accountId}|${custom ? `${since}|${until}` : period}`;
      const saved = await kvGet(key);
      // "today" kept from another day is another period
      const usable = saved && (custom || ilDay(saved.at) === ilDay(Date.now())) ? saved : null;
      const send = (data: any, at: number, note?: string) => res.json({ success: true, ...data, readAt: new Date(at).toISOString(), note });
      if (usable && req.query.fresh !== '1' && Date.now() - usable.at < FRESH_MS) return send(usable.data, usable.at);
      try {
        if (stillThrottled()) throw new Error(THROTTLE_HE);
        const range: Record<string, string> = custom ? { time_range: JSON.stringify({ since, until }) } : { date_preset: period };
        const [campaigns, adsets, ads] = await Promise.all((['campaign', 'adset', 'ad'] as const).map(l => readLevel(creds.accountId, creds.token, l, range)));
        const data = { campaigns, adsets, ads };
        await kvSet(key, data);
        return send(data, Date.now());
      } catch (e: any) {
        if (usable && e?.message === THROTTLE_HE) return send(usable.data, usable.at, THROTTLE_HE);
        return res.json({ success: false, error: e?.message || 'מטא לא החזירה תוצאות' });
      }
    } catch (err: any) {
      console.error('[ad performance]', err?.message);
      return res.status(500).json({ success: false, error: err?.message || 'שגיאה בקריאת הביצועים' });
    }
  });
}
