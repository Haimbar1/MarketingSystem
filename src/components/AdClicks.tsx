// "👆 מה עשתה המודעה" - folded under each ad (Haim, 2026-12-25: "only whoever wants it, clicks and sees").
// Read from Meta only when opened. Data: GET /api/meta-ads/ads/:id/clicks (server/adClicks.ts).
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Row = {
  platform: string; impressions: number; clicks: number; linkClicks: number; outbound: number; landing: number;
  leads: number; conversations: number; reactions: number; comments: number; shares: number; saves: number; follows: number;
};
type Data = { platforms: Row[]; links: string[] };
type Period = '7' | '30' | 'all';

const NAMES: Record<string, string> = { facebook: 'פייסבוק', instagram: 'אינסטגרם', messenger: "מסנג'ר", audience_network: 'Audience Network', threads: 'Threads', whatsapp: 'וואטסאפ' };
const PERIODS: [Period, string][] = [['7', '7 ימים'], ['30', '30 ימים'], ['all', 'מההתחלה']];
const showLink = (l: string) => {
  try { const u = new URL(l); return decodeURI(u.host + u.pathname).replace(/\/$/, ''); } catch { return l; }
};

export default function AdClicks({ adId }: { adId: string }) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Period>('30');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setData(null); setError('');
    fetch(`/api/meta-ads/ads/${adId}/clicks?period=${period}`).then(r => r.json())
      .then(d => { if (alive) { if (d?.success) setData(d); else setError(d?.error || 'לא הצלחנו לקרוא את הקליקים'); } })
      .catch(() => { if (alive) setError('החיבור נקטע, נסו שוב'); });
    return () => { alive = false; };
  }, [open, period, adId]);

  const line = (label: string, n: number, cls = 'text-gray-600') => (n > 0 ? (
    <div key={label} className={`flex justify-between gap-3 ${cls}`}><span>{label}</span><span className="shrink-0">{n.toLocaleString('he-IL')}</span></div>
  ) : null);

  return (
    <div className="mt-1 text-[11px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} className="text-sky-700 font-bold py-0.5">{open ? '▾' : '◂'} 👆 מה עשתה המודעה</button>
      {open && (
        <div className="mt-1 space-y-1.5 max-w-md">
          <div className="flex gap-1">
            {PERIODS.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setPeriod(id)} className={`px-2 py-0.5 rounded-md font-bold ${period === id ? 'bg-[#075E54] text-white' : 'bg-gray-100 text-gray-700'}`}>{label}</button>
            ))}
          </div>
          {error && <p className="text-red-700">{error}</p>}
          {!data && !error && <p className="text-gray-500 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> קורא מפייסבוק…</p>}
          {data && data.platforms.every(p => !p.impressions && !p.clicks) && <p className="text-gray-500">המודעה לא הוצגה בתקופה הזו.</p>}
          {data?.platforms.filter(p => p.impressions || p.clicks).sort((a, b) => b.clicks - a.clicks).map(p => {
            const social = p.reactions + p.comments + p.shares + p.saves + p.follows;
            return (
              <div key={p.platform} className="rounded-lg border border-gray-200 bg-gray-50 p-2 space-y-0.5">
                <div className="flex justify-between gap-3 font-bold text-gray-800"><span>{NAMES[p.platform] || p.platform}: כל הקליקים</span><span>{p.clicks.toLocaleString('he-IL')}</span></div>
                {line('לחצו על קישור שיוצא מהמודעה', p.outbound)}
                {line('מתוכם הדף נטען', p.landing, 'text-gray-600 pr-3')}
                {line('לחצו על קישור שנשאר בפייסבוק / אינסטגרם (כמו טופס)', p.linkClicks - p.outbound)}
                {line('לייק או תגובת רגש', p.reactions)}
                {line('תגובה בכתב', p.comments)}
                {line('שיתוף', p.shares)}
                {line('שמירת הפוסט', p.saves)}
                {line('מעקב אחרי העמוד', p.follows)}
                {line('הגדלת תמונה, "ראה עוד", שם העמוד (פייסבוק לא מפרטת)', p.clicks - p.linkClicks - social)}
                {(p.leads > 0 || p.conversations > 0) && <div className="border-t border-gray-200 pt-0.5">{line('לידים לפי פייסבוק', p.leads, 'text-green-800 font-bold')}{line('התחילו שיחה', p.conversations, 'text-green-800 font-bold')}</div>}
              </div>
            );
          })}
          {data && data.links.length > 0 && (
            <div className="text-gray-600">מובילה אל: {[...new Set<string>(data.links.map(showLink))].map(l => <span key={l} dir="ltr" className="inline-block break-all text-sky-800 ml-2">{l}</span>)}</div>
          )}
          {data && <p className="text-gray-400">המספרים מפייסבוק ומקורבים: היא מעדכנת באיחור.</p>}
        </div>
      )}
    </div>
  );
}
