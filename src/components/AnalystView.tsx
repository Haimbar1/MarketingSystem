// 🧠 האנליסט (Haim, 2026-12-11): the whole ad account, every morning - the numbers per campaign
// (cost per lead / per booked exam / per buyer, ROAS of the matured period), alerts, the analyst's
// notes and recommendations addressed to the agents of the next stage. Data: server/analyst.ts.
// Nothing here changes anything at Meta - a recommendation is only marked "להעביר לסוכן" / "לא רלוונטי".
import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw, ChevronDown, ChevronLeft } from 'lucide-react';
import WeeklyTrend from './WeeklyTrend';
import CopywriterPanel from './CopywriterPanel';
import CreativePanel from './CreativePanel';
import PlannerPanel from './PlannerPanel';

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

function AdCard({ a, cur }: { a: any; cur: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-gray-200 rounded-lg p-2 text-xs">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-right">
        {a.thumb ? <img src={a.thumb} alt="" className="w-10 h-10 object-cover rounded" /> : <div className="w-10 h-10 bg-gray-100 rounded" />}
        <div className="min-w-0 flex-1">
          <div className="font-bold truncate">{a.name}</div>
          <div className="text-gray-500">
            {a.status === 'ACTIVE' ? 'פעילה' : a.status} · {a.kind}
            {a.media?.length ? ` · ${a.media.map((m: any) => `${m.type === 'video' ? '🎬' : '🖼️'}${m.aspect || ''}${m.lengthSec ? ` ${m.lengthSec}ש׳` : ''}`).join(' ')}` : ''}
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
          {a.media?.map((m: any, i: number) => (
            <p key={i} className="text-gray-500">{m.type === 'video' ? 'סרטון' : 'תמונה'}: {m.width || '?'}×{m.height || '?'} ({m.aspect || '?'}){m.lengthSec ? `, ${m.lengthSec} שניות` : ''}</p>
          ))}
          <p className="text-gray-500">7 ימים: {a.m7?.leads ?? 0} לידים, תדירות {a.m7?.frequency ?? '—'}, CTR {a.m7?.ctr ?? '—'}%</p>
        </div>
      )}
    </div>
  );
}

