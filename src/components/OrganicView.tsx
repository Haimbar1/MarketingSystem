// "📝 אורגני": the year wheel → a month board → a post; plans (series) with a schedule.
// Posts are published by the server's cron at the scheduled time, only after a person approved them.
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import MonthBoard from './MonthBoard';
import PlansPanel from './PlansPanel';
import PostEditor from './PostEditor';
import YearWheel from './YearWheel';
import ImportPanel from './ImportPanel';
import IgMirrorBar from './IgMirrorBar';
import { Plan, PostLite, STATUS_COLOR, STATUS_LABEL, Status } from './organicTypes';

export default function OrganicView({ onBrand }: { onBrand: () => void }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [posts, setPosts] = useState<PostLite[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [tab, setTab] = useState<'cal' | 'list' | 'plans'>('cal')
  const [planView, setPlanView] = useState<{ id: string; name: string } | null>(null);
  const [planPosts, setPlanPosts] = useState<PostLite[]>([]);
  const [rowMsg, setRowMsg] = useState<Record<string, string>>({});
  const [fStatus, setFStatus] = useState<'' | Status>('');
  const [fPf, setFPf] = useState<'' | 'fb' | 'ig'>('');;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [editor, setEditor] = useState<{ id: string | null; at?: Date } | null>(null);

  const load = useCallback(() => {
    fetch(`/api/organic/overview?year=${year}`).then(r => r.json()).then(d => {
      if (d?.success) { setPosts(d.posts); setPlans(d.plans); setError(''); } else setError(d?.error || 'לא הצלחנו לקרוא');
    }).catch(() => setError('שגיאת רשת')).finally(() => setLoading(false));
  }, [year]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  // the editor's "פתח" on a Facebook post's Instagram copy
  useEffect(() => {
    const h = (e: Event) => setEditor({ id: String((e as CustomEvent).detail) });
    window.addEventListener('mk-open-post', h);
    return () => window.removeEventListener('mk-open-post', h);
  }, []);
  const loadPlanPosts = useCallback((id: string) => {
    fetch(`/api/organic/overview?planId=${id}`).then(r => r.json()).then(d => { if (d?.success) setPlanPosts(d.posts); }).catch(() => {});
  }, []);
  const showPlan = (pl: { id: string; name: string }) => { setPlanView(pl); setFStatus(''); setFPf(''); setTab('list'); loadPlanPosts(pl.id); };
  const approveRow = async (id: string) => {
    const d = await fetch(`/api/organic/posts/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.json()).catch(() => null);
    setRowMsg(m => ({ ...m, [id]: d?.success ? '' : (d?.error || 'האישור נכשל') }));
    load(); if (planView) loadPlanPosts(planView.id);
  };

  // a step to the previous / next month, across the year's edge
  const step = (delta: -1 | 1) => {
    const m = month + delta;
    if (m < 0) { setYear(year - 1); setMonth(11); } else if (m > 11) { setYear(year + 1); setMonth(0); } else setMonth(m);
  };

  const move = async (id: string, to: Date) => {
    const p = posts.find(x => x.id === id);
    if (!p || p.status === 'published' || p.status === 'publishing') return;
    const old = p.scheduledAt ? new Date(p.scheduledAt) : new Date(to.getFullYear(), to.getMonth(), to.getDate(), 10, 0);
    const at = new Date(to.getFullYear(), to.getMonth(), to.getDate(), old.getHours(), old.getMinutes());
    const d = await fetch(`/api/organic/posts/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduledAt: at.toISOString(), moveOnly: true }) }).then(r => r.json()).catch(() => null);
    if (!d?.success) setError(d?.error || 'ההזזה נכשלה');
    load();
  };

  const totals: Partial<Record<Status, number>> = {};
  for (const p of posts) totals[p.status] = (totals[p.status] || 0) + 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([['cal', '🗓️ שנה ולוח'], ['list', '📃 כל הפוסטים'], ['plans', '📋 תוכניות']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`px-3 py-1.5 rounded-lg text-sm font-bold ${tab === id ? 'bg-[#075E54] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>{label}</button>
        ))}
        <button onClick={() => setEditor({ id: null })} className="px-3 py-1.5 rounded-lg text-sm font-bold bg-amber-500 text-white">＋ פוסט חדש</button>
        <button onClick={() => setImportOpen(o => !o)} className="px-3 py-1.5 rounded-lg text-sm font-bold bg-gray-100 text-gray-700 hover:bg-gray-200">⬇️ ייבוא מהמערכת הישנה</button>
        <button onClick={onBrand} className="px-3 py-1.5 rounded-lg text-sm font-bold bg-gray-100 text-gray-700 hover:bg-gray-200 mr-auto">🎨 מותג וטקסטים קבועים</button>
      </div>
      <IgMirrorBar onChanged={load} onOpen={id => setEditor({ id })} />
      {importOpen && <ImportPanel onClose={() => setImportOpen(false)} onDone={(year) => { if (year) setYear(year); setLoading(true); load(); }} />}
      {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
      {loading && <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען…</p>}

      {tab === 'cal' && !loading && (
        <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-4">
          <div className="flex items-center justify-center gap-3">
            <button onClick={() => setYear(year - 1)} className="px-2 py-1 rounded bg-gray-100">›</button>
            <span className="font-bold">{year}</span>
            <button onClick={() => setYear(year + 1)} className="px-2 py-1 rounded bg-gray-100">‹</button>
          </div>
          <div className="flex flex-wrap justify-center gap-3 text-xs">
            {(Object.keys(STATUS_LABEL) as Status[]).map(s => <span key={s} className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: STATUS_COLOR[s] }} />{STATUS_LABEL[s]} {totals[s] || 0}</span>)}
          </div>
          <div className="grid lg:grid-cols-[minmax(0,26rem)_1fr] gap-4 items-start">
            <YearWheel year={year} posts={posts} month={month} onMonth={setMonth} />
            <MonthBoard year={year} month={month} posts={posts.filter(p => !p.scheduledAt || (new Date(p.scheduledAt).getFullYear() === year && new Date(p.scheduledAt).getMonth() === month))}
              onStep={step} onOpen={id => setEditor({ id })} onNew={at => setEditor({ id: null, at })} onMove={move} />
          </div>
          <p className="text-xs text-gray-500">גוררים פוסט ליום אחר כדי להזיז אותו. פוסט מתפרסם אוטומטית בזמן שנקבע - רק אחרי שאישרתם אותו.</p>
        </div>
      )}
      {tab === 'list' && !loading && (() => {
        const shown = (planView ? planPosts : posts).filter(p => (!fStatus || p.status === fStatus) && (!fPf || p.platforms.includes(fPf)))
          .sort((a, b) => (+new Date(b.scheduledAt || '2999-01-01')) - (+new Date(a.scheduledAt || '2999-01-01')));
        return (
          <div className="bg-white border border-gray-200 rounded-xl p-3 space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {planView
                ? <><span className="font-bold">התוכנית: {planView.name}</span><button onClick={() => setPlanView(null)} className="px-2 py-1 rounded bg-gray-100 text-xs font-bold">הצג את כל הפוסטים</button></>
                : <><span className="font-bold">{year}</span>
                  <button onClick={() => setYear(year - 1)} className="px-2 py-1 rounded bg-gray-100">›</button>
                  <button onClick={() => setYear(year + 1)} className="px-2 py-1 rounded bg-gray-100">‹</button></>}
              <select value={fStatus} onChange={e => setFStatus(e.target.value as any)} className="border rounded-lg px-2 py-1">
                <option value="">כל הסטטוסים</option>
                {(Object.keys(STATUS_LABEL) as Status[]).map(s => <option key={s} value={s}>{STATUS_LABEL[s]} ({totals[s] || 0})</option>)}
              </select>
              <select value={fPf} onChange={e => setFPf(e.target.value as any)} className="border rounded-lg px-2 py-1">
                <option value="">פייסבוק + אינסטגרם</option><option value="fb">פייסבוק בלבד</option><option value="ig">אינסטגרם בלבד</option>
              </select>
              <span className="text-gray-500 mr-auto">{shown.length} פוסטים</span>
            </div>
            {!shown.length && <p className="text-gray-500 p-4 text-center">אין פוסטים לפי הסינון. אפשר לייבא פוסטים קיימים מפייסבוק ומאינסטגרם בכפתור "⬇️ ייבוא".</p>}
            <div className="divide-y">
              {shown.map(p => (
                <div key={p.id} className="flex items-center gap-2 hover:bg-gray-50">
                <button onClick={() => setEditor({ id: p.id })} className="flex-1 min-w-0 text-right flex gap-3 items-center py-2">
                  {p.thumb ? <img src={p.thumb} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover border shrink-0" /> : <div className="w-14 h-14 rounded-lg bg-gray-100 shrink-0 flex items-center justify-center text-gray-400">{p.kind === 'video' ? '🎬' : '—'}</div>}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold rounded-full px-2 py-0.5 text-white" style={{ background: STATUS_COLOR[p.status] }}>{STATUS_LABEL[p.status]}</span>
                      <span className="text-gray-600">{p.scheduledAt ? new Date(p.scheduledAt).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'ללא מועד'}</span>
                      <span>{p.platforms.includes('fb') && '📘 פייסבוק'} {p.platforms.includes('ig') && '📷 אינסטגרם'} {p.platforms.includes('igs') && '⭕ סטורי'}</span>
                      <span>{p.kind === 'video' ? '🎬' : p.kind === 'carousel' ? '🎞️' : '🖼️'}</span>
                    </div>
                    <div className="truncate text-gray-800">{p.intent || p.fbText || p.igText || '(ללא טקסט)'}</div>
                  </div>
                </button>
                {p.status === 'draft' && <button onClick={() => approveRow(p.id)} className="shrink-0 px-3 py-1.5 rounded-lg bg-[#075E54] text-white font-bold text-xs">✓ אשר</button>}
                {rowMsg[p.id] && <span className="text-xs text-red-700 max-w-[12rem]">{rowMsg[p.id]}</span>}
                </div>))}
            </div>
          </div>);
      })()}
      {tab === 'plans' && !loading && <PlansPanel plans={plans} onChanged={load} onShowPosts={showPlan} />}

      {editor && <PostEditor id={editor.id} startAt={editor.at} onClose={() => setEditor(null)} onChanged={load} />}
    </div>
  );
}
