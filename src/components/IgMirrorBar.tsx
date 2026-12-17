// 📸 The automatic Facebook → Instagram copy: on / off, when it last looked, how many copies wait (server/igMirror.ts).
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type State = { auto: boolean; lastSyncAt: string | null; lastResult: any; waiting: number };
const hm = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export default function IgMirrorBar({ onChanged }: { onChanged: () => void }) {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = () => fetch('/api/organic/ig-mirror').then(r => r.json()).then(d => d?.success && setS(d)).catch(() => {});
  useEffect(() => { load(); }, []);

  const say = (r: any) => {
    if (!r) return;
    const parts = [r.created ? `${r.created} פוסטים תוזמנו לאינסטגרם` : 'אין פוסטים חדשים להעתיק', r.imported ? `${r.imported} פוסטים חדשים נקראו מפייסבוק` : '', r.moved ? `${r.moved} הוזזו למועד החדש בפייסבוק` : '', r.cancelled ? `${r.cancelled} בוטלו (נמחקו בפייסבוק)` : ''].filter(Boolean);
    const probs = [...(r.skipped || []).map((x: any) => x.why), ...(r.errors || [])];
    setMsg('✓ ' + parts.join(' · ') + (probs.length ? ` · ⚠️ ${Array.from(new Set(probs)).join(' · ')}` : ''));
  };
  const toggle = async () => {
    if (!s) return;
    if (!s.auto && !confirm('להפעיל העתקה אוטומטית?\n\nכל פוסט שמתוזמן בפייסבוק יתוזמן גם לאינסטגרם לאותה שעה, וכל פוסט שיתפרסם בפייסבוק מעכשיו יעלה גם לאינסטגרם - בלי אישור נוסף. פוסטים שכבר פורסמו בעבר לא יועתקו.')) return;
    setBusy(true); setMsg('');
    const d = await fetch('/api/organic/ig-mirror', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ auto: !s.auto }) }).then(r => r.json()).catch(() => null);
    setBusy(false);
    if (!d?.success) { setMsg(d?.error || 'השמירה נכשלה'); return; }
    if (d.result) say(d.result); else setMsg('✓ ההעתקה האוטומטית כובתה - העתקים שכבר תוזמנו נשארים (אפשר למחוק אותם)');
    load(); onChanged();
  };
  const sync = async () => {
    setBusy(true); setMsg('');
    const d = await fetch('/api/organic/ig-mirror/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.json()).catch(() => null);
    setBusy(false);
    if (!d?.success) { setMsg(d?.error || 'הבדיקה נכשלה'); return; }
    say(d.result); load(); onChanged();
  };

  if (!s) return null;
  return (
    <div className={`rounded-xl border p-3 text-sm space-y-1 ${s.auto ? 'bg-pink-50 border-pink-200' : 'bg-white border-gray-200'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">📸 פייסבוק ← אינסטגרם</span>
        <button onClick={toggle} disabled={busy} className={`px-3 py-1 rounded-full text-xs font-bold ${s.auto ? 'bg-pink-600 text-white' : 'bg-gray-200 text-gray-700'}`}>
          {s.auto ? '✓ העתקה אוטומטית פעילה' : 'הפעל העתקה אוטומטית'}
        </button>
        {s.waiting > 0 && <span className="text-xs text-gray-700">{s.waiting} ממתינים לפרסום באינסטגרם</span>}
        {s.lastSyncAt && <span className="text-xs text-gray-500">נבדק לאחרונה {hm(s.lastSyncAt)}</span>}
        <button onClick={sync} disabled={busy} className="px-2 py-1 rounded-lg bg-white border text-xs font-bold mr-auto">{busy ? <Loader2 className="w-3 h-3 animate-spin inline" /> : '🔄'} בדוק עכשיו</button>
      </div>
      <p className="text-xs text-gray-600">{s.auto
        ? 'כל כמה שעות בודקים מה מתוזמן ומה פורסם בדף הפייסבוק, ומתזמנים אותו לאינסטגרם לאותה שעה (התמונות מותאמות לאינסטגרם, קישורים הופכים ל"הקישור בביו"). שינוי שעה בפייסבוק מזיז גם את האינסטגרם; פוסט שנמחק בפייסבוק לא יעלה.'
        : 'מתזמנים בפייסבוק? אפשר שהמערכת תעלה כל פוסט גם לאינסטגרם בעצמה. או פוסט אחד: פתחו פוסט פייסבוק ← "📸 פרסם גם באינסטגרם".'}</p>
      {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}</p>}
    </div>
  );
}
