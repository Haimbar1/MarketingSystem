// 💬 שאל את האנליסט (Haim, 2026-12-12 — "a place to talk to it: ask questions and ask for changes —
// e.g. 'ad set' isn't clear to me"). Plain-Hebrew answers from the report's data (server/analyst.ts,
// /api/analyst/reports/:id/chat); a change it prepares is a card with "✅ בצע" = the manual change route
// (same checks, logged in mk_changes, so it shows in "שינויים" and can be undone there).
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Send } from 'lucide-react';

const STARTERS = [
  'מה זה סט מודעות, ומה ההבדל בינו לבין קמפיין ומודעה?',
  'מה הכי חשוב לשפר השבוע, במילים פשוטות?',
  'איזו מודעה מביאה הכי הרבה תורים ובכמה?',
  'למה העלות לתור עלתה?',
  'מה שינינו לאחרונה ואיך זה השפיע?',
];
const ACTION_HE: Record<string, string> = {
  pause_campaign: '⏸️ השהיית קמפיין', activate_campaign: '▶️ הפעלת קמפיין', pause_adset: '⏸️ השהיית סט', activate_adset: '▶️ הפעלת סט',
  pause_ad: '⏸️ השהיית מודעה', activate_ad: '▶️ הפעלת מודעה', set_adset_daily_budget: '💰 תקציב יומי לסט', set_campaign_daily_budget: '💰 תקציב יומי לקמפיין',
  set_adset_age: '🎂 טווח גיל', set_adset_genders: '🚻 מגדר', set_adset_places: '📍 מקומות', set_adset_advantage_audience: '🎯 הרחבת קהל Advantage+',
  remove_audience_network: '📵 הורדת Audience Network', apply_value_rule_set: '⚖️ כללי ערך',
};

function paramsText(c: any, cur: string) {
  const p = c.params || {};
  if (p.dailyBudget) return `${p.dailyBudget} ${cur}`;
  if (p.ageMin || p.ageMax) return `גיל ${p.ageMin || 18}–${p.ageMax || 65}`;
  if (p.genders) return p.genders === 'all' ? 'כולם' : p.genders === 'female' ? 'נשים' : 'גברים';
  if (p.places) return p.places.map((x: any) => `${x.name}${x.radiusKm ? ` (${x.radiusKm} ק"מ)` : ''}`).join(', ');
  if (c.action === 'set_adset_advantage_audience') return p.enabled ? 'להפעיל' : 'לכבות';
  return '';
}

export default function AnalystChat({ reportId, focus, currency, onChanged }: { reportId: number; focus?: { id: string; name: string } | null; currency?: string; onChanged?: () => void }) {
  const [chat, setChat] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doing, setDoing] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/analyst/reports/${reportId}/chat`).then(r => r.json()).then(d => d?.success && setChat(d.chat || [])).catch(() => {});
  }, [reportId]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [chat.length, busy]);

  const send = async (q?: string) => {
    const t = (q ?? text).trim();
    if (!t || busy) return;
    setBusy(true); setError(''); setText('');
    setChat(c => [...c, { role: 'user', text: t, pending: true }]);
    const d = await fetch(`/api/analyst/reports/${reportId}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t, campaignId: focus?.id }) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
    setBusy(false);
    if (d?.success) setChat(d.chat || []);
    else { setError(d?.error || 'שגיאה'); setChat(c => c.filter(m => !m.pending)); setText(t); }
  };

  const mark = async (idx: number, cid: string, status: string, err?: string) => {
    const d = await fetch(`/api/analyst/reports/${reportId}/chat/${idx}/changes/${cid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, error: err }) }).then(r => r.json()).catch(() => null);
    if (d?.success) setChat(d.chat);
  };
  const execute = async (idx: number, c: any) => {
    if (!confirm(`לבצע במטא עכשיו?\n\n${ACTION_HE[c.action] || c.action} · ${c.targetName || c.targetId}\n${c.what || ''}`)) return;
    setDoing(`${idx}:${c.id}`);
    const d = await fetch(`/api/analyst/reports/${reportId}/manual`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ change: c }) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
    setDoing('');
    await mark(idx, c.id, d?.success ? 'done' : 'failed', d?.success ? undefined : (d?.error || 'שגיאה'));
    if (d?.success) onChanged?.();
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-600 bg-sky-50 border border-sky-200 rounded-lg p-2">
        💬 שואלים במילים פשוטות - האנליסט עונה מהנתונים של הניתוח{focus ? <> על <b>{focus.name}</b></> : ''}, מסביר מונחים, ומכין שינויים. שום דבר לא משתנה במטא עד שלוחצים "✅ בצע".
      </p>
      {!chat.length && (
        <div className="flex flex-wrap gap-1.5">
          {STARTERS.map(s => <button key={s} onClick={() => send(s)} disabled={busy} className="text-xs bg-white border border-gray-300 hover:bg-gray-50 rounded-full px-3 py-1.5">{s}</button>)}
        </div>
      )}
      <div className="space-y-2">
        {chat.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}>
            <div className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-[#dcf8c6] text-gray-900' : 'bg-gray-100 text-gray-900'}`}>
              {m.role !== 'user' && <div className="text-[11px] font-bold text-gray-500 mb-0.5">🧠 האנליסט</div>}
              {m.text}
              {(m.changes || []).map((c: any) => (
                <div key={c.id} className="mt-2 bg-white border border-amber-200 rounded-lg p-2 text-xs space-y-1 whitespace-normal">
                  <div className="font-bold">{ACTION_HE[c.action] || c.action} · {c.targetName || c.targetId} {paramsText(c, currency || '') && <span className="text-gray-600">→ {paramsText(c, currency || '')}</span>}</div>
                  {c.what && <div className="text-gray-700">{c.what}</div>}
                  {c.status === 'done' ? <div className="text-green-700 font-bold">✔️ בוצע - מופיע בלשונית "שינויים" (אפשר לבטל שם)</div>
                    : c.status === 'dismissed' ? <div className="text-gray-500">לא בוצע (בחרת לוותר)</div>
                    : <div className="flex flex-wrap items-center gap-2">
                        {c.status === 'failed' && <span className="text-red-700">❌ {c.result?.error}</span>}
                        <button onClick={() => execute(i, c)} disabled={!!doing} className="bg-[#075E54] hover:bg-[#064d45] text-white font-bold rounded-md px-3 py-1 disabled:opacity-50 flex items-center gap-1">
                          {doing === `${i}:${c.id}` && <Loader2 className="w-3 h-3 animate-spin" />}{c.status === 'failed' ? '🔁 נסה שוב' : '✅ בצע'}
                        </button>
                        <button onClick={() => mark(i, c.id, 'dismissed')} className="text-gray-500 hover:underline">לא עכשיו</button>
                      </div>}
                </div>
              ))}
            </div>
          </div>
        ))}
        {busy && <div className="flex justify-end"><div className="bg-gray-100 rounded-2xl px-3 py-2 text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> חושב…</div></div>}
        <div ref={end} />
      </div>
      {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-2">{error}</p>}
      <div className="flex gap-2 sticky bottom-0 bg-white pt-1">
        <textarea value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          rows={2} placeholder='למשל: "מה זה סט מודעות?" או "תוריד את הגיל בסט של חיפה ל-35"' className="flex-1 border border-gray-300 rounded-lg p-2 text-sm resize-none" />
        <button onClick={() => send()} disabled={busy || !text.trim()} className="bg-[#075E54] hover:bg-[#064d45] text-white rounded-lg px-3 disabled:opacity-50"><Send className="w-4 h-4" /></button>
      </div>
    </div>
  );
}
