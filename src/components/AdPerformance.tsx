// The Ads Manager columns on each campaign / ad set / ad of "📣 ממומן", for one period chosen on top
// (Haim, 2026-12-25). Data: GET /api/meta-ads/performance (server/adPerformance.ts).
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

export type PerfRow = {
  impressions: number; spend: number; clicks: number; ctr: number | null; cpm: number | null; costPerUniqueClick: number | null;
  leads: number; websiteLeads: number; formLeads: number; conversations: number; purchases: number; linkClicks: number; landing: number;
  result: { value: number; indicator: string } | null;
};
type Rows = Record<string, PerfRow>;
export type Perf = { campaigns: Rows; adsets: Rows; ads: Rows; readAt: string; note?: string };

const PERIODS: [string, string][] = [['today', 'היום'], ['yesterday', 'אתמול'], ['7', '7 ימים'], ['14', '14 יום'], ['30', '30 יום'], ['month', 'החודש'], ['lastmonth', 'חודש שעבר'], ['all', 'מההתחלה'], ['custom', '📅 תאריכים']];
const SAVED = 'mk_perf_period';
const CUR_SIGN: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', ILS: '₪' };
const dayAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA');
const start = () => { try { const s = localStorage.getItem(SAVED) || ''; return s !== 'custom' && PERIODS.some(p => p[0] === s) ? s : '30'; } catch { return '30'; } };

export function usePerformance() {
  const [period, setPeriodState] = useState(start);
  const [range, setRange] = useState({ since: dayAgo(7), until: dayAgo(1) });
  const [perf, setPerf] = useState<Perf | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const turn = useRef(0);
  const read = async (fresh = false) => {
    const mine = ++turn.current;
    setError('');
    if (!fresh) setPerf(null); // never another period's numbers under this one's name
    if (period === 'custom' && (!range.since || !range.until || range.since > range.until)) { setLoading(false); setPerf(null); setError('תאריך ההתחלה צריך להיות לפני תאריך הסיום'); return; }
    setLoading(true);
    const q = period === 'custom' ? `since=${range.since}&until=${range.until}` : `period=${period}`;
    const d = await fetch(`/api/meta-ads/performance?${q}${fresh ? '&fresh=1' : ''}`).then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע, נסו שוב' }));
    if (mine !== turn.current) return; // another period was chosen meanwhile
    if (d?.success) setPerf(d); else setError(d?.error || 'לא הצלחנו לקרוא את הביצועים');
    setLoading(false);
  };
  useEffect(() => { read(); }, [period, range.since, range.until]);
  const setPeriod = (p: string) => { setPeriodState(p); try { localStorage.setItem(SAVED, p); } catch { /* ignore */ } };
  return { period, setPeriod, range, setRange, perf, error, loading, read };
}

export function PeriodBar({ p }: { p: ReturnType<typeof usePerformance> }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-xs font-bold text-gray-700 whitespace-nowrap ml-1">📊 ביצועים:</span>
        {PERIODS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={p.period === id} onClick={() => p.setPeriod(id)}
            className={`text-xs font-bold rounded-md px-2 py-1 whitespace-nowrap ${p.period === id ? 'bg-[#075E54] text-white' : 'bg-white border border-gray-300 text-gray-700'}`}>{label}</button>
        ))}
      </div>
      {p.period === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
          <label>מ-<input type="date" value={p.range.since} max={p.range.until || undefined} onChange={e => p.setRange(r => ({ ...r, since: e.target.value }))} className="border border-gray-300 rounded px-1.5 py-1 mr-1 bg-white" /></label>
          <label>עד<input type="date" value={p.range.until} max={dayAgo(0)} onChange={e => p.setRange(r => ({ ...r, until: e.target.value }))} className="border border-gray-300 rounded px-1.5 py-1 mr-1 bg-white" /></label>
        </div>
      )}
      <div className="text-[11px] text-gray-500 flex flex-wrap items-center gap-1">
        {p.loading && <><Loader2 className="w-3 h-3 animate-spin" /> קורא ממטא…</>}
        {p.error && <span className="text-red-700">{p.error} <button type="button" onClick={() => p.read(true)} className="underline font-bold">נסה שוב</button></span>}
        {!p.loading && !p.error && p.perf && <>
          <span>נכון ל-{new Date(p.perf.readAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}{['7', '14', '30'].includes(p.period) ? ' · ימים מלאים, בלי היום' : ''}</span>
          <button type="button" onClick={() => p.read(true)} className="text-sky-700 underline">רענן</button>
          {p.perf.note && <span className="text-amber-800">{p.perf.note}</span>}
        </>}
      </div>
    </div>
  );
}

