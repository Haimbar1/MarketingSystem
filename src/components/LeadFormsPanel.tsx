// 📋 The Page's lead forms (Haim, 2026-12-20): the forms of this business's Page (status, leads, questions,
// archive / reactivate) and the forms of the person's other businesses, to copy here — only the ones ticked
// ("one or several, never all at once": nothing is ticked to start and there is no "select all").
// Server: server/leadForms.ts.
import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import FormCopyEditor, { AttachForm, SwapForm, he, type FormAd, type Risk } from './FormCopyEditor';

type Form = { id: string; name: string; status: string; locale?: string; created?: string; leads?: number | null; questions: string[]; ads?: FormAd[]; lastLead?: string | null; risks?: Risk[] };
const DAY = 86400000;
const recent = (f: Form) => !!f.lastLead && Date.now() - new Date(f.lastLead).getTime() < 30 * DAY;

export default function LeadFormsPanel({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<{ pageId?: string; forms: Form[]; ads?: FormAd[]; usageError?: string; error?: string; others: { tenantId: string; name: string; forms: Form[]; error?: string }[] } | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({}); // formId → source business
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<string[]>([]);

  // tidying (Haim, 2026-12-25 — "I have millions of forms, all active, I don't know which one works"): what no ad
  // uses and got no lead in 30 days is ticked to start, everything else only by the person
  const [toArchive, setToArchive] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [edit, setEdit] = useState<Form | null>(null);
  const [attach, setAttach] = useState('');
  const [note, setNote] = useState('');
  const [toDelete, setToDelete] = useState<string[]>([]);
  const load = (quiet = false) => {
    if (!quiet) setData(null);
    fetch('/api/lead-forms?others=1').then(r => r.json()).then(d => { if (d?.success) { setData(d); if (!quiet) setToArchive(d.usageError ? [] : (d.forms as Form[]).filter(f => f.status === 'ACTIVE' && !f.ads?.length && f.lastLead !== undefined && !recent(f) && !(f.created && Date.now() - new Date(f.created).getTime() < 30 * DAY)).map(f => f.id)); } else setError(d?.error || 'לא הצלחנו לקרוא את הטפסים'); }).catch(() => setError('שגיאת רשת'));
  };
  useEffect(() => { load(); }, []);

  const toggle = (id: string, tenant: string) => setPicked(p => { const n = { ...p }; if (n[id]) delete n[id]; else n[id] = tenant; return n; });
  const names = new Set((data?.forms || []).filter(f => f.status === 'ACTIVE').map(f => f.name.trim()));

  const copyPicked = async () => {
    const ids = Object.keys(picked);
    if (!ids.length) return;
    if (!window.confirm(`להעתיק ${ids.length === 1 ? 'טופס אחד' : `${ids.length} טפסים`} לדף של העסק?`)) return;
    setLog([]); setError('');
    const all = (data?.others || []).flatMap(o => o.forms);
    let privacy = ''; // asked once, used for the rest
    for (const [i, id] of ids.entries()) {
      const f = all.find(x => x.id === id);
      setBusy(`מעתיק ${i + 1} מתוך ${ids.length}…`);
      const send = (privacyUrl = '') => fetch('/api/lead-forms/copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ formId: id, sourceTenant: picked[id], privacyUrl }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
      let d = await send(privacy);
      if (!d?.success && d?.needPrivacy) {
        const u = window.prompt(`לטופס "${f?.name || id}" לא נמצא קישור למדיניות פרטיות. הדביקו קישור למדיניות הפרטיות של העסק (https://...):`, privacy);
        if (u && u.trim()) { privacy = u.trim(); d = await send(privacy); }
      }
      setLog(l => [...l, d?.success ? `✅ "${f?.name || id}" הועתק${d.notes?.length ? ` — ${d.notes.join(' · ')}` : ''}` : `❌ "${f?.name || id}": ${d?.error || 'נכשל'}`]);
    }
    setBusy(''); setPicked({}); load();
  };
  const reactivate = async (f: Form) => {
    setBusy(f.id);
    const d = await fetch(`/api/lead-forms/${f.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'ACTIVE' }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy('');
    if (d?.success) load(); else setError(d?.error || 'השינוי נכשל');
  };
  const archive = async () => {
    const ids = toArchive, all = data?.forms || [];
    const paused = all.filter(f => ids.includes(f.id) && f.ads?.length);
    if (!window.confirm(`להעביר לארכיון ${ids.length === 1 ? 'טופס אחד' : `${ids.length} טפסים`}?${paused.length ? `\n\nשימו לב: ${paused.length === 1 ? 'אחד מהם מחובר' : `${paused.length} מהם מחוברים`} למודעה מושהית. אם תפעילו אותה, היא לא תוכל לקבל לידים.` : ''}\n\nאפשר להחזיר טופס מהארכיון בכל רגע.`)) return;
    setError(''); setNote(''); setLog([]);
    let done = 0; const bad: string[] = [];
    for (let i = 0; i < ids.length; i += 25) {
      setBusy(`מעביר לארכיון… ${done} מתוך ${ids.length}`);
      const d = await fetch('/api/lead-forms/archive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 25) }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
      if (!d?.success) { bad.push(d?.error || 'נכשל'); break; }
      for (const r of d.results) if (r.ok) done++; else bad.push(`"${r.name || r.id}": ${r.error}`);
    }
    setBusy(''); setNote(done ? `✓ ${done === 1 ? 'טופס אחד עבר' : `${done} טפסים עברו`} לארכיון` : ''); setError(bad.join('\n')); load();
  };

  // for good (Haim, 2026-12-25 — "can I delete the whole archive?"): nothing is ticked to start
  const removeForGood = async () => {
    const list = (data?.forms || []).filter(f => toDelete.includes(f.id));
    const leads = list.reduce((s, f) => s + (f.leads || 0), 0);
    if (!list.length || !window.confirm(`למחוק לצמיתות ${list.length === 1 ? `את הטופס "${list[0].name}"` : `${list.length} טפסים`}?\n\nאי אפשר לשחזר.${leads ? ` התקבלו בהם ${leads} לידים: מה שכבר ב-CRM נשאר שם, אבל לא תוכלו להוריד אותם שוב ממטא.` : ''}`)) return;
    setError(''); setNote('');
    let done = 0; const bad: string[] = [];
    for (let i = 0; i < list.length; i += 25) {
      setBusy(`מוחק… ${done} מתוך ${list.length}`);
      const d = await fetch('/api/lead-forms/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: list.slice(i, i + 25).map(f => f.id) }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
      if (!d?.success) { bad.push(d?.error || 'נכשל'); break; }
      for (const r of d.results) if (r.ok) done++; else bad.push(`"${r.name || r.id}": ${r.error}`);
      if (d.refused) { bad.unshift('מטא לא הסכימה למחוק, אז עצרנו. טופס בארכיון לא מזיק: אף מודעה לא משתמשת בו והוא לא מקבל לידים.'); break; }
    }
    setBusy(''); setToDelete([]); setNote(done ? `✓ ${done === 1 ? 'טופס אחד נמחק' : `${done} טפסים נמחקו`}` : ''); setError(bad.join('\n')); load();
  };

  const ICON = { bad: '🔴', warn: '🟠', ok: '✅', unknown: '❔' };
  const COLOR = { bad: 'text-red-800 font-bold', warn: 'text-amber-800', ok: 'text-green-800', unknown: 'text-gray-600' };
  const row = (f: Form, right: React.ReactNode, extra?: React.ReactNode) => (
    <div key={f.id} className="flex items-start gap-2 border border-gray-200 rounded-lg p-2 bg-white">
      {right}
      <div className="min-w-0 flex-1">
        <div className="font-bold text-gray-800 truncate">{f.name}</div>
        <div className="text-[11px] text-gray-500">
          {f.status === 'ACTIVE' ? '🟢 פעיל' : f.status === 'ARCHIVED' ? '📦 בארכיון' : f.status}
          {f.leads != null && <> · {f.leads} לידים</>}
          {f.status === 'ACTIVE' && f.lastLead && <> · <b className={recent(f) ? 'text-green-700' : ''}>ליד אחרון {new Date(f.lastLead).toLocaleDateString('he-IL')}</b></>}
          {f.created && <> · נוצר {new Date(f.created).toLocaleDateString('he-IL')}</>}
        </div>
        {f.questions.length > 0 && <div className="text-[11px] text-gray-500 truncate">שאלות: {f.questions.map(he).join(' · ')}</div>}
        {f.status !== 'ACTIVE' && (f.ads || []).map(a => <div key={a.id} className="text-[11px] text-sky-800">{a.running ? '🟢 רצה' : '⏸️ לא רצה'}: {a.name} · קמפיין: {a.campaign}</div>)}
        {f.status === 'ACTIVE' && !!f.risks?.length && <div className="mt-1 space-y-0.5">{f.risks.map(r => <div key={r.id} className={`text-[11px] ${COLOR[r.level]}`}>{ICON[r.level]} {r.text}</div>)}</div>}
        {extra}
      </div>
    </div>
  );

  return (
    <div dir="rtl" className="p-3 border-b border-gray-100 bg-gray-50 space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <h4 className="font-bold text-gray-800">📋 טפסי לידים של הדף</h4>
        <button onClick={onClose} className="p-1 rounded hover:bg-gray-200"><X className="w-4 h-4" /></button>
      </div>
      {error && <p className="text-xs text-red-700 bg-red-50 rounded-lg p-2 whitespace-pre-wrap">{error}</p>}
      {!data ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <>
          <div className="space-y-1.5">
            {data.error && <p className="text-xs text-red-700">{data.error}</p>}
            {!data.forms.length && !data.error && <p className="text-xs text-amber-800 bg-amber-50 rounded-lg p-2">בדף של העסק עדיין אין טפסי לידים.</p>}
            {(() => { // the answer first: is what runs now all right
              const live = data.forms.filter(f => f.status === 'ACTIVE' && f.ads?.some(a => a.running));
              if (!live.length) return null;
              const all = live.flatMap(f => (f.risks || []).map(r => ({ ...r, form: f.name })));
              const bad = all.filter(r => r.level === 'bad'), rest = all.filter(r => r.level === 'warn' || r.level === 'unknown');
              if (live.some(f => !f.risks?.length)) return <p className="text-xs text-amber-900 bg-amber-50 rounded-lg p-2">❔ מטא לא החזירה את ההגדרות של הטופס שרץ עכשיו. בדקו אותו בספריית הטפסים.</p>;
              return <div className={`text-xs rounded-lg p-2 ${bad.length ? 'bg-red-50 text-red-900' : rest.length ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900'}`}>
                <b>{bad.length ? '🔴 יש בעיה בטופס שרץ עכשיו' : rest.length ? '🟠 הטופס שרץ עכשיו - יש מה לבדוק' : '✅ הטופס שרץ עכשיו תקין: בלי אימות SMS ובלי מסכים מיותרים'}</b>
                {[...bad, ...rest].map((r, i) => <div key={i}>"{r.form}": {r.text}</div>)}
                {(bad.length > 0 || rest.length > 0) && <div className="mt-1">לתיקון: "✏️ ערוך" על הטופס, ואז לחבר את החדש למודעה.</div>}
              </div>;
            })()}
            {data.pageId && <a href={`https://business.facebook.com/latest/instant_forms?asset_id=${data.pageId}`} target="_blank" rel="noreferrer" className="inline-block text-[11px] underline text-sky-700">↗ ספריית הטפסים במטא</a>}
            {data.usageError && <p className="text-xs text-amber-900 bg-amber-50 rounded-lg p-2">לא הצלחנו לבדוק באילו טפסים המודעות משתמשות ({data.usageError}), אז לא סימנו כלום לארכיון. נסו שוב בעוד כמה דקות.</p>}
            {note && <p className="text-xs font-bold text-green-800 bg-green-50 rounded-lg p-2">{note}</p>}
            {edit && <FormCopyEditor key={edit.id} form={edit} ads={data.ads || []} forms={data.forms} onCreated={() => load(true)} onClose={() => setEdit(null)} onDone={t => { setEdit(null); setNote(t); load(); }} />}
            {!data.usageError && ([
              ['🟢 בשימוש עכשיו', 'מודעה שרצה פותחת את הטופס הזה, לכן אי אפשר להעביר אותו לארכיון.', (f: Form) => !!f.ads?.some(a => a.running)],
              ['⏸️ מחובר למודעה שלא רצה', 'יידרש אם תפעילו את המודעה.', (f: Form) => !!f.ads?.length && !f.ads.some(a => a.running)],
              ['⚪ לא מחובר לאף מודעה', 'מה שלא קיבל ליד ב-30 הימים האחרונים כבר מסומן לארכיון (חוץ מטופס חדש).', (f: Form) => !f.ads?.length],
            ] as [string, string, (f: Form) => boolean][]).map(([title, sub, is], gi) => {
              const list = data.forms.filter(f => f.status === 'ACTIVE' && is(f));
              if (!list.length) return null;
              const ids = list.map(f => f.id);
              return (
                <div key={title} className="space-y-1.5 pt-2">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <b className="text-gray-800">{title} ({list.length})</b>
                    <span className="text-[11px] text-gray-500">{sub}</span>
                    {gi === 2 && <button disabled={!!busy} onClick={() => setToArchive(v => (ids.every(i => v.includes(i)) ? v.filter(i => !ids.includes(i)) : [...new Set([...v, ...ids])]))} className="text-[11px] underline text-sky-700">{ids.every(i => toArchive.includes(i)) ? 'נקה סימון' : 'סמן הכל'}</button>}
                  </div>
                  {list.map(f => row(f, gi === 0 ? <span className="text-xs">🔒</span> : (
                    <input type="checkbox" className="mt-1" title="לארכיון" checked={toArchive.includes(f.id)} disabled={!!busy} onChange={() => setToArchive(v => (v.includes(f.id) ? v.filter(i => i !== f.id) : [...v, f.id]))} />
                  ), (
                    <div className="pt-1 space-y-1.5">
                      {(f.ads || []).map(a => <SwapForm key={a.id} ad={a} now={f.id} forms={data.forms.filter(x => x.status === 'ACTIVE')} onDone={name => { setNote(`✓ בדקנו במטא: המודעה "${a.name}" פותחת עכשיו את הטופס "${name}"`); load(); }} />)}
                      {f.lastLead && !f.ads?.length && recent(f) && <p className="text-[11px] text-amber-900 bg-amber-50 rounded p-1">⚠️ קיבל ליד לאחרונה בלי מודעה בחשבון הזה - אולי משתמשים בו במקום אחר. בדקו לפני שמעבירים לארכיון.</p>}
                      <div className="flex flex-wrap gap-1.5">
                        <button disabled={!!busy} onClick={() => { setNote(''); setEdit(f); }} className="text-[11px] font-bold border border-purple-300 text-purple-800 rounded px-2 py-0.5 hover:bg-purple-50">✏️ ערוך</button>
                        {(data.ads || []).length > (f.ads || []).length && <button disabled={!!busy} onClick={() => setAttach(attach === f.id ? '' : f.id)} className="text-[11px] border border-gray-300 rounded px-2 py-0.5 hover:bg-gray-50">{attach === f.id ? 'סגור' : f.ads?.length ? '➕ חבר למודעה נוספת' : '🔗 חבר למודעה'}</button>}
                      </div>
                      {attach === f.id && <AttachForm warn={f.risks?.find(r => r.level === 'bad')?.text} form={f} ads={data.ads || []} forms={data.forms} onDone={() => { setAttach(''); setNote(`✓ בדקנו במטא: הטופס "${f.name}" מחובר למודעה`); load(); }} />}
                    </div>
                  )))}
                </div>
              );
            })}
            {data.usageError && data.forms.filter(f => f.status === 'ACTIVE').map(f => row(f, null))}
            {!data.usageError && !edit && toArchive.length > 0 && (
              <button onClick={archive} disabled={!toArchive.length || !!busy} className="sticky bottom-2 bg-gray-800 hover:bg-gray-900 text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50">
                {busy && !/^\d+$/.test(busy) ? busy : `📦 העבר לארכיון ${toArchive.length === 1 ? 'טופס אחד שסומן' : `${toArchive.length} טפסים שסומנו`}`}
              </button>
            )}
            {data.forms.some(f => f.status !== 'ACTIVE') && (
              <div className="space-y-1.5 pt-1">
                <button onClick={() => setShowArchived(v => !v)} className="text-xs underline text-gray-600">{showArchived ? 'הסתר ארכיון' : `📦 בארכיון (${data.forms.filter(f => f.status !== 'ACTIVE').length})`}</button>
{showArchived && (() => {
                  const list = data.forms.filter(f => f.status !== 'ACTIVE');
                  const can = data.usageError ? [] : list.filter(f => f.status === 'ARCHIVED' && !f.ads?.length).map(f => f.id);
                  return <>
                    <p className="text-[11px] text-gray-500">טופס בארכיון לא מקבל לידים ולא מזיק לשום קמפיין.</p>
                    {can.length > 0 && <div className="flex flex-wrap items-center gap-2">
                      <button disabled={!!busy} onClick={() => setToDelete(toDelete.length === can.length ? [] : can)} className="text-[11px] underline text-sky-700">{toDelete.length === can.length ? 'נקה סימון' : 'סמן הכל'}</button>
                      <button disabled={!!busy || !toDelete.length} onClick={removeForGood} className="text-xs font-bold border border-red-300 text-red-700 rounded-lg px-2 py-1 disabled:opacity-40">{busy.startsWith('מוחק') ? busy : `🗑️ מחק לצמיתות (${toDelete.length})`}</button>
                    </div>}
                    {list.map(f => row(f, <div className="flex flex-col items-center gap-1">
                      {can.includes(f.id) && <input type="checkbox" title="למחיקה" checked={toDelete.includes(f.id)} disabled={!!busy} onChange={() => setToDelete(v => (v.includes(f.id) ? v.filter(i => i !== f.id) : [...v, f.id]))} />}
                      <button onClick={() => reactivate(f)} disabled={!!busy} className="text-[11px] border border-gray-300 rounded px-1.5 py-0.5 whitespace-nowrap disabled:opacity-50">{busy === f.id ? '…' : '♻️ להחזיר'}</button>
                    </div>))}
                  </>;
                })()}
              </div>
            )}
          </div>

          {data.others.length > 0 && (
            <div className="space-y-1.5 border-t border-gray-200 pt-3">
              <div className="font-bold text-gray-800">להעתיק מעסק אחר</div>
              <p className="text-[11px] text-gray-500">סמנו את הטפסים שרוצים להעתיק לדף של העסק הזה (אחד או כמה). הטופס מועתק עם אותו שם, אותן שאלות ואותה מדיניות פרטיות.</p>
              {data.others.map(o => (
                <div key={o.tenantId} className="space-y-1">
                  <div className="text-xs font-bold text-gray-600">{o.name}</div>
                  {o.error && <p className="text-[11px] text-red-700">{o.error}</p>}
                  {!o.forms.length && !o.error && <p className="text-[11px] text-gray-500">אין טפסים פעילים.</p>}
                  {o.forms.map(f => row(f, (
                    <input type="checkbox" className="mt-1" checked={!!picked[f.id]} disabled={!!busy} onChange={() => toggle(f.id, o.tenantId)} />
                  )))}
                </div>
              ))}
              {Object.keys(picked).some(id => names.has(((data.others.flatMap(o => o.forms).find(f => f.id === id)?.name) || '').trim())) && (
                <p className="text-[11px] text-amber-800">⚠️ בדף כבר יש טופס פעיל באותו שם לחלק ממה שסימנתם - ההעתקה תיצור עוד אחד.</p>
              )}
              <button onClick={copyPicked} disabled={!Object.keys(picked).length || !!busy} className="bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50">
                {busy && !/^\d+$/.test(busy) ? busy : `📋 העתק ${Object.keys(picked).length || ''} ${Object.keys(picked).length === 1 ? 'טופס' : 'טפסים'} שסומנו`}
              </button>
            </div>
          )}
          {log.length > 0 && <div className="text-xs space-y-0.5">{log.map((l, i) => <div key={i}>{l}</div>)}</div>}
        </>
      )}
    </div>
  );
}
