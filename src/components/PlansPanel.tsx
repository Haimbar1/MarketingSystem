// Plans / series: an intent + a schedule (period, weekdays, times). The AI writes the posts as drafts
// into the free slots; a person reviews them (calendar) and approves one by one or all at once.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DAYS, Plan, Platform, STATUS_COLOR, STATUS_LABEL, Schedule, Status } from './organicTypes';

const today = () => new Date().toISOString().slice(0, 10);
const blank = (): Plan => ({ id: '', name: '', intent: '', platforms: ['fb', 'ig'], counts: {}, schedule: { startDate: today(), endDate: new Date(Date.now() + 56 * 86400000).toISOString().slice(0, 10), weekdays: [0, 3], times: ['10:00'], count: 8 } });

export default function PlansPanel({ plans, onChanged, onShowPosts }: { plans: Plan[]; onChanged: () => void; onShowPosts: (p: { id: string; name: string }) => void }) {
  const [edit, setEdit] = useState<Plan | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const call = async (name: string, url: string, method: string, body?: any) => {
    setBusy(name); setMsg('');
    const d = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()).catch(() => null);
    setBusy(''); return d;
  };
  // Saves the plan (creating it when new) and returns its id, or null when it couldn't be saved.
  const save = async (): Promise<string | null> => {
    if (!edit) return null;
    const d = await call('save', edit.id ? `/api/organic/plans/${edit.id}` : '/api/organic/plans', edit.id ? 'PUT' : 'POST', edit);
    if (d?.success) { setEdit(d.plan); onChanged(); setMsg('✓ נשמר'); return d.plan.id; }
    setMsg(d?.error || 'השמירה נכשלה'); return null;
  };
  const generate = async () => {
    const id = await save(); if (!id) return;
    const d = await call('gen', `/api/organic/plans/${id}/generate`, 'POST', { count: edit.schedule.count });
    if (d?.success) { onChanged(); setMsg(`✓ נוצרו ${d.created} טיוטות - הן בלוח השנה, שם בודקים ומאשרים`); } else setMsg(d?.error || 'היצירה נכשלה');
  };
  const generateSmart = async () => {
    const id = await save(); if (!id) return;
    setMsg('⏳ כותב פוסטים לפי מבנה וו ← בעיה ← פתרון… זה לוקח עד דקה');
    const d = await call('smart', `/api/organic/plans/${id}/generate-smart`, 'POST', { count: edit.schedule.count });
    if (d?.success) { onChanged(); setMsg(`✓ נוצרו ${d.created} טיוטות עם תמונות מהספרייה - בלוח השנה בודקים, מחליפים תמונה אם צריך, ומאשרים${d.notes?.length ? ' · ' + d.notes.join(' · ') : ''}`); } else setMsg(d?.error || 'היצירה נכשלה');
  };
  const approveAll = async (p: Plan) => {
    const d = await call('appr' + p.id, `/api/organic/plans/${p.id}/approve-all`, 'POST');
    if (d?.success) { onChanged(); setMsg(`אושרו ${d.approved} פוסטים${d.skipped?.length ? ` · ${d.skipped.length} לא אושרו: ${d.skipped[0].reasons.join(', ')}` : ''}`); } else setMsg(d?.error || 'האישור נכשל');
  };
  const fillMedia = async (p: Plan) => {
    const d = await call('fill' + p.id, `/api/organic/plans/${p.id}/fill-media`, 'POST');
    if (d?.success) { onChanged(); setMsg(`✓ נוספו תמונות מהספרייה ל-${d.filled} טיוטות${d.left ? ` · ${d.left} סרטונים לא הושלמו (אין סרטון בספרייה לצרף אוטומטית)` : ''} - כעת אפשר לאשר`); } else setMsg(d?.error || 'ההשלמה נכשלה');
  };
  const del = async (p: Plan) => {
    if (!confirm(`למחוק את "${p.name}" ואת הטיוטות והפוסטים המתוזמנים שלה? פוסטים שכבר פורסמו נשארים.`)) return;
    const d = await call('del', `/api/organic/plans/${p.id}`, 'DELETE');
    if (d?.success) { setEdit(null); onChanged(); } else setMsg(d?.error || 'המחיקה נכשלה');
  };
  const sch = (patch: Partial<Schedule>) => edit && setEdit({ ...edit, schedule: { ...edit.schedule, ...patch } });

  return (
    <div className="space-y-3 text-sm">
      {!edit && <button onClick={() => { setEdit(blank()); setMsg(''); }} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2">＋ תוכנית / סדרה חדשה</button>}
      {msg && !edit && <p className="text-xs text-gray-700">{msg}</p>}

      {edit && (
        <div className="bg-white border rounded-xl p-3 space-y-3">
          <label className="block"><span className="font-bold text-gray-700">שם</span><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="למשל: חורף - בדיקות ראייה לילדים" className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
          <label className="block"><span className="font-bold text-gray-700">כוונת התוכנית</span>
            <textarea value={edit.intent} onChange={e => setEdit({ ...edit, intent: e.target.value })} rows={3} placeholder="מה רוצים להשיג בסדרה, למי היא פונה, אילו נושאים חוזרים, מה לא לומר…" className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
          <div className="flex gap-4 items-center"><span className="font-bold text-gray-700">פלטפורמות:</span>
            {(['fb', 'ig'] as Platform[]).map(p => <label key={p} className="flex items-center gap-1"><input type="checkbox" checked={edit.platforms.includes(p)} onChange={() => setEdit({ ...edit, platforms: edit.platforms.includes(p) ? edit.platforms.filter(x => x !== p) : [...edit.platforms, p] })} /> {p === 'fb' ? 'פייסבוק' : 'אינסטגרם'}</label>)}</div>
          <div className="flex flex-wrap gap-3 items-center">
            <label>מתאריך <input type="date" value={edit.schedule.startDate || ''} onChange={e => sch({ startDate: e.target.value })} className="border rounded-lg px-2 py-1" /></label>
            <label>עד <input type="date" value={edit.schedule.endDate || ''} onChange={e => sch({ endDate: e.target.value })} className="border rounded-lg px-2 py-1" /></label>
            <label>מספר פוסטים <input type="number" min={1} max={12} value={edit.schedule.count || 8} onChange={e => sch({ count: Number(e.target.value) })} className="border rounded-lg px-2 py-1 w-16" /></label>
          </div>
          <div className="flex flex-wrap gap-1 items-center"><span className="font-bold text-gray-700 ml-2">ימים:</span>
            <button onClick={() => sch({ weekdays: [0, 1, 2, 3, 4, 5, 6] })} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 font-bold">כל הימים</button>
            {DAYS.map((d, i) => { const on = edit.schedule.weekdays?.includes(i); return <button key={i} onClick={() => sch({ weekdays: on ? edit.schedule.weekdays!.filter(x => x !== i) : [...(edit.schedule.weekdays || []), i] })} className={`w-8 h-8 rounded-full font-bold ${on ? 'bg-[#075E54] text-white' : 'bg-gray-100'}`}>{d}</button>; })}</div>
          <div className="flex flex-wrap gap-2 items-center"><span className="font-bold text-gray-700">שעות (שעון ישראל):</span>
            {(edit.schedule.times || []).map((t, i) => <span key={i} className="flex items-center gap-1"><input type="time" value={t} onChange={e => sch({ times: edit.schedule.times!.map((x, j) => j === i ? e.target.value : x) })} className="border rounded-lg px-2 py-1" dir="ltr" />
              <button onClick={() => sch({ times: edit.schedule.times!.filter((_, j) => j !== i) })} className="text-red-600">×</button></span>)}
            {(edit.schedule.times || []).length < 4 && <button onClick={() => sch({ times: [...(edit.schedule.times || []), '18:00'] })} className="text-xs px-2 py-1 rounded-full bg-gray-100">+ שעה</button>}</div>
          <div className="flex flex-wrap gap-2 items-center">
            <button onClick={() => save()} disabled={!!busy} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2">{busy === 'save' ? 'שומר…' : 'שמירה'}</button>
            <button onClick={generate} disabled={!!busy} className="bg-amber-500 text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center gap-1">{busy === 'gen' && <Loader2 className="w-4 h-4 animate-spin" />}✨ צור פוסטים (טיוטות)</button>
            <button onClick={generateSmart} disabled={!!busy} className="bg-purple-600 text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center gap-1" title="פוסט שונה לכל מועד, עם תמונות / סרטונים מהספרייה, פורמטים מתחלפים, וו-בעיה-פתרון וקישורי יצירת קשר">{busy === 'smart' && <Loader2 className="w-4 h-4 animate-spin" />}🎯 פוסט שונה לכל יום, מהספרייה</button>
            {edit.id && <button onClick={() => del(edit)} className="text-red-600 font-bold px-2">מחק תוכנית</button>}
            <button onClick={() => { setEdit(null); setMsg(''); }} className="text-gray-600 px-2 mr-auto">סגירה</button>
          </div>
          <p className="text-xs text-gray-500">"🎯 פוסט שונה לכל יום" בוחר תמונות וסרטונים מהספרייה (הפחות בשימוש קודם), מחליף פורמט (תמונה / ריל / קרוסלה), וכותב כל פוסט כוו ← בעיה ← פתרון עם פרטי יצירת הקשר מ"🎨 מותג". הפוסטים נוצרים כטיוטות בלבד, במועדים הפנויים לפי הימים והשעות. כל פוסט מתפרסם רק אחרי שמאשרים אותו.</p>
          {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}</p>}
        </div>
      )}

      {plans.map(p => (
        <div key={p.id} className="bg-white border rounded-xl p-3 flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1"><div className="font-bold truncate">{p.name}</div>
            <div className="text-xs text-gray-500 truncate">{p.intent}</div>
            <div className="flex gap-2 mt-1">{(Object.keys(p.counts) as Status[]).map(s => <span key={s} className="text-xs flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: STATUS_COLOR[s] }} />{STATUS_LABEL[s]} {p.counts[s]}</span>)}</div></div>
          <button onClick={() => { setEdit(p); setMsg(''); }} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold">עריכה</button>
          <button onClick={() => onShowPosts({ id: p.id, name: p.name })} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold">📃 הצג את הפוסטים</button>
          {(p.counts.draft || 0) > 0 && <button onClick={() => fillMedia(p)} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-purple-100 text-purple-800 font-bold">🖼️ השלם תמונות מהספרייה</button>}
          {(p.counts.draft || 0) > 0 && <button onClick={() => approveAll(p)} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-[#075E54] text-white font-bold">אשר את כל הטיוטות ({p.counts.draft})</button>}
        </div>
      ))}
      {!plans.length && !edit && <p className="text-gray-500">עוד אין תוכניות. תוכנית היא סדרה עם כוונה ולוח זמנים - ה-AI כותב את הפוסטים, ואתם מאשרים.</p>}
    </div>
  );
}
