// 📸 Facebook → Instagram (server/igMirror.ts): the Facebook posts scheduled ahead / published lately, each with a
// button to put it on Instagram too (or what happened to its copy), and the automatic copy on / off.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type State = { auto: boolean; lastSyncAt: string | null; lastResult: any; waiting: number };
type Item = {
  post: { id: string; status: string; scheduledAt: string | null; thumb: string | null; kind: string; fbText: string; intent: string };
  copy: { id: string; status: string; scheduledAt: string | null; error: string | null; permalink: string | null } | null;
};
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const hm = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const json = (url: string, method = 'GET', body?: any) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }).then(r => r.json()).catch(() => null);

export default function IgMirrorBar({ onChanged, onOpen }: { onChanged: () => void; onOpen: (id: string) => void }) {
  const [s, setS] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [rowMsg, setRowMsg] = useState<Record<string, string>>({});

  const loadState = () => json('/api/organic/ig-mirror').then(d => d?.success && setS(d));
  const loadItems = async (sync: boolean) => {
    setLoading(true);
    if (sync) { // bring the Page's scheduled / new posts in first
      const d = await json('/api/organic/ig-mirror/sync', 'POST');
      if (d?.success && d.result?.errors?.length) setMsg('⚠️ ' + Array.from(new Set(d.result.errors)).join(' · '));
      onChanged();
    }
    const d = await json('/api/organic/ig-mirror/candidates');
    setLoading(false);
    if (d?.success) setItems(d.items); else setMsg(d?.error || 'לא הצלחנו לקרוא את הפוסטים');
    loadState();
  };
  useEffect(() => { loadState(); }, []);
  useEffect(() => { if (open && !items) loadItems(true); }, [open]);

  const toggle = async () => {
    if (!s) return;
    if (!s.auto && !confirm('להפעיל העתקה אוטומטית?\n\nכל פוסט שמתוזמן בפייסבוק יתוזמן גם לאינסטגרם לאותה שעה, וכל פוסט שיתפרסם בפייסבוק מעכשיו יעלה גם לאינסטגרם - בלי אישור נוסף. פוסטים שכבר פורסמו בעבר לא יועתקו (אותם אפשר להעביר אחד-אחד ברשימה).')) return;
    setBusy('auto'); setMsg('');
    const d = await json('/api/organic/ig-mirror', 'PUT', { auto: !s.auto });
    setBusy('');
    if (!d?.success) { setMsg(d?.error || 'השמירה נכשלה'); return; }
    const r = d.result;
    setMsg(r ? `✓ ההעתקה האוטומטית פעילה${r.created ? ` - ${r.created} פוסטים תוזמנו לאינסטגרם` : ''}` : '✓ ההעתקה האוטומטית כובתה - מה שכבר תוזמן נשאר');
    loadState(); onChanged(); if (open) loadItems(false);
  };
  const mirror = async (it: Item) => {
    const later = it.post.status === 'fb_scheduled';
    if (!confirm(later ? `לתזמן לאינסטגרם ל-${when(it.post.scheduledAt)}, כמו בפייסבוק?` : 'לפרסם את הפוסט באינסטגרם? הוא יעלה תוך כ-10 דקות.')) return;
    setBusy(it.post.id); setRowMsg(m => ({ ...m, [it.post.id]: '' }));
    const d = await json(`/api/organic/posts/${it.post.id}/mirror-ig`, 'POST');
    setBusy('');
    if (!d?.success) { setRowMsg(m => ({ ...m, [it.post.id]: d?.error || 'לא הצלחנו' })); return; }
    onChanged(); loadItems(false);
  };

  if (!s) return null;
  const without = (items || []).filter(i => !i.copy).length;
  return (
    <div className={`rounded-xl border p-3 text-sm space-y-2 ${s.auto ? 'bg-pink-50 border-pink-200' : 'bg-white border-pink-200'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">📸 פייסבוק ← אינסטגרם</span>
        <button onClick={() => setOpen(o => !o)} className="px-3 py-1.5 rounded-lg bg-pink-600 text-white font-bold text-xs">
          {open ? 'סגור את הרשימה' : '📋 הפוסטים מפייסבוק - העבר לאינסטגרם'}
        </button>
        <button onClick={toggle} disabled={!!busy} className={`px-3 py-1 rounded-full text-xs font-bold ${s.auto ? 'bg-pink-600 text-white' : 'bg-gray-200 text-gray-700'}`}>
          {s.auto ? '✓ העתקה אוטומטית פעילה' : 'הפעל העתקה אוטומטית'}
        </button>
        {s.waiting > 0 && <span className="text-xs text-gray-700">{s.waiting} ממתינים לאינסטגרם</span>}
        {s.lastSyncAt && <span className="text-xs text-gray-500 mr-auto">נבדק {hm(s.lastSyncAt)}</span>}
      </div>
      {!open && <p className="text-xs text-gray-600">{s.auto
        ? 'כל כמה שעות בודקים מה מתוזמן ומה פורסם בדף הפייסבוק ומתזמנים אותו לאינסטגרם לאותה שעה. שינוי שעה בפייסבוק מזיז גם את האינסטגרם; פוסט שנמחק בפייסבוק לא יעלה.'
        : 'פותחים את הרשימה, ובכל פוסט פייסבוק (מתוזמן או שכבר פורסם) לוחצים "📸 לאינסטגרם". או מפעילים העתקה אוטומטית ושוכחים מזה.'}</p>}
      {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-amber-700'}`}>{msg}</p>}

      {open && (
        <div className="bg-white rounded-lg border divide-y">
          <div className="flex items-center gap-2 p-2 text-xs text-gray-600">
            <span>פוסטים שמתוזמנים בפייסבוק, ושפורסמו ב-14 הימים האחרונים{items ? ` · ${without} עוד לא באינסטגרם` : ''}</span>
            <button onClick={() => loadItems(true)} disabled={loading} className="mr-auto px-2 py-1 rounded bg-gray-100 font-bold">{loading ? <Loader2 className="w-3 h-3 animate-spin inline" /> : '🔄'} רענן מפייסבוק</button>
          </div>
          {loading && !items && <p className="p-3 text-xs text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> קורא את הפוסטים מדף הפייסבוק…</p>}
          {items && !items.length && <p className="p-3 text-xs text-gray-500">לא נמצאו בדף הפייסבוק פוסטים מתוזמנים או פוסטים מ-14 הימים האחרונים.</p>}
          {(items || []).map(it => (
            <div key={it.post.id} className="flex items-center gap-2 p-2">
              <button onClick={() => onOpen(it.post.id)} className="shrink-0">
                {it.post.thumb ? <img src={it.post.thumb} alt="" loading="lazy" className="w-12 h-12 rounded-lg object-cover border" /> : <div className="w-12 h-12 rounded-lg bg-gray-100 flex items-center justify-center">{it.post.kind === 'video' ? '🎬' : '📝'}</div>}
              </button>
              <div className="min-w-0 flex-1">
                <div className="text-xs flex flex-wrap gap-2">
                  <span className={`font-bold ${it.post.status === 'fb_scheduled' ? 'text-purple-700' : 'text-green-700'}`}>{it.post.status === 'fb_scheduled' ? '📅 מתוזמן בפייסבוק' : '✅ פורסם בפייסבוק'}</span>
                  <span className="text-gray-600">{when(it.post.scheduledAt)}</span>
                  {it.post.kind === 'video' && <span>🎬 יעלה כרילס</span>}
                </div>
                <div className="truncate text-gray-800">{it.post.intent || it.post.fbText || '(ללא טקסט)'}</div>
                {rowMsg[it.post.id] && <div className="text-xs text-red-700">{rowMsg[it.post.id]}</div>}
              </div>
              {it.copy
                ? <button onClick={() => onOpen(it.copy!.id)} className={`shrink-0 text-xs rounded-lg px-2 py-1 font-bold ${it.copy.status === 'published' ? 'bg-green-50 text-green-800' : it.copy.status === 'failed' ? 'bg-red-50 text-red-800' : it.copy.status === 'draft' ? 'bg-gray-100 text-gray-700' : 'bg-pink-50 text-pink-800'}`} title={it.copy.error || ''}>
                    📸 {it.copy.status === 'published' ? 'פורסם באינסטגרם' : it.copy.status === 'failed' ? 'נכשל - פתח' : it.copy.status === 'draft' ? 'בוטל' : `באינסטגרם ${when(it.copy.scheduledAt)}`}
                  </button>
                : <button onClick={() => mirror(it)} disabled={!!busy} className="shrink-0 bg-pink-600 text-white font-bold rounded-lg px-3 py-2 text-xs disabled:opacity-50">
                    {busy === it.post.id ? 'מכין…' : it.post.status === 'fb_scheduled' ? '📸 תזמן לאינסטגרם' : '📸 פרסם באינסטגרם'}
                  </button>}
            </div>))}
        </div>)}
    </div>
  );
}
