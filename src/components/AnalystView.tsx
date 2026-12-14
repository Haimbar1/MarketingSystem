// 🧠 האנליסט (Haim, 2026-12-11): the whole ad account, every morning - the numbers per campaign
// (cost per lead / per booked exam / per buyer, ROAS of the matured period), alerts, the analyst's
// notes and recommendations addressed to the agents of the next stage. Data: server/analyst.ts.
// A recommendation with a direct change (budget, age, gender, places, pause…) is carried out by "✅ בצע עכשיו"
// after a confirm; the rest go to their agent. The manual tab (ManualChangePanel) asks the analyst's opinion first.
import React, { useEffect, useState } from 'react';
import ActivityPanel from './ActivityPanel';
import CampaignOptimizer from './CampaignOptimizer';
import { Loader2, RefreshCw, ChevronDown, ChevronLeft } from 'lucide-react';
import WeeklyTrend from './WeeklyTrend';
import TrendWithWeekPick from './WeekPick';
import CopywriterPanel from './CopywriterPanel';
import CreativePanel from './CreativePanel';
import PlannerPanel from './PlannerPanel';
import ManualChangePanel, { RISK_HE } from './ManualChangePanel';
import AnalystChat from './AnalystChat';
import HealthCheckPanel, { useHealthCount } from './HealthCheckPanel';
import MediaPerformance, { useMediaPerf, VideoWatch, fbVideoLink } from './MediaPerformance';

const AGENTS: Record<string, { label: string; cls: string }> = {
  copywriter: { label: '✍️ קופירייטר', cls: 'bg-purple-50 border-purple-200' },
  creative: { label: '🎨 קריאייטיב', cls: 'bg-pink-50 border-pink-200' },
  campaign_planner: { label: '🧭 תכנון קמפיין', cls: 'bg-sky-50 border-sky-200' },
  optimizer: { label: '🔧 תחזוקה ותקציב', cls: 'bg-amber-50 border-amber-200' },
};
const HEALTH: Record<string, [string, string]> = {
  good: ['תקין', 'bg-green-100 text-green-800'], ok: ['בסדר, יש מה לשפר', 'bg-amber-100 text-amber-800'], bad: ['דורש טיפול', 'bg-red-100 text-red-700'],
};
const LEVEL: Record<string, string> = { high: 'bg-red-50 text-red-800 border-red-200', medium: 'bg-amber-50 text-amber-900 border-amber-200', info: 'bg-gray-50 text-gray-700 border-gray-200' };
const ils = (v: any) => (v == null ? '—' : `₪${Math.round(Number(v)).toLocaleString('he-IL')}`);
const when = (s?: string) => (s ? new Date(s).toLocaleString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

function Health({ h }: { h?: string }) {
  const [label, cls] = HEALTH[h || 'ok'] || HEALTH.ok;
  return <span className={`text-[11px] font-bold px-2 py-0.5 rounded ${cls}`}>{label}</span>;
}

function KpiTable({ c, cur }: { c: any; cur: string }) {
  const rows = c.kpis?.crm || [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-gray-500">
          <tr className="text-right">
            <th className="p-1">תקופה</th><th className="p-1">הוצאה</th><th className="p-1">לידים</th><th className="p-1">עלות לליד</th>
            <th className="p-1">קבעו תור</th><th className="p-1">עלות לתור</th><th className="p-1">רכשו</th><th className="p-1">עלות לרוכש</th><th className="p-1">ROAS</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p: any) => (
            <tr key={p.key} className="border-t border-gray-100">
              <td className="p-1 whitespace-nowrap">{p.label}</td>
              <td className="p-1">{ils(p.spendIls)}</td>
              <td className="p-1">{p.leads}</td>
              <td className="p-1">{ils(p.cplIls)}</td>
              <td className="p-1">{p.booked}{p.bookRate != null ? <span className="text-gray-400"> ({p.bookRate}%)</span> : null}</td>
              <td className="p-1 font-bold">{ils(p.costPerBookedIls)}</td>
              <td className="p-1">{p.maturity === 'early' ? <span className="text-gray-400">מוקדם</span> : p.buyers}</td>
              <td className="p-1">{p.maturity === 'early' ? '—' : ils(p.costPerBuyerIls)}</td>
              <td className="p-1">{p.roas == null ? <span className="text-gray-400">{p.maturity === 'early' ? 'מוקדם' : '—'}</span> : <>{p.roas}x{p.maturity === 'partial' && <span className="text-gray-400"> (מבשיל)</span>}</>}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr><td colSpan={9} className="p-1 text-gray-500">
              אין נתוני CRM. מטא, 30 יום: הוצאה {c.kpis?.last30?.spend} {cur}, {c.kpis?.last30?.leads} לידים, עלות לליד {ils(c.kpis?.last30?.cplIls)}
            </td></tr>
          )}
        </tbody>
      </table>
      <p className="text-[10px] text-gray-400 mt-1">לידים, תורים ורכישות מה-CRM, לפי שם הקמפיין, מול ההוצאה של הקמפיין הזה בלבד.</p>
    </div>
  );
}

const KIND_HE: Record<string, string> = { flexible: 'מודעה גמישה', carousel: 'קרוסלה', video: 'סרטון', image: 'תמונה' };

function mediaSummary(media: any[] | undefined) {
  const imgs = (media || []).filter(m => m.type !== 'video').length, vids = (media || []).filter(m => m.type === 'video').length;
  if (!imgs && !vids) return 'אין מדיה';
  return [imgs ? `🖼️ ${imgs === 1 ? 'תמונה אחת' : `${imgs} תמונות`}` : '', vids ? `🎬 ${vids === 1 ? 'סרטון אחד' : `${vids} סרטונים`}` : ''].filter(Boolean).join(' · ');
}

