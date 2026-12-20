// 📋 The Page's lead forms (Haim, 2026-12-20): the forms of this business's Page (status, leads, questions,
// archive / reactivate) and the forms of the person's other businesses, to copy here — only the ones ticked
// ("one or several, never all at once": nothing is ticked to start and there is no "select all").
// Server: server/leadForms.ts.
import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

type Form = { id: string; name: string; status: string; locale?: string; created?: string; leads?: number | null; questions: string[] };

export default function LeadFormsPanel({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<{ forms: Form[]; error?: string; others: { tenantId: string; name: string; forms: Form[]; error?: string }[] } | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({}); // formId → source business
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<string[]>([]);

  const load = () => {
    setData(null);
    fetch('/api/lead-forms?others=1').then(r => r.json()).then(d => { if (d?.success) setData(d); else setError(d?.error || 'לא הצלחנו לקרוא את הטפסים'); }).catch(() => setError('שגיאת רשת'));
  };
  useEffect(load, []);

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
  const setStatus = async (f: Form, status: 'ACTIVE' | 'ARCHIVED') => {
    if (status === 'ARCHIVED' && !window.confirm(`להעביר לארכיון את "${f.name}"? מודעות שמשתמשות בו יפסיקו לקבל לידים.`)) return;
    setBusy(f.id);
    const d = await fetch(`/api/lead-forms/${f.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy('');
    if (d?.success) load(); else setError(d?.error || 'השינוי נכשל');
  };

  const row = (f: Form, right: React.ReactNode) => (
    <div key={f.id} className="flex items-start gap-2 border border-gray-200 rounded-lg p-2 bg-white">
      {right}
      <div className="min-w-0 flex-1">
        <div className="font-bold text-gray-800 truncate">{f.name}</div>
        <div className="text-[11px] text-gray-500">
          {f.status === 'ACTIVE' ? '🟢 פעיל' : f.status === 'ARCHIVED' ? '📦 בארכיון' : f.status}
          {f.leads != null && <> · {f.leads} לידים</>}
          {f.created && <> · נוצר {new Date(f.created).toLocaleDateString('he-IL')}</>}
        </div>
        {f.questions.length > 0 && <div className="text-[11px] text-gray-500 truncate">שאלות: {f.questions.join(' · ')}</div>}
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
            {data.forms.map(f => row(f, (
              <button onClick={() => setStatus(f, f.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE')} disabled={!!busy} className="text-[11px] border border-gray-300 rounded px-1.5 py-0.5 hover:bg-gray-50 whitespace-nowrap disabled:opacity-50">
                {busy === f.id ? '…' : f.status === 'ACTIVE' ? '📦 לארכיון' : '♻️ להפעיל'}
              </button>
            )))}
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