export default function AnalystView({ onBack, onOpenCampaign, onOpenDraft }: { onBack: () => void; onOpenCampaign: (c: { id: string; name: string }) => void; onOpenDraft?: (id: number) => void }) {
  const [rep, setRep] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [openCamp, setOpenCamp] = useState<Record<string, boolean>>({});
  const [showDone, setShowDone] = useState(false);
  const [agentRun, setAgentRun] = useState<any>(null);

  const think = async (id: number) => {
    setBusy('האנליסט קורא את כל הנתונים וכותב את הניתוח…');
    const d = await fetch(`/api/analyst/reports/${id}/think`, { method: 'POST' }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (d?.success) setRep(d.report); else setError(d?.error || 'הניתוח נכשל');
    setBusy('');
  };

  const load = async () => {
    setLoading(true); setError('');
    const d = await fetch('/api/analyst/latest').then(r => r.json()).catch(() => null);
    setLoading(false);
    if (!d?.success) { setError(d?.error || 'שגיאה'); return; }
    setRep(d.report);
    // a report the daily run collected but didn't have time to think through
    if (d.report && d.report.status === 'collected') think(d.report.id);
  };
  useEffect(() => { load(); }, []);

  const run = async () => {
    setError(''); setBusy('אוסף את נתוני כל הקמפיינים, המודעות, הקהלים וה-CRM…');
    const d = await fetch('/api/analyst/collect', { method: 'POST' }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (!d?.success) { setError(d?.error || 'האיסוף נכשל'); setBusy(''); return; }
    await think(d.id);
  };

  const decide = async (recId: string, status: string) => {
    const d = await fetch(`/api/analyst/reports/${rep.id}/recommendations/${recId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).then(r => r.json()).catch(() => null);
    if (d?.success) setRep({ ...rep, recommendations: d.recommendations });
  };

  const cur = rep?.currency || '';
  if (agentRun?.agent === 'copywriter') return <CopywriterPanel start={agentRun.start} onBack={() => { setAgentRun(agentRun.back || null); load(); }} onOpenCampaign={onOpenCampaign} />;
  if (agentRun?.agent === 'campaign_planner') return <PlannerPanel start={agentRun.start} onBack={() => { setAgentRun(null); load(); }} onOpenCampaign={onOpenCampaign} onOpenDraft={onOpenDraft} onAgent={(agent, start) => setAgentRun({ agent, start, back: agentRun })} />;
  if (agentRun?.agent === 'creative') return <CreativePanel start={agentRun.start} onBack={() => { setAgentRun(agentRun.back || null); load(); }} onOpenCampaign={onOpenCampaign} />;
  const runAgent = (agent: string, start: any) => setAgentRun({ agent, start });
  const recs = (rep?.recommendations || []).filter((r: any) => showDone || r.status === 'open');
  const byAgent = Object.keys(AGENTS).map(k => [k, recs.filter((r: any) => r.agent === k)] as [string, any[]]).filter(([, l]) => l.length);
  const campName = (id: string) => rep?.campaigns?.find((c: any) => c.id === id)?.name || '';
  const allAlerts = (rep?.campaigns || []).flatMap((c: any) => c.alerts || []);

  return (
    <div dir="rtl" className="bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="flex flex-wrap items-start justify-between gap-2 p-4 border-b border-gray-100">
        <div>
          <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← כל הקמפיינים</button>
          <h3 className="font-bold text-gray-800">🧠 האנליסט — מעקב ביצועים יומי</h3>
          <p className="text-xs text-gray-500">
            כל הקמפיינים שרצים או הוציאו כסף ב-30 יום. רץ לבד כל בוקר. לא משנה כלום במטא.
            {rep && <> · נכון ל{when(rep.thoughtAt || rep.createdAt)}{rep.trigger === 'daily' ? ' (ריצה יומית)' : ''}</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        {rep?.report && <button onClick={() => { const t = window.prompt('מה לבקש מסוכן התכנון? (למשל: "תוכנית לחודש הבא בתקציב 150 ש\"ח ליום")'); if (t?.trim()) runAgent('campaign_planner', { reportId: rep.id, instruction: t.trim() }); }} disabled={!!busy} className="bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg px-3 py-2 disabled:opacity-50">🧭 תוכנית קמפיינים</button>}
        <button onClick={run} disabled={!!busy} className="bg-[#075E54] hover:bg-[#064d45] text-white text-xs font-bold rounded-lg px-3 py-2 flex items-center gap-1 disabled:opacity-50">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} נתח עכשיו
        </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {loading && <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען…</p>}
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        {!loading && !rep && !busy && <p className="text-sm text-gray-600">עדיין אין ניתוח. לוחצים "נתח עכשיו" (לוקח כדקה), ומחר בבוקר הוא כבר יחכה כאן.</p>}

        {rep?.report && (
          <div className="rounded-lg border border-gray-200 p-3 space-y-1">
            <div className="flex items-center gap-2"><b className="text-sm">סיכום</b><Health h={rep.report.health} /></div>
            <p className="text-sm text-gray-800 whitespace-pre-wrap">{rep.report.summary}</p>
          </div>
        )}

        {allAlerts.length > 0 && (
          <div className="space-y-1">
            <b className="text-sm">⚠️ התראות ({allAlerts.length})</b>
            {allAlerts.filter((a: any) => a.level !== 'info').concat(allAlerts.filter((a: any) => a.level === 'info')).map((a: any, i: number) => (
              <div key={i} className={`text-xs border rounded-lg px-2 py-1 ${LEVEL[a.level]}`}>
                <b>{a.targetName}</b>: {a.text} <span className="text-gray-500">→ {AGENTS[a.agent]?.label}</span>
              </div>
            ))}
          </div>
        )}

        {rep?.report && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <b className="text-sm">💡 הצעות לסוכנים</b>
              <label className="text-xs text-gray-600 flex items-center gap-1"><input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> להציג גם שטופלו</label>
            </div>
            {!byAgent.length && <p className="text-xs text-gray-500">אין הצעות פתוחות.</p>}
            {byAgent.map(([agent, list]) => (
              <div key={agent} className={`rounded-lg border p-2 space-y-2 ${AGENTS[agent].cls}`}>
                <b className="text-sm">{AGENTS[agent].label}</b>
                {list.map((r: any) => (
                  <div key={r.id} className="bg-white rounded-lg border border-gray-200 p-2 text-xs space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-sm">{r.priority === 1 ? '🔴 ' : r.priority === 2 ? '🟠 ' : ''}{r.title}</div>
                      {r.campaignId && <button onClick={() => onOpenCampaign({ id: r.campaignId, name: campName(r.campaignId) })} className="text-blue-700 hover:underline whitespace-nowrap">{campName(r.campaignId)}</button>}
                    </div>
                    <p className="text-gray-700"><b>למה:</b> {r.why}</p>
                    <p className="text-gray-800 whitespace-pre-wrap bg-gray-50 rounded p-1.5"><b>הנחיה לסוכן:</b> {r.brief}</p>
                    {r.successMetric && <p className="text-gray-600"><b>מדד הצלחה:</b> {r.successMetric}</p>}
                    <div className="flex flex-wrap gap-1 pt-1">
                      {(agent === 'copywriter' || agent === 'creative' || agent === 'campaign_planner') && r.status !== 'dismissed' && (r.status !== 'done' ? (
                        <button onClick={() => runAgent(agent, { reportId: rep.id, recId: r.id })} className={`${agent === 'copywriter' ? 'bg-purple-600 hover:bg-purple-700' : agent === 'creative' ? 'bg-pink-600 hover:bg-pink-700' : 'bg-sky-600 hover:bg-sky-700'} text-white font-bold rounded px-2 py-1`}>{agent === 'copywriter' ? '✍️ הפעל את הקופירייטר' : agent === 'creative' ? '🎨 הפעל את סוכן הקריאייטיב' : '🧭 הפעל את סוכן התכנון'}</button>
                      ) : r.jobId ? <button onClick={() => runAgent(agent, { jobId: r.jobId })} className="text-purple-700 hover:underline">מה הסוכן עשה</button> : null)}
                      {r.status === 'open' ? (
                        <>
                          <button onClick={() => decide(r.id, 'queued')} className="bg-green-600 hover:bg-green-700 text-white font-bold rounded px-2 py-1">✅ להעביר לסוכן</button>
                          <button onClick={() => decide(r.id, 'dismissed')} className="bg-gray-100 hover:bg-gray-200 rounded px-2 py-1">לא רלוונטי</button>
                          {agent === 'optimizer' && r.campaignId && <button onClick={() => onOpenCampaign({ id: r.campaignId, name: campName(r.campaignId) })} className="bg-amber-100 hover:bg-amber-200 rounded px-2 py-1">🔧 לבצע מ"ניתוח והצעות"</button>}
                        </>
                      ) : (
                        <>
                          <span className="text-gray-500">{r.status === 'queued' ? '✅ ממתין לסוכן' : r.status === 'done' ? '✔️ בוצע' : '✖️ לא רלוונטי'}{r.decidedBy ? ` · ${r.decidedBy}` : ''}</span>
                          {r.status !== 'done' && <button onClick={() => decide(r.id, 'open')} className="text-blue-700 hover:underline">בטל</button>}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {(rep?.campaigns || []).map((c: any) => {
          const note = rep.report?.campaigns?.find((x: any) => x.campaignId === c.id);
          const open = !!openCamp[c.id];
          return (
            <div key={c.id} className="rounded-lg border border-gray-200">
              <button onClick={() => setOpenCamp(o => ({ ...o, [c.id]: !o[c.id] }))} className="w-full flex items-center justify-between gap-2 p-3 text-right">
                <div className="min-w-0">
                  <div className="font-bold text-sm truncate">{c.name}</div>
                  {note?.headline && <div className="text-xs text-gray-600">{note.headline}</div>}
                </div>
                <div className="flex items-center gap-2">{note && <Health h={note.verdict} />}{open ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}</div>
              </button>
              <div className="px-3 pb-3 space-y-3">
                <KpiTable c={c} cur={cur} />
                {open && (
                  <>
                    {note && (
                      <div className="text-xs space-y-1">
                        {note.notes.map((n: string, i: number) => <p key={i}>• {n}</p>)}
                        {note.winners?.length > 0 && <p className="text-green-800"><b>מה עובד:</b> {note.winners.join(' · ')}</p>}
                        {note.losers?.length > 0 && <p className="text-red-800"><b>מה לא עובד:</b> {note.losers.join(' · ')}</p>}
                      </div>
                    )}
                    {c.weeks?.length ? <WeeklyTrend weeks={c.weeks} /> : null}
                    <div className="space-y-1">
                      <b className="text-xs">המודעות ({c.ads.length}) — טקסטים, מידות ותוצאות 30 יום</b>
                      {[...c.ads].sort((a: any, b: any) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || (b.m30?.leads || 0) - (a.m30?.leads || 0)).map((a: any) => <AdCard key={a.id} a={a} cur={cur} />)}
                    </div>
                    <div className="flex flex-wrap gap-3">
                      <button onClick={() => onOpenCampaign({ id: c.id, name: c.name })} className="text-xs text-blue-700 hover:underline">🔧 פתח את "ניתוח והצעות לשיפור" של הקמפיין</button>
                      <button onClick={() => { const t = window.prompt('מה לבקש מהקופירייטר? (למשל: "טקסטים חדשים עם דגש על בדיקת ראייה חינם")'); if (t?.trim()) runAgent('copywriter', { reportId: rep.id, campaignId: c.id, instruction: t.trim() }); }} className="text-xs text-purple-700 hover:underline">✍️ לבקש מהקופירייטר טקסטים לקמפיין</button>
                      <button onClick={() => { const t = window.prompt('מה לבקש מסוכן הקריאייטיב? (למשל: "תמונות 9:16 לסטוריז")'); if (t?.trim()) runAgent('creative', { reportId: rep.id, campaignId: c.id, instruction: t.trim() }); }} className="text-xs text-pink-700 hover:underline">🎨 לבקש תמונות חדשות לקמפיין</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {rep?.failed?.length > 0 && <p className="text-xs text-amber-800">לא הצלחנו לקרוא {rep.failed.length} קמפיינים: {rep.failed.map((f: any) => f.error).join(' · ')}</p>}
      </div>
    </div>
  );
}