// what "a result" is: Meta's own number, else by what the ad set is optimised for
const GOALS: Record<string, [keyof PerfRow, string]> = {
  LEAD_GENERATION: ['leads', 'לידים'], QUALITY_LEAD: ['leads', 'לידים'], CONVERSATIONS: ['conversations', 'שיחות'],
  LINK_CLICKS: ['linkClicks', 'קליקים על הקישור'], LANDING_PAGE_VIEWS: ['landing', 'צפיות בדף'],
};
const labelOf = (ind: string) => (/lead/i.test(ind) ? 'לידים' : /messaging|conversation_started/i.test(ind) ? 'שיחות' : /purchase/i.test(ind) ? 'רכישות' : /landing_page/i.test(ind) ? 'צפיות בדף' : /link_click/i.test(ind) ? 'קליקים על הקישור' : /schedule/i.test(ind) ? 'תורים' : '');
export function resultFor(r: PerfRow, goals: string[], events: string[] = []): { value: number; label: string } | null {
  if (r.result) return { value: r.result.value, label: labelOf(r.result.indicator) };
  const g = [...new Set(goals.filter(Boolean))], e = [...new Set(events.filter(Boolean))];
  if (g.length !== 1) return null; // ad sets with different goals have no one result
  if (g[0] === 'OFFSITE_CONVERSIONS' && e.length === 1) return e[0] === 'LEAD' ? { value: r.leads, label: 'לידים' } : e[0] === 'PURCHASE' ? { value: r.purchases, label: 'רכישות' } : null;
  const hit = GOALS[g[0]];
  return hit ? { value: Number(r[hit[0]]) || 0, label: hit[1] } : null;
}

export function PerfTiles({ p, row, rate, currency, sets = [], small }: { p: ReturnType<typeof usePerformance>; row?: PerfRow; rate: number | null; currency: string; sets?: any[]; small?: boolean }) {
  if (!p.perf) return null; // the bar on top says it's loading / what failed
  if (!row || !row.impressions) return <p className="text-[11px] text-gray-500 bg-gray-100 rounded px-2 py-1">לא הוצג בתקופה שנבחרה{row?.spend ? '' : ' - אין הוצאה'}.</p>;
  const fmt = (v: number, sign: string) => `${sign}${v.toLocaleString('he-IL', { minimumFractionDigits: v < 100 && v % 1 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 })}`;
  const own = CUR_SIGN[currency] || `${currency} `;
  const inIls = currency !== 'ILS' && !!rate;
  const n = (v: number) => v.toLocaleString('he-IL');
  const cost = (v: number | null): [string, string] => (v == null ? ['—', ''] : inIls ? [fmt(v * rate!, '₪'), fmt(v, own)] : [fmt(v, own), '']);
  const per = (count: number) => cost(count > 0 ? row.spend / count : null);
  const res = resultFor(row, sets.map(s => s?.optimization_goal), sets.map(s => s?.promoted_object?.custom_event_type));
  const split = row.websiteLeads > 0 ? `אתר ${n(row.websiteLeads)} · טופס ${n(row.formLeads)}` : '';
  const tiles: [string, string, string, string?][] = [
    ['עלות (הוצאה)', ...cost(row.spend), 'Amount spent'],
    ['לידים', n(row.leads), split, 'Leads'],
    ['עלות לליד', ...per(row.leads), 'Cost per lead'],
    // the same number as the cost per lead when the result is a lead: shown anyway, as in Ads Manager
    [`עלות לתוצאה${res?.label ? ` (${res.label})` : ''}`, ...per(res?.value || 0), 'Cost per result'],
    ['חשיפות', n(row.impressions), '', 'Impressions'],
    ['קליקים (הכל)', n(row.clicks), '', 'Clicks (all)'],
    ['CTR (הכל)', row.ctr == null ? '—' : `${row.ctr.toFixed(2)}%`, '', 'CTR (all)'],
    ['עלות לקליק ייחודי', ...cost(row.costPerUniqueClick), 'Cost per unique click (all)'],
    ['CPM (ל-1,000 חשיפות)', ...cost(row.cpm), 'CPM'],
  ];
  return (
    <div className="grid gap-1 grid-cols-3 lg:grid-cols-9">
      {tiles.map(([label, value, sub, en]) => (
        <div key={en} title={en} className="bg-indigo-50 rounded-md px-1.5 py-1 min-w-0">
          <div className="text-[10px] text-indigo-900/70 leading-tight">{label}</div>
          <div className={`font-bold text-indigo-950 leading-tight ${small ? 'text-xs' : 'text-sm'}`}>{value}</div>
          {sub && <div className="text-[10px] text-gray-500 leading-tight"><bdi>{sub}</bdi></div>}
        </div>
      ))}
    </div>
  );
}