// every picture / video the ad has, as small tiles: type, size (aspect), length
function AdMediaGrid({ media, adId, perf }: { media: any[] | undefined; adId?: string; perf?: Map<string, any> }) {
  const [watch, setWatch] = useState<any>(null);
  if (!media?.length) return <p className="text-gray-500"><b>מדיה:</b> לא נמצאה מדיה במודעה (אולי מודעה שנבנתה מפוסט קיים)</p>;
  return (
    <div>
      {watch && <VideoWatch video={watch} adIds={adId ? [adId] : []} onClose={() => setWatch(null)} />}
      <b>המדיה במודעה ({mediaSummary(media)}):</b>
      <div className="mt-1 grid grid-cols-3 sm:grid-cols-4 gap-2">
        {media.map((m: any, i: number) => {
          const tile = (
            <div className="relative aspect-square rounded overflow-hidden bg-gray-100 border border-gray-200">
              {m.thumb ? <img src={m.thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-2xl">{m.type === 'video' ? '🎬' : '🖼️'}</div>}
              <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 text-[10px]">{m.type === 'video' ? `🎬${m.lengthSec ? ` ${m.lengthSec}ש׳` : ''}` : '🖼️'}</span>
              {m.aspect && <span className={`absolute bottom-1 left-1 rounded px-1 text-[10px] ${m.aspect === '9:16' ? 'bg-green-600 text-white' : 'bg-white/80 text-gray-800'}`}>{m.aspect}</span>}
            </div>
          );
          return (
            <div key={i} className="text-[10px] text-gray-500 text-center">
              {m.type === 'video'
                ? <button onClick={() => setWatch(m)} className="block w-full relative" title="לצפות בסרטון">{tile}<span className="absolute inset-0 flex items-center justify-center"><span className="bg-black/50 text-white rounded-full w-8 h-8 flex items-center justify-center">▶</span></span></button>
                : m.url ? <a href={m.url} target="_blank" rel="noreferrer" title="לפתוח בגודל מלא">{tile}</a> : tile}
              {m.type === 'video' && fbVideoLink(m) && <a href={fbVideoLink(m)} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">🔗 בפייסבוק</a>}
              <div className="mt-0.5 truncate" title={m.name || m.title || ''}>{m.width && m.height ? `${m.width}×${m.height}` : (m.type === 'video' ? 'סרטון' : 'תמונה')}</div>
              {(() => {
                const p = perf?.get(`${adId}|${m.type === 'video' ? `vid:${m.id}` : `img:${m.hash}`}`);
                if (!p) return null;
                if (p.shared) return <div className="text-gray-400" title={p.unmatched ? 'מטא החזירה את תוצאות המודעה מפוצלות לפי סרטון/תמונה, אבל בלי מזהה שאפשר להתאים לקובץ - לכן לא ידוע כמה לידים הביא הקובץ הזה במודעה (זה לא אפס)' : undefined}>{p.unmatched ? 'לידים: לא ידוע ⓘ' : 'ללא פירוק'}</div>;
                return <div className={`font-bold ${p.winner ? 'text-amber-700' : 'text-gray-700'}`}>{p.winner ? '🏆 ' : ''}{p.leads} לידים{p.cplIls ? ` · ₪${p.cplIls}` : ''}</div>;
              })()}
            </div>
          );
        })}
      </div>
      {!media.some(m => m.thumb) && <p className="text-gray-400 mt-1">התמונות הקטנות יופיעו מהניתוח הבא ("נתח עכשיו").</p>}
    </div>
  );
}

function AdCard({ a, cur, perf }: { a: any; cur: string; perf?: Map<string, any> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-gray-200 rounded-lg p-2 text-xs">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-right">
        {a.thumb ? <img src={a.thumb} alt="" className="w-10 h-10 object-cover rounded" /> : <div className="w-10 h-10 bg-gray-100 rounded" />}
        <div className="min-w-0 flex-1">
          <div className="font-bold truncate">{a.name}</div>
          <div className="text-gray-500">
            {a.status === 'ACTIVE' ? 'פעילה' : a.status} · {KIND_HE[a.kind] || a.kind}
            {` · ${mediaSummary(a.media)}`}
          </div>
        </div>
        <div className="text-left whitespace-nowrap">
          <div>{a.m30?.leads ?? 0} לידים · {a.m30?.spend ?? 0} {cur}</div>
          {a.crm30 && <div className="text-green-700">{a.crm30.booked} תורים{a.crm30.costPerBookedIls ? ` · ${ils(a.crm30.costPerBookedIls)} לתור` : ''}</div>}
        </div>
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>
      {open && (
        <div className="mt-2 space-y-1 text-gray-700">
          {a.bodies?.map((t: string, i: number) => <p key={i} className="whitespace-pre-wrap bg-gray-50 rounded p-1.5">{t}</p>)}
          {a.titles?.length > 0 && <p><b>כותרות:</b> {a.titles.join(' | ')}</p>}
          {a.descriptions?.length > 0 && <p><b>תיאורים:</b> {a.descriptions.join(' | ')}</p>}
          {a.cards?.length > 0 && <p><b>כרטיסי קרוסלה:</b> {a.cards.map((x: any) => x.title).join(' | ')}</p>}
          <p><b>קריאה לפעולה:</b> {a.callToAction || '—'}{a.link ? <> · <span className="break-all">{a.link}</span></> : null}</p>
          <AdMediaGrid media={a.media} adId={a.id} perf={perf} />
          <p className="text-gray-500">7 ימים: {a.m7?.leads ?? 0} לידים, תדירות {a.m7?.frequency ?? '—'}, CTR {a.m7?.ctr ?? '—'}%</p>
        </div>
      )}
    </div>
  );
}

export default function AnalystView({ onBack, onOpenCampaign, onOpenDraft, initialTab, focusCampaign, allCampaigns, openVideo }: { onBack: () => void; onOpenCampaign: (c: { id: string; name: string }) => void; onOpenDraft?: (id: number) => void; initialTab?: 'status' | 'health' | 'recs' | 'weeks' | 'changes' | 'manual' | 'details' | 'campaign' | 'media'; focusCampaign?: { id: string; name: string } | null; allCampaigns?: { id: string; name: string; status: string }[]; openVideo?: { jobId: number; videoId: string } | null }) {
  const [rep, setRep] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [openCamp, setOpenCamp] = useState<Record<string, boolean>>({});
  const [showDone, setShowDone] = useState(false);
  const [tab, setTab] = useState<'status' | 'health' | 'recs' | 'weeks' | 'changes' | 'manual' | 'details' | 'campaign' | 'media'>(initialTab || 'status');
  const [focus, setFocus] = useState<{ id: string; name: string } | null>(focusCampaign || null);
  const [failCount, setFailCount] = useState(0);
  const [recFilter, setRecFilter] = useState<'all' | 'impact' | 'safe' | 'direct'>('all');
  const [edit, setEdit] = useState<Record<string, any>>({});
  const [execMsg, setExecMsg] = useState<Record<string, string>>({});
  const [openBrief, setOpenBrief] = useState<Record<string, boolean>>({});
  const [agentRun, setAgentRun] = useState<any>(openVideo ? { agent: 'creative', start: { jobId: openVideo.jobId, videoId: openVideo.videoId } } : null);
  const [showPaused, setShowPaused] = useState(false);
  // leads per picture / video in the analyst's period — read only when "מדיה" or "פרטים" is opened
  const mediaPerf = useMediaPerf(rep?.day, focus?.id, !!rep?.report && (tab === 'media' || tab === 'details'));
  const [pending, setPending] = useState<any>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const healthFails0 = useHealthCount();
  const [healthFails, setHealthFails] = useState<number | null>(null);

  // the analysis runs in short steps (summary, then each campaign's suggestions), one request each, so none
  // passes Vercel's 60s; the last finished analysis stays on screen until the new one is done
  const resume = async (id: number) => {
    setError('');
    for (let i = 0; i < 12; i++) {
      const d = await fetch(`/api/analyst/reports/${id}/think`, { method: 'POST' }).then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
      if (!d?.success) {
        setError(`הניתוח החדש לא הסתיים (${d?.error || 'שגיאה'}). מוצג הניתוח האחרון שהסתיים — אפשר ללחוץ "המשך את הניתוח".`);
        setPending({ id }); setBusy(''); return;
      }
      const r = d.report;
      if (r.status === 'done') { setRep(r); setPending(null); setBusy(''); return; }
      const total = r.progress?.total || 0, left = r.progress?.pending?.length ?? 0;
      setBusy(r.status === 'collected' ? 'האנליסט קורא את כל הנתונים וכותב את הסיכום…' : `כותב הצעות לקמפיין ${total - left + 1} מתוך ${total}: ${r.progress?.pending?.[0]?.name || ''}…`);
      setRep((old: any) => old || null);
    }
    setBusy('');
  };

  const load = async () => {
    setLoading(true); setError('');
    const d = await fetch('/api/analyst/latest').then(r => r.json()).catch(() => null);
    setLoading(false);
    if (!d?.success) { setError(d?.error || 'שגיאה'); return; }
    if (d.report?.status === 'done') setRep(d.report);
    // a newer analysis not finished yet (the morning run, or a run that was cut off) — go on with it
    // an unfinished newer analysis is NOT continued by itself (Haim, 2026-12-12 — "every time I open the page
    // an analysis runs, takes time and credits"): only on "↻ המשך את הניתוח" / "נתח עכשיו"
    const next = d.pending?.id || (d.report && d.report.status !== 'done' ? d.report.id : null);
    if (next) setPending({ id: next });
    fetch('/api/activity?days=30').then(r => r.json()).then(a => setFailCount(a?.failures?.length || 0)).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  const run = async () => {
    setError(''); setBusy('אוסף את נתוני כל הקמפיינים, המודעות, הקהלים וה-CRM…');
    const d = await fetch('/api/analyst/collect', { method: 'POST' }).then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
    if (!d?.success) { setError(`האיסוף נכשל (${d?.error || 'שגיאה'}). מוצג הניתוח האחרון.`); setBusy(''); return; }
    setPending({ id: d.id });
    await resume(d.id);
  };

  const decide = async (recId: string, status: string) => {
    const d = await fetch(`/api/analyst/reports/${rep.id}/recommendations/${recId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).then(r => r.json()).catch(() => null);
    if (d?.success) setRep({ ...rep, recommendations: d.recommendations });
  };

  const openCampaign = (c: { id: string; name: string }) => { setAgentRun(null); setFocus(c); setTab('campaign'); };
  const cur = rep?.currency || '';
  if (agentRun?.agent === 'copywriter') return <CopywriterPanel start={agentRun.start} onBack={() => { setAgentRun(agentRun.back || null); load(); }} onOpenCampaign={openCampaign} />;
  if (agentRun?.agent === 'campaign_planner') return <PlannerPanel start={agentRun.start} onBack={() => { setAgentRun(null); load(); }} onOpenCampaign={openCampaign} onOpenDraft={onOpenDraft} onAgent={(agent, start) => setAgentRun({ agent, start, back: agentRun })} />;
  if (agentRun?.agent === 'creative') return <CreativePanel start={agentRun.start} onBack={() => { setAgentRun(agentRun.back || null); load(); }} onOpenCampaign={openCampaign} />;
  const runAgent = (agent: string, start: any) => setAgentRun({ agent, start });
  const LIVE = ['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES'];
  const pausedCount = (rep?.campaigns || []).filter((c: any) => !LIVE.includes(c.status)).length;
  const visible = (rep?.campaigns || []).filter((c: any) => (focus ? c.id === focus.id : showPaused || LIVE.includes(c.status)));
  const visibleIds = new Set(visible.map((c: any) => c.id));
  const allRecs = (rep?.recommendations || []).filter((r: any) => !r.campaignId || visibleIds.has(r.campaignId));
  const openRecs = allRecs.filter((r: any) => r.status === 'open' || r.status === 'queued');
  const RISK_ORDER: Record<string, number> = { low: 0, medium: 1, high: 2 };
  const recs = [...(showDone ? allRecs : openRecs)]
    .filter((r: any) => recFilter === 'all' || (recFilter === 'impact' && (r.impact || 3) >= 4) || (recFilter === 'safe' && r.risk === 'low') || (recFilter === 'direct' && r.change))
    .sort((a: any, b: any) => (b.impact || 3) - (a.impact || 3) || (a.priority || 3) - (b.priority || 3) || (RISK_ORDER[a.risk] ?? 1) - (RISK_ORDER[b.risk] ?? 1));
  const CHANGE_HE: Record<string, string> = {
    pause_campaign: 'לעצור את הקמפיין', activate_campaign: 'להפעיל את הקמפיין', pause_adset: 'לעצור את הסט', activate_adset: 'להפעיל את הסט',
    pause_ad: 'לעצור את המודעה', activate_ad: 'להפעיל את המודעה', set_adset_daily_budget: 'תקציב יומי לסט', set_campaign_daily_budget: 'תקציב יומי לקמפיין',
    set_adset_age: 'טווח גיל', set_adset_genders: 'מגדר', set_adset_places: 'מיקומים', apply_value_rule_set: 'כללי ערך',
    set_adset_advantage_audience: 'הרחבת קהל Advantage+', remove_audience_network: 'הסרת Audience Network', restore_ad_creative: 'החזרת המודעה למה שהיה', recreate_ad: 'שחזור מודעה שנמחקה',
  };
  const execRec = async (r: any) => {
    const params = edit[r.id] || null;
    if (!window.confirm(`לבצע עכשיו במטא?\n${CHANGE_HE[r.change.action] || r.change.action} — ${r.change.targetName || ''}\n\nאפשר לבטל אחר כך ממסך הקמפיין.`)) return;
    setExecMsg(m => ({ ...m, [r.id]: '…' }));
    const d = await fetch(`/api/analyst/reports/${rep.id}/recommendations/${r.id}/execute`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params }) }).then(x => x.json()).catch(() => null);
    if (d?.recommendations) setRep({ ...rep, recommendations: d.recommendations });
    setExecMsg(m => ({ ...m, [r.id]: d?.success ? '' : (d?.error || 'השינוי נכשל') }));
  };
  const campName = (id: string) => rep?.campaigns?.find((c: any) => c.id === id)?.name || '';
  const allAlerts = visible.flatMap((c: any) => c.alerts || []);
  // each recommendation has ONE action: the agent that carries it out. Optimizer suggestions (budget,
  // pause, audience) go through the planner, which turns them into changes executed with a tap.
  const ACTION: Record<string, { label: string; cls: string; agent: string }> = {
    copywriter: { label: '✍️ כתוב טקסטים חדשים', cls: 'bg-purple-600 hover:bg-purple-700', agent: 'copywriter' },
    creative: { label: '🎨 צור תמונות חדשות', cls: 'bg-pink-600 hover:bg-pink-700', agent: 'creative' },
    campaign_planner: { label: '🧭 הכן תוכנית לביצוע', cls: 'bg-sky-600 hover:bg-sky-700', agent: 'campaign_planner' },
    optimizer: { label: '🔧 הכן את השינוי לביצוע', cls: 'bg-amber-600 hover:bg-amber-700', agent: 'campaign_planner' },
  };
  const k30 = (c: any) => (c.kpis?.crm || []).find((p: any) => p.key === 'last30') || null;
  const k7 = (c: any) => (c.kpis?.crm || []).find((p: any) => p.key === 'last7') || null;
  const openDetails = (id: string) => { setOpenCamp(o => ({ ...o, [id]: true })); setTab('details'); };

  const Tab = ({ id, n, label, count }: { id: typeof tab; n: number; label: string; count?: number }) => (
    <button onClick={() => setTab(id)} className={`flex-1 rounded-lg px-1.5 py-2 text-xs sm:text-sm font-bold border ${tab === id ? 'bg-[#075E54] text-white border-[#075E54]' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'}`}>
      <span className="opacity-70">{n} · </span>{label}{count != null && count > 0 ? <span className={`mr-1 text-xs rounded-full px-1.5 ${tab === id ? 'bg-white/25' : 'bg-red-100 text-red-700'}`}>{count}</span> : null}
    </button>
  );

  return (
    <div dir="rtl" className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-100 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← כל הקמפיינים</button>
            <h3 className="font-bold text-gray-800 text-lg">🧠 האנליסט</h3>
            <p className="text-xs text-gray-500">{rep ? <>ניתוח מ{when(rep.thoughtAt || rep.createdAt)}{rep.trigger === 'daily' ? ' (ריצת בוקר)' : ''}</> : 'מעקב יומי על כל הקמפיינים הממומנים'}</p>
          </div>
          <button onClick={run} disabled={!!busy} className="bg-[#075E54] hover:bg-[#064d45] text-white text-xs font-bold rounded-lg px-3 py-2 flex items-center gap-1 disabled:opacity-50 whitespace-nowrap">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} נתח עכשיו
          </button>
        </div>
        {(
          <div className="flex gap-1.5 flex-wrap sm:flex-nowrap">
            {(() => {
              // numbered in the order shown
              const tabs: [boolean, typeof tab, string, number?][] = [
                [true, 'status', 'מצב', healthFails ?? healthFails0], [!!rep?.report, 'recs', 'הצעות', openRecs.length],
                [!!rep?.report, 'weeks', '📈 שבועות'], [true, 'changes', 'שינויים', failCount], [!!focus, 'campaign', 'סטים ומודעות'],
                [!!rep?.report, 'media', '🖼️ מדיה'], [!!rep?.report, 'manual', 'ידני'], [!!rep?.report, 'details', 'פרטים'],
              ];
              return tabs.filter(x => x[0]).map((x, i) => <Tab key={x[1]} id={x[1]} n={i + 1} label={x[2]} count={x[3]} />);
            })()}
          </div>
        )}
      </div>

      <div className="p-4 space-y-4">
        {focus && (
          <div className="flex items-center justify-between gap-2 text-xs bg-sky-50 border border-sky-200 rounded-lg p-2">
            <span>🎯 הקמפיין <b>{focus.name}</b> - הצעות, שינויים, סטים ומודעות במקום אחד</span>
            <button onClick={() => setFocus(null)} className="text-blue-700 hover:underline whitespace-nowrap">הצג את כל הקמפיינים</button>
          </div>
        )}
        {/* the weeks compared — its own tab (Haim, 2026-12-12: first "to the top", then "not on every tab — its own tab") */}
        {rep?.report && tab === 'weeks' && (() => {
          const weeks = (focus ? visible[0] : rep.campaigns?.find((c: any) => c.weeks?.length))?.weeks;
          return weeks?.length ? (
            <div className="rounded-xl border border-gray-200 p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <b>📈 השוואת שבועות - 60 יום{focus ? '' : ' (כל חשבון המודעות)'}</b>
              </div>
              <p className="text-xs text-gray-500">בוחרים שבוע טוב ← האנליסט בודק מה גרם לו ומציע לחזור להגדרות שלו, לביצוע בלחיצה. אחרי שביצעתם - "🔁 בדוק שוב מול השבוע הזה" באותו מסך.</p>
              <TrendWithWeekPick weeks={weeks} onPick={w => runAgent('campaign_planner', { weekReview: { since: w.since, until: w.until, weeks, ...(focus ? { campaignId: focus.id } : {}) } })} />
            </div>
          ) : <p className="text-sm text-gray-600">אין עדיין נתוני שבועות מה-CRM לניתוח הזה.</p>;
        })()}
        {pending && !busy && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-amber-50 border border-amber-200 rounded-lg p-2">
            <span>יש ניתוח חדש שלא הסתיים{rep ? ' - מוצג הניתוח האחרון שהסתיים' : ''}. ממשיכים רק כשלוחצים.</span>
            <button onClick={() => { setBusy('ממשיך את הניתוח…'); resume(pending.id); }} className="text-sky-700 font-bold hover:underline whitespace-nowrap">↻ המשך את הניתוח</button>
          </div>
        )}
        {rep?.report && pausedCount > 0 && !focus && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {pausedCount > 0 ? <label className="flex items-center gap-1 text-gray-600"><input type="checkbox" checked={showPaused} onChange={e => setShowPaused(e.target.checked)} /> להציג גם קמפיינים מושהים ({pausedCount})</label> : <span />}
          </div>
        )}
        {loading && <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען…</p>}
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        {!loading && !rep && !busy && tab !== 'campaign' && tab !== 'changes' && <p className="text-sm text-gray-600">עדיין אין ניתוח. לוחצים "נתח עכשיו" (לוקח כדקה), ומחר בבוקר הוא כבר יחכה כאן.</p>}

        {/* ---------- 1. status ---------- */}
        {/* 🩺 the self-test at the top of "מצב" (Haim, 2026-12-14 — "not another tab: put it all on the first page") */}
        {(tab === 'status' || tab === 'health') && !focus && <HealthCheckPanel onFailCount={setHealthFails} />}
        {rep?.report && tab === 'status' && (
          <>
            <div className="rounded-xl border border-gray-200 p-3 space-y-2">
              <div className="flex items-center gap-2"><b>המצב היום</b><Health h={rep.report.health} /></div>
              <p className="text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">{rep.report.summary}</p>
            </div>
            {visible.map((c: any) => {
              const note = rep.report?.campaigns?.find((x: any) => x.campaignId === c.id);
              const m = k30(c), w = k7(c);
              const big = (label: string, v: any, sub?: any, strong = false) => (
                <div className={`rounded-lg p-2 text-center ${strong ? 'bg-green-50' : 'bg-gray-50'}`}>
                  <div className="text-[11px] text-gray-500">{label}</div>
                  <div className={`text-lg font-bold ${strong ? 'text-green-800' : 'text-gray-800'}`}>{v}</div>
                  {sub != null && <div className="text-[10px] text-gray-500">{sub}</div>}
                </div>
              );
              const highs = (c.alerts || []).filter((a: any) => a.level === 'high').length;
              return (
                <div key={c.id} className="rounded-xl border border-gray-200 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold truncate">{c.name}</div>
                      {note?.headline && <div className="text-xs text-gray-600">{note.headline}</div>}
                    </div>
                    {note && <Health h={note.verdict} />}
                  </div>
                  {m ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {big('לידים · 30 יום', m.leads, w ? `שבוע: ${w.leads}` : null)}
                      {big('עלות לליד', ils(m.cplIls), w ? `שבוע: ${ils(w.cplIls)}` : null)}
                      {big('עלות לתור', ils(m.costPerBookedIls), m.bookRate != null ? `${m.bookRate}% קבעו תור` : null, true)}
                      {big('רכשו', m.buyers, m.roas != null ? `ROAS ${m.roas}x (מבשיל)` : null)}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-600">מטא, 30 יום: {c.kpis?.last30?.leads ?? 0} לידים · {ils(c.kpis?.last30?.cplIls)} לליד (אין נתוני CRM)</p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={highs ? 'text-red-700 font-bold' : 'text-gray-500'}>{highs ? `⚠️ ${highs} התראות דחופות` : (c.alerts || []).length ? `${c.alerts.length} הערות` : 'אין התראות'}</span>
                    <span className="flex gap-3">
                      <button onClick={() => openCampaign({ id: c.id, name: c.name })} className="text-blue-700 font-bold hover:underline">🧩 סטים ומודעות</button>
                      <button onClick={() => openDetails(c.id)} className="text-blue-700 hover:underline">כל הפרטים ←</button>
                    </span>
                  </div>
                </div>
              );
            })}
            {!focus && (() => {
              const inRep = new Set((rep.campaigns || []).map((c: any) => c.id));
              const others = (allCampaigns || []).filter(c => !inRep.has(c.id) && !['DELETED', 'ARCHIVED'].includes(c.status));
              return others.length ? (
                <details className="rounded-xl border border-gray-200 p-3 text-xs">
                  <summary className="cursor-pointer font-bold text-gray-700">קמפיינים נוספים שלא בניתוח ({others.length}) - מושהים / בלי הוצאה</summary>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {others.map(c => <button key={c.id} onClick={() => openCampaign({ id: c.id, name: c.name })} className="border border-gray-300 rounded-lg px-2 py-1 hover:bg-gray-50">🧩 {c.name}</button>)}
                  </div>
                </details>
              ) : null;
            })()}
            {openRecs.length > 0 && (
              <button onClick={() => setTab('recs')} className="w-full bg-[#075E54] hover:bg-[#064d45] text-white font-bold rounded-xl py-3">
                💡 {openRecs.length} הצעות מחכות לביצוע ←
              </button>
            )}
          </>
        )}

        {/* ---------- 3. every change, done or failed, with retry ---------- */}
        {rep?.report && tab === 'media' && (
          <MediaPerformance
            perf={mediaPerf}
            todaysAds={visible.flatMap((c: any) => (c.ads || []).filter((a: any) => a.status === 'ACTIVE').map((a: any) => ({ id: a.id, name: a.name, campaignName: c.name, kind: a.kind, media: a.media || [] })))}
            onChanged={() => fetch('/api/activity?days=30').then(r => r.json()).then(a => setFailCount(a?.failures?.length || 0)).catch(() => {})}
          />
        )}
        {tab === 'changes' && <ActivityPanel campaignId={focus?.id} currency={cur} campaignName={campName} />}
        {tab === 'campaign' && focus && <CampaignOptimizer key={focus.id} campaign={focus} embedded onBack={() => setTab('status')} onOpenAnalyst={t => setTab(t)} />}

        {/* ---------- 2. recommendations ---------- */}
        {rep?.report && tab === 'recs' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-gray-600">כל הצעה מוכנה לביצוע. הלחיצה מכינה את השינוי, ואתם מאשרים לפני שמשהו משתנה במטא. מודעות חדשות עולות מושהות.</p>
              <label className="text-xs text-gray-600 flex items-center gap-1 whitespace-nowrap"><input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> גם שטופלו</label>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {([['all', 'הכל'], ['impact', '⭐ חשיבות גבוהה'], ['safe', '🟢 סיכון נמוך'], ['direct', '⚡ ביצוע מיידי']] as const).map(([id, l]) => (
                <button key={id} onClick={() => setRecFilter(id)} className={`rounded-full px-2.5 py-1 border ${recFilter === id ? 'bg-gray-800 text-white border-gray-800' : 'bg-white border-gray-300 text-gray-700'}`}>{l}</button>
              ))}
              <span className="text-gray-400 self-center">ממוין לפי חשיבות, אחר כך דחיפות וסיכון</span>
            </div>
            {rep.progress?.skipped?.length > 0 && <p className="text-xs text-amber-800 bg-amber-50 rounded-lg p-2">לא נכתבו הצעות ל: {rep.progress.skipped.map((x: any) => x.name || x.id).join(', ')} (ה-AI לא ענה). "נתח עכשיו" ינסה שוב.</p>}
            {!recs.length && <p className="text-sm text-gray-600 bg-green-50 rounded-lg p-3">✅ אין הצעות {recFilter === 'all' ? 'פתוחות' : 'בסינון הזה'}.</p>}
            <div className="space-y-2">
              <button onClick={() => { const t = window.prompt('מה לבקש? (למשל: "להעביר תקציב לקהל שמביא תורים זולים" או "תוכנית לחודש הבא ב-150 ש\"ח ליום")'); if (t?.trim()) runAgent('campaign_planner', { reportId: rep.id, instruction: t.trim() }); }} className="w-full border-2 border-dashed border-sky-300 text-sky-800 rounded-xl py-2 text-sm font-bold hover:bg-sky-50">➕ לבקש שינוי משלי</button>
              {recs.map((r: any) => {
                const isVideo = r.agent === 'creative' && /וידאו|וידיאו|סרטון|רילס|reels?\b|video/i.test(`${r.title || ''} ${r.brief || ''}`);
                const a = isVideo ? { ...ACTION.creative, label: '🎬 צור סרטון חדש' } : (ACTION[r.agent] || ACTION.campaign_planner);
                const done = r.status === 'done', dismissed = r.status === 'dismissed';
                return (
                  <div key={r.id} className={`rounded-xl border p-3 space-y-2 ${done ? 'bg-green-50 border-green-200' : dismissed ? 'opacity-50 border-gray-200' : r.priority === 1 ? 'border-red-200' : 'border-gray-200'}`}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span title="חשיבות" className="text-amber-500 tracking-tight">{'★'.repeat(r.impact || 3)}<span className="text-gray-300">{'★'.repeat(5 - (r.impact || 3))}</span></span>
                      {r.risk && <span title={r.riskWhy || ''} className={`rounded px-1.5 ${(RISK_HE[r.risk] || RISK_HE.medium)[1]}`}>{(RISK_HE[r.risk] || RISK_HE.medium)[0]}</span>}
                      {r.priority === 1 && <span className="bg-red-100 text-red-700 font-bold rounded px-1.5">דחוף</span>}
                      <span className={`rounded px-1.5 border ${AGENTS[r.agent]?.cls || ''}`}>{AGENTS[r.agent]?.label || r.agent}</span>
                      {r.campaignId && <span className="text-gray-500 truncate">{campName(r.campaignId)}</span>}
                    </div>
                    <div className="font-bold">{r.title}</div>
                    <p className="text-sm text-gray-700">{r.why}</p>
                    {r.expected && <p className="text-xs text-gray-600">📈 {r.expected}</p>}
                    {r.riskWhy && <p className="text-xs text-gray-500">⚠️ {r.riskWhy}</p>}
                    {r.successMetric && <p className="text-xs text-gray-500">🎯 {r.successMetric}</p>}
                    {r.change && !done && !dismissed && (() => {
                      const ch = r.change, e = edit[r.id] || {}, set = (k: string, v: any) => setEdit(x => ({ ...x, [r.id]: { ...(x[r.id] || {}), [k]: v } }));
                      return (
                        <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs space-y-1">
                          <div><b>⚡ השינוי:</b> {CHANGE_HE[ch.action] || ch.action} — {ch.targetName || ch.targetId}</div>
                          {/daily_budget/.test(ch.action) && <label className="flex items-center gap-1">תקציב יומי ({cur}): <input type="number" className="border rounded px-1 w-24" value={e.dailyBudget ?? ch.params.dailyBudget ?? ''} onChange={x => set('dailyBudget', Number(x.target.value))} />{rep.ilsRate ? <span className="text-gray-500">≈ ₪{Math.round((e.dailyBudget ?? ch.params.dailyBudget) * rep.ilsRate)}</span> : null}</label>}
                          {ch.action === 'set_adset_age' && <label className="flex items-center gap-1">גיל: <input type="number" className="border rounded px-1 w-14" value={e.ageMin ?? ch.params.ageMin ?? ''} onChange={x => set('ageMin', Number(x.target.value))} /> עד <input type="number" className="border rounded px-1 w-14" value={e.ageMax ?? ch.params.ageMax ?? ''} onChange={x => set('ageMax', Number(x.target.value))} /></label>}
                          {ch.action === 'set_adset_genders' && <div>מגדר: {ch.params.genders === 'female' ? 'נשים' : ch.params.genders === 'male' ? 'גברים' : 'כולם'}</div>}
                          {ch.action === 'set_adset_places' && <div>מקומות: {ch.params.places.map((p: any) => `${p.name}${p.radiusKm ? ` +${p.radiusKm} ק״מ` : ''}`).join(' · ')}</div>}
                          {execMsg[r.id] && execMsg[r.id] !== '…' && <div className="text-red-700">{execMsg[r.id]}</div>}
                        </div>
                      );
                    })()}
                    {done && r.result && <p className="text-xs text-green-800">{r.result.note || ''}</p>}
                    <button onClick={() => setOpenBrief(o => ({ ...o, [r.id]: !o[r.id] }))} className="text-xs text-blue-700 hover:underline">{openBrief[r.id] ? 'הסתר' : 'מה בדיוק ייעשה'}</button>
                    {openBrief[r.id] && <p className="text-xs text-gray-800 whitespace-pre-wrap bg-gray-50 rounded p-2">{r.brief}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      {done ? (
                        <>
                          <span className="text-sm text-green-800 font-bold">✔️ בוצע{r.result?.by ? ` · ${r.result.by.split('@')[0]}` : ''}</span>
                          {r.jobId && <button onClick={() => runAgent(a.agent, { jobId: r.jobId })} className="text-xs text-blue-700 hover:underline">מה נעשה</button>}
                        </>
                      ) : dismissed ? (
                        <button onClick={() => decide(r.id, 'open')} className="text-xs text-blue-700 hover:underline">החזר</button>
                      ) : (
                        <>
                          {r.change ? (
                            <>
                              <button onClick={() => execRec(r)} disabled={execMsg[r.id] === '…' || r.status === 'running'} className="bg-[#075E54] hover:bg-[#064d45] text-white font-bold rounded-lg px-3 py-2 text-sm disabled:opacity-50">{execMsg[r.id] === '…' ? 'מבצע…' : '✅ בצע עכשיו'}</button>
                              <button onClick={() => runAgent('campaign_planner', { reportId: rep.id, recId: r.id })} className="text-xs text-sky-700 hover:underline">או: תוכנית מלאה</button>
                            </>
                          ) : (
                            <button onClick={() => runAgent(a.agent, { reportId: rep.id, recId: r.id })} className={`${a.cls} text-white font-bold rounded-lg px-3 py-2 text-sm`}>{a.label}</button>
                          )}
                          <button onClick={() => decide(r.id, 'dismissed')} className="text-xs text-gray-600 hover:underline">לא רלוונטי</button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* 💬 the chat with the analyst — a floating button on every tab, not a tab (Haim, 2026-12-12) */}
        {rep?.report && !chatOpen && (
          <button onClick={() => setChatOpen(true)} title="שאל את האנליסט" className="fixed bottom-5 left-5 z-40 bg-[#075E54] hover:bg-[#064d45] text-white rounded-full shadow-lg px-4 py-3 font-bold text-sm flex items-center gap-1.5">💬 שאל את האנליסט</button>
        )}
        {rep?.report && chatOpen && (
          <div dir="rtl" className="fixed z-50 bottom-0 left-0 right-0 sm:bottom-5 sm:left-5 sm:right-auto sm:w-[420px] h-[85vh] sm:h-[600px] bg-white sm:rounded-2xl rounded-t-2xl shadow-2xl border border-gray-200 flex flex-col">
            <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100">
              <b className="text-sm">💬 שאל את האנליסט{focus ? ` · ${focus.name}` : ''}</b>
              <button onClick={() => setChatOpen(false)} className="text-gray-500 hover:text-gray-800 text-lg leading-none px-1" title="סגור">✕</button>
            </div>
            <div className="flex-1 overflow-y-auto p-3"><AnalystChat key={`${rep.id}:${focus?.id || ''}`} reportId={rep.id} focus={focus} currency={cur} /></div>
          </div>
        )}

        {/* ---------- 3. manual change, with the analyst's opinion first ---------- */}
        {rep?.report && tab === 'manual' && (
          <ManualChangePanel rep={{ ...rep, campaigns: visible }} onChanged={mc => setRep({ ...rep, manualChanges: mc })} onAgent={(agent, start) => runAgent(agent, start)} />
        )}

        {/* ---------- 4. details ---------- */}
        {rep?.report && tab === 'details' && (
          <>
            {allAlerts.length > 0 && (
              <div className="space-y-1">
                <b className="text-sm">⚠️ התראות ({allAlerts.length})</b>
                {allAlerts.filter((a: any) => a.level !== 'info').concat(allAlerts.filter((a: any) => a.level === 'info')).map((a: any, i: number) => (
                  <div key={i} className={`text-xs border rounded-lg px-2 py-1 ${LEVEL[a.level]}`}><b>{a.targetName}</b>: {a.text}</div>
                ))}
              </div>
            )}
            {visible.map((c: any) => {
              const note = rep.report?.campaigns?.find((x: any) => x.campaignId === c.id);
              const open = !!openCamp[c.id];
              return (
                <div key={c.id} className="rounded-xl border border-gray-200">
                  <button onClick={() => setOpenCamp(o => ({ ...o, [c.id]: !o[c.id] }))} className="w-full flex items-center justify-between gap-2 p-3 text-right">
                    <div className="min-w-0"><div className="font-bold text-sm truncate">{c.name}</div>{note?.headline && <div className="text-xs text-gray-600">{note.headline}</div>}</div>
                    <div className="flex items-center gap-2">{note && <Health h={note.verdict} />}{open ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}</div>
                  </button>
                  {open && (
                    <div className="px-3 pb-3 space-y-3">
                      <KpiTable c={c} cur={cur} />
                      {note && (
                        <div className="text-xs space-y-1">
                          {note.notes.map((n: string, i: number) => <p key={i}>• {n}</p>)}
                          {note.winners?.length > 0 && <p className="text-green-800"><b>מה עובד:</b> {note.winners.join(' · ')}</p>}
                          {note.losers?.length > 0 && <p className="text-red-800"><b>מה לא עובד:</b> {note.losers.join(' · ')}</p>}
                        </div>
                      )}
                      {c.weeks?.length ? <TrendWithWeekPick weeks={c.weeks} onPick={w => runAgent('campaign_planner', { weekReview: { since: w.since, until: w.until, weeks: c.weeks } })} /> : null}
                      <div className="space-y-1">
                        <b className="text-xs">המודעות ({c.ads.length}) — מדיה, טקסטים ותוצאות 30 יום</b>
                        {[...c.ads].sort((a: any, b: any) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || (b.m30?.leads || 0) - (a.m30?.leads || 0)).map((a: any) => <AdCard key={a.id} a={a} cur={cur} perf={mediaPerf.byAd} />)}
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs">
                        <button onClick={() => openCampaign({ id: c.id, name: c.name })} className="text-blue-700 hover:underline">🧩 סטים ומודעות של הקמפיין</button>
                        <button onClick={() => { const t = window.prompt('מה לבקש מהקופירייטר?'); if (t?.trim()) runAgent('copywriter', { reportId: rep.id, campaignId: c.id, instruction: t.trim() }); }} className="text-purple-700 hover:underline">✍️ טקסטים לקמפיין</button>
                        <button onClick={() => { const t = window.prompt('מה לבקש מסוכן הקריאייטיב?'); if (t?.trim()) runAgent('creative', { reportId: rep.id, campaignId: c.id, instruction: t.trim() }); }} className="text-pink-700 hover:underline">🎨 תמונות לקמפיין</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {rep?.failed?.length > 0 && <p className="text-xs text-amber-800">לא הצלחנו לקרוא {rep.failed.length} קמפיינים: {rep.failed.map((f: any) => f.error).join(' · ')}</p>}
          </>
        )}
      </div>
    </div>
  );
}
