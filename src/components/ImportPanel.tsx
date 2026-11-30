// "⬇️ ייבוא מהמערכת הישנה": brings what was published before this module existed (Facebook + Instagram,
// plus what Facebook still has scheduled) into the year wheel, with the pictures copied here. Safe to run again.
import React, { useState } from 'react';
import { Loader2, X } from 'lucide-react';

type Item = { key: string; source: 'fb' | 'ig'; kind: string; date: string; snippet: string; scheduled: boolean; exists: boolean; update: boolean };
type Scan = { items: Item[]; counts: { fbPublished: number; fbScheduled: number; ig: number; already: number; todo: number }; warnings: string[] };

export default function ImportPanel({ onClose, onDone }: { onClose: () => void; onDone: (year?: number) => void }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [includeIg, setIncludeIg] = useState(true);
  const [busy, setBusy] = useState<'' | 'scan' | 'import'>('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errors, setErrors] = useState<string[]>([]);
  const [notes, setNotes] = useState(0);
  const [msg, setMsg] = useState('');

  const doScan = async () => {
    setBusy('scan'); setMsg(''); setErrors([]);
    const d = await fetch('/api/organic/import/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ includeIg }) }).then(r => r.json()).catch(() => null);
    setBusy('');
    if (d?.success) setScan(d); else setMsg(d?.error || 'הסריקה נכשלה');
  };

  const run = async () => {
    if (!scan) return;
    const todo = scan.items.filter(i => !i.exists || i.update).map(i => i.key);
    setBusy('import'); setErrors([]); setNotes(0); setProgress({ done: 0, total: todo.length });
    let queue = [...todo], done = 0, imported = 0;
    const errs: string[] = [];
    while (queue.length) {
      const batch = queue.splice(0, 5);
      const d = await fetch('/api/organic/import/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: batch }) }).then(r => r.json()).catch(() => null);
      if (!d?.success) { errs.push(d?.error || 'שגיאת רשת'); break; }
      for (const r of d.results) {
        done++;
        if (!r.ok) errs.push(`${scan.items.find(i => i.key === r.key)?.snippet || r.key}: ${r.error}`);
        else { if (r.status !== 'skipped') imported++; if (r.notes?.length) setNotes(n => n + 1); }
      }
      queue = [...(d.rest || []), ...queue]; // what the server didn't reach in time
      setProgress({ done, total: todo.length });
    }
    setErrors(errs); setBusy('');
    setMsg(`✓ יובאו ${imported} פוסטים${errs.length ? ` · ${errs.length} לא הצליחו` : ''}`);
    onDone();
  };

  const c = scan?.counts;
  return (
    <div dir="rtl" className="bg-white border border-gray-200 rounded-xl p-4 space-y-3 text-sm">
      <div className="flex items-center justify-between"><h2 className="font-bold text-base">⬇️ ייבוא מהמערכת הישנה</h2><button onClick={onClose}><X className="w-4 h-4" /></button></div>
      <p className="text-xs text-gray-500">מביא את מה שפורסם בדף הפייסבוק ובאינסטגרם (כולל מה שנוצר במערכת הישנה) ואת מה שפייסבוק מתוזמנת לפרסם. התמונות מועתקות לכאן. טיוטות לא מיובאות, ואפשר להריץ שוב בלי כפילויות.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={includeIg} onChange={e => { setIncludeIg(e.target.checked); setScan(null); }} /> כולל פוסטים מאינסטגרם</label>
      {!scan && <button onClick={doScan} disabled={!!busy} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2 flex items-center gap-2 disabled:opacity-50">{busy === 'scan' && <Loader2 className="w-4 h-4 animate-spin" />}בדוק מה יש לייבא</button>}
      {scan && c && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3 text-sm">
            <span>📘 פורסמו בפייסבוק: <b>{c.fbPublished}</b></span>
            {includeIg && <span>📸 באינסטגרם בלבד: <b>{c.ig}</b></span>}
            <span>🕒 מתוזמנים בפייסבוק: <b>{c.fbScheduled}</b></span>
            <span>✅ כבר יובאו: <b>{c.already}</b></span>
          </div>
          {scan.warnings.map((w, i) => <p key={i} className="text-xs text-amber-800 bg-amber-50 rounded-lg p-2">{w}</p>)}
          <div className="flex items-center gap-2">
            <button onClick={run} disabled={!!busy || c.todo === 0} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center gap-2">{busy === 'import' && <Loader2 className="w-4 h-4 animate-spin" />}{c.todo ? `ייבא ${c.todo} פוסטים` : 'אין מה לייבא'}</button>
            <button onClick={doScan} disabled={!!busy} className="text-xs text-gray-600 underline">סרוק שוב</button>
          </div>
          {busy === 'import' && <div className="h-2 bg-gray-100 rounded"><div className="h-2 bg-[#075E54] rounded" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>}
          {busy === 'import' && <p className="text-xs text-gray-500">{progress.done} מתוך {progress.total} - אל תסגרו את המסך</p>}
        </div>
      )}
      {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}{notes ? ` · ל-${notes} פוסטים יש הערה (למשל סרטון שנשאר בפייסבוק)` : ''}</p>}
      {errors.length > 0 && <ul className="text-xs text-red-700 bg-red-50 rounded-lg p-2 space-y-0.5 max-h-40 overflow-y-auto">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </div>
  );
}
