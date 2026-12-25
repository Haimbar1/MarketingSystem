// 📋 Everything done (or tried) in Meta, from every screen, in one list: what failed with "🔁 נסה שוב" first,
// then every change with its state (בוצע / נכשל / בוטל) and "↩️ בטל" where it can be undone.
// The same component in the analyst's "שינויים" tab and in a campaign's screen (filtered to it).
import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
const when = (s: string) => { try { return new Date(s).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }); } catch { return ''; } };
const errText = (e: any) => (/#613/.test(String(e)) ? 'מטא מרשה רק שינוי אחד למודעה כל 30 שניות, ולכן סירבה' : String(e || 'שגיאה'));
const KIND_HE: Record<string, string> = { rec: '🧠 הצעת האנליסט', manual: '✋ שינוי ידני', planner: '🧭 תוכנית', creative: '🎨 קריאייטיב', copywriter: '✍️ קופירייטר' };
const OBJ_HE: Record<string, string> = { campaign: 'קמפיין', adset: 'סט', ad: 'מודעה', value_rule_set: 'כלל אחוזים' };

function describe(c: any, cur: string): string {
  const b = c.before || {}, a = c.after || {};
  if ('creative_id' in a) return 'הטקסט / המדיה של המודעה הוחלפו';
  if (c.action === 'create_ad') return 'נוצרה מודעה חדשה (מושהית)';
  if (c.action === 'create_campaign') return 'נוצר קמפיין חדש (מושהה)';
  if (c.action === 'delete') return 'נמחק';
  if ('status' in a) return `${b.status === 'ACTIVE' ? 'פעיל' : 'מושהה'} ← ${a.status === 'ACTIVE' ? 'פעיל' : a.status === 'ARCHIVED' ? 'הוסר' : 'מושהה'}`;
  if ('daily_budget' in a) return `תקציב ${Math.round(b.daily_budget / 100)} ← ${Math.round(a.daily_budget / 100)} ${cur || ''} ליום`;
  if ('age_min' in a) return `גיל ${b.age_min}–${b.age_max} ← ${a.age_min}–${a.age_max}`;
  if ('value_rule_set_id' in a) return a.value_rule_set_id ? 'הפעלת כללי ערך' : 'הסרת כללי ערך';
  if ('targeting' in a) return 'קהל / מיקומים שונו';
  return '';
}

export default function ActivityPanel({ campaignId, currency = '', campaignName }: { campaignId?: string; currency?: string; campaignName?: (id: string) => string }) {
  const [data, setData] = useState<{ changes: any[]; failures: any[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'all' | 'failed' | 'done'>('all');
  const [ver, setVer] = useState<Record<number, any>>({});
  const [verifying, setVerifying] = useState(false);
  const load = async () => {
    setErr('');
    const d = await fetch(`/api/activity?days=30${campaignId ? `&campaignId=${campaignId}` : ''}`).then(r => r.json()).catch(() => null);
    if (d?.success) setData({ changes: d.changes || [], failures: d.failures || [] }); else setErr(d?.error || 'שגיאת רשת');
  };
  useEffect(() => { load(); }, [campaignId]);

  const retry = async (f: any) => {
    setBusy(f.key); setMsg(m => ({ ...m, [f.key]: '' }));
    const d = f.kind === 'rec' ? await post(`/api/analyst/reports/${f.reportId}/recommendations/${f.recId}/execute`, { params: null })
      : f.kind === 'manual' ? await post(`/api/analyst/reports/${f.reportId}/manual`, { change: f.change })
      : f.kind === 'planner' ? await post(`/api/agents/jobs/${f.jobId}/changes/${f.cid}/execute`, {})
      : f.kind === 'creative' ? await post(`/api/agents/jobs/${f.jobId}/retry-failed`)
      : await post(`/api/agents/jobs/${f.jobId}/retry-failed-texts`);
    setBusy('');
    setMsg(m => ({ ...m, [f.key]: d?.success ? '✅ בוצע' : `❌ ${errText(d?.error)}` }));
    load();
  };
  const hide = async (f: any) => {
    if (!window.confirm('להוריד מהרשימה? (לא ינסה שוב, ושום דבר לא משתנה במטא)')) return;
    await post('/api/activity/hide', { key: f.key });
    load();
  };
  const verify = async (ids: number[]) => {
    setVerifying(true);
    const d = await post('/api/meta-ads/changes/verify', { ids });
    setVerifying(false);
    if (!d?.success) { window.alert(d?.error || 'הבדיקה נכשלה'); return; }
    setVer(v => ({ ...v, ...Object.fromEntries((d.results || []).map((r: any) => [r.id, r])) }));
  };
  const reapply = async (c: any) => {
    if (!window.confirm(`לבצע שוב במטא: "${c.title}" על ${c.object_name || c.object_id}?`)) return;
    setBusy(`r${c.id}`);
    const d = await post(`/api/meta-ads/changes/${c.id}/reapply`);
    setBusy('');
    window.alert(d?.already ? '✔️ השינוי כבר נמצא במטא - לא היה צריך לבצע שוב' : d?.success ? '✅ בוצע שוב ונבדק במטא - השינוי שם' : `❌ לא הצליח: ${errText(d?.error)}`);
    setVer(v => { const n = { ...v }; delete n[c.id]; return n; });
    load();
  };
  const canReapply = (c: any) => !['replace_creative', 'create_ad', 'create_campaign', 'delete'].includes(c.action) && !String(c.action).startsWith('undo:') && !c.undone_at;
  const hideChanges = async (ids: number[], ask: string) => {
    if (!window.confirm(ask)) return;
    await post('/api/activity/hide', { keys: ids.map(id => `chg:${id}`) });
    load();
  };
  const undo = async (c: any) => {
    // a swap of an ad's creative: undoing it also undoes the swaps of that ad after it (back to how it was before)
    const later = c.action === 'replace_creative' ? (data?.changes || []).filter(x => x.action === 'replace_creative' && x.object_id === c.object_id && x.status === 'done' && !x.undone_at && !x.undo_of && new Date(x.done_at).getTime() >= new Date(c.done_at).getTime()).length : 1;
    if (!window.confirm(later > 1 ? `להחזיר את המודעה "${c.object_name}" למה שהייתה לפני השינוי הזה? זה מבטל ${later} החלפות שנעשו בה מאז (התמונות / הכרטיסים שנוספו יוסרו). המודעה חוזרת לבדיקה קצרה של מטא.` : `לבטל את השינוי "${c.title}"? הערך הקודם ייכתב חזרה במטא.`)) return;
    setBusy(`u${c.id}`);
    const d = await post(`/api/meta-ads/changes/${c.id}/undo`);
    setBusy('');
    if (!d?.success) window.alert(d?.error || 'הביטול נכשל');
    load();
  };

  if (!data) return err ? <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{err}</p> : <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען את השינויים…</p>;
  const shown = data.changes.filter(c => filter === 'all' || (filter === 'failed' ? c.status !== 'done' : c.status === 'done'));
  const groups: { items: any[] }[] = [];
  for (const c of shown) {
    const g = groups[groups.length - 1], last = g?.items[g.items.length - 1];
    const same = last && last.object_id === c.object_id && last.action === c.action && last.status === c.status && !!last.undone_at === !!c.undone_at && !last.undo_of && !c.undo_of
      && Math.abs(new Date(last.done_at).getTime() - new Date(c.done_at).getTime()) < 20 * 60000;
    if (same) g.items.push(c); else groups.push({ items: [c] });
  }
  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-gray-600">כל מה שבוצע או נוסה במטא ב-30 הימים האחרונים{campaignId ? ' בקמפיין הזה' : ', מכל המסכים'}.</p>
        <button onClick={load} className="text-blue-700 hover:underline flex items-center gap-1 whitespace-nowrap"><RefreshCw className="w-3.5 h-3.5" /> רענן</button>
      </div>

      {data.failures.length > 0 && (
        <div className="space-y-2">
          <b className="text-sm text-red-800">❌ לא בוצעו - אפשר לנסות שוב ({data.failures.length})</b>
          {data.failures.map(f => (
            <div key={f.key} className="rounded-xl border border-red-200 bg-red-50 p-2.5 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-600">
                <span className="bg-white rounded px-1.5 border">{KIND_HE[f.kind] || f.kind}</span>
                {f.campaignId && campaignName && !campaignId && <span className="truncate">{campaignName(f.campaignId)}</span>}
                {f.at && <span>{when(f.at)}</span>}
              </div>
              <div className="font-bold text-gray-800">{f.title}</div>
              {f.what && <div className="text-gray-600">{f.what}</div>}
              <div className="text-red-700">סיבה: {errText(f.error)}</div>
              {msg[f.key] && <div className={msg[f.key].startsWith('✅') ? 'text-green-700 font-bold' : 'text-red-700 font-bold'}>{msg[f.key]}</div>}
              <div className="flex flex-wrap gap-2">
                <button onClick={() => retry(f)} disabled={!!busy} className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50 flex items-center gap-1">
                  {busy === f.key && <Loader2 className="w-3.5 h-3.5 animate-spin" />}🔁 נסה שוב
                </button>
                <button onClick={() => hide(f)} disabled={!!busy} className="border border-gray-300 bg-white text-gray-700 rounded-lg px-3 py-1.5 hover:bg-gray-50">✖️ לא לנסות שוב</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <b className="text-sm text-gray-800 ml-1">📜 כל השינויים ({data.changes.length})</b>
          {([['all', 'הכל'], ['done', '✅ בוצעו'], ['failed', '❌ נכשלו']] as const).map(([id, l]) => (
            <button key={id} onClick={() => setFilter(id)} className={`rounded-full px-2.5 py-0.5 border ${filter === id ? 'bg-gray-800 text-white border-gray-800' : 'bg-white border-gray-300 text-gray-700'}`}>{l}</button>
          ))}
        </div>
        {data.changes.some(c => c.status !== 'done') && (
          <button onClick={() => hideChanges(data.changes.filter(c => c.status !== 'done').map(c => c.id), `להסיר מהרשימה את כל הניסיונות שלא בוצעו (${data.changes.filter(c => c.status !== 'done').length})? רק מהמסך - שום דבר לא משתנה במטא.`)} className="text-gray-600 hover:underline">✖️ הסר מהרשימה את כל מה שלא בוצע</button>
        )}
        {data.changes.some(c => c.status === 'done' && !c.undone_at) && (
          <button onClick={() => verify(data.changes.filter(c => c.status === 'done' && !c.undone_at).slice(0, 30).map(c => c.id))} disabled={verifying} className="bg-white border-2 border-gray-700 text-gray-800 font-bold rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1">
            {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}🔍 בדוק במטא שהשינויים באמת שם
          </button>
        )}
        <p className="text-gray-500">שינויים שבוצעו נשארים כאן 30 יום (כדי שתמיד אפשר לראות ולבטל). ניסיון שלא בוצע נשאר עד שמסירים אותו או שהוא מצליח בניסיון חוזר.</p>
        {!groups.length && <p className="text-gray-500">אין שינויים להצגה.</p>}
        {groups.map(g => {
          const c = g.items[0], oldest = g.items[g.items.length - 1];
          const n = g.items.length;
          const ok = c.status === 'done';
          const undone = !!c.undone_at;
          const canUndo = ok && !undone && !c.undo_of && c.action !== 'delete';
          return (
            <div key={c.id} className={`rounded-xl border p-2.5 space-y-1 ${undone ? 'opacity-60 border-gray-200' : ok ? 'border-green-200 bg-green-50/50' : 'border-red-200 bg-red-50/50'}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`font-bold rounded px-1.5 ${undone ? 'bg-gray-200 text-gray-700' : ok ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>{undone ? '↩️ בוטל' : c.undo_of ? '↩️ ביטול' : ok ? '✅ בוצע' : '❌ לא בוצע'}{n > 1 ? ` ×${n}` : ''}</span>
                <span className="font-bold text-gray-800">{c.title}</span>
              </div>
              <div className="text-gray-600">{OBJ_HE[c.object_type] || c.object_type}: {c.object_name || c.object_id}{describe(c, currency) ? ` · ${describe(c, currency)}` : ''}{!campaignId && campaignName && c.campaign_id ? ` · ${campaignName(c.campaign_id)}` : ''}</div>
              {!ok && (
                <div className="space-y-0.5">
                  {c.error && <div className="text-red-700">למה: {errText(c.error)}</div>}
                  <div className="text-gray-700 bg-white/70 rounded px-1.5 py-1">ℹ️ {n > 1 ? `${n} הניסיונות האלה` : 'הניסיון הזה'} לא שינ{n > 1 ? 'ו' : 'ה'} שום דבר במטא - אין מה לבטל.{c.action === 'replace_creative' ? ' החלפת תמונה לא מבצעים שוב מכאן (היא הייתה מוסיפה שוב את אותו כרטיס) - תמונות מצרפים מחדש מסוכן הקריאייטיב.' : ''}</div>
                  {canReapply(c) && c.status === 'failed' && <button onClick={() => reapply(c)} disabled={!!busy} className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50">{busy === `r${c.id}` ? 'מבצע…' : '🔁 נסה שוב'}</button>}
                </div>
              )}
              {ok && !undone && (() => {
                const v = ver[c.id];
                if (!v || v.state === 'skip') return null;
                return v.state === 'ok' ? <div className="text-green-800 font-bold">✔️ נבדק במטא עכשיו - השינוי שם{v.text ? `: ${v.text}` : ''}</div>
                  : v.state === 'differs' ? <div className="space-y-1"><div className="text-amber-800 font-bold">⚠️ במטא עכשיו זה לא מה שנכתב: {v.text}. (אולי שונה ידנית במנהל המודעות, או שמטא שינתה בעצמה)</div>
                      {canReapply(c) && <button onClick={() => reapply(c)} disabled={!!busy} className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50">{busy === `r${c.id}` ? 'מבצע…' : '🔁 בצע שוב'}</button>}</div>
                  : <div className="text-red-700">לא הצלחתי לבדוק: {v.text}</div>;
              })()}
              <div className="flex flex-wrap items-center gap-2 text-gray-500">
                <span>{n > 1 ? `${when(oldest.done_at)}–${when(c.done_at).slice(-5)}` : when(c.done_at)} · {c.done_by}</span>
                {undone && <span>· בוטל {when(c.undone_at)}</span>}
              </div>
              {!ok && (
                <button onClick={() => hideChanges(g.items.map(x => x.id), `להסיר מהרשימה ${n > 1 ? `את ${n} הניסיונות` : 'את הניסיון'}? רק מהמסך הזה - שום דבר לא משתנה במטא.`)} disabled={!!busy} className="bg-white border border-gray-300 text-gray-700 rounded-lg px-3 py-1.5 hover:bg-gray-50">✖️ הסר מהרשימה</button>
              )}
              {canUndo && (
                <button onClick={() => undo(oldest)} disabled={!!busy} className="bg-white border-2 border-blue-600 text-blue-700 font-bold rounded-lg px-3 py-1.5 hover:bg-blue-50 disabled:opacity-50">
                  {busy === `u${oldest.id}` ? 'מבטל…' : c.action === 'replace_creative' ? `↩️ בטל ${n > 1 ? `את ${n} השינויים` : 'את השינוי'} - המודעה תחזור למה שהייתה` : '↩️ בטל את השינוי'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
