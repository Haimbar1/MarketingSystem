// One post: intent → texts for Facebook / Instagram → a picture → a time → approve. Nothing goes out
// without "אשר ותזמן" (or an explicit "פרסם עכשיו"). Once published it's read-only (links to the posts).
import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, X } from 'lucide-react';
import { uploadOrganicImage } from '../utils/organicImage';
import { Platform, PostFull, STATUS_COLOR, STATUS_LABEL, toLocalInput } from './organicTypes';

type Draft = { intent: string; platforms: Platform[]; fbText: string; igText: string; media: { id: string; url: string }[]; when: string };
const empty = (when: string): Draft => ({ intent: '', platforms: ['fb', 'ig'], fbText: '', igText: '', media: [], when });

export default function PostEditor({ id, startAt, planId, onClose, onChanged }: { id: string | null; startAt?: Date; planId?: string | null; onClose: () => void; onChanged: () => void }) {
  const [post, setPost] = useState<PostFull | null>(null);
  const [d, setD] = useState<Draft>(empty(startAt ? toLocalInput(startAt.toISOString()) : ''));
  const [fixed, setFixed] = useState<{ label: string; value: string }[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [instruction, setInstruction] = useState('');
  const focus = useRef<'fbText' | 'igText'>('fbText');
  const file = useRef<HTMLInputElement>(null);

  const load = (p: PostFull) => { setPost(p); setD({ intent: p.intent, platforms: p.platforms, fbText: p.fbText, igText: p.igText, media: p.media, when: toLocalInput(p.scheduledAt) }); };
  useEffect(() => {
    if (id) fetch(`/api/organic/posts/${id}`).then(r => r.json()).then(x => x?.success ? load(x.post) : setMsg(x?.error || 'לא נמצא'));
    fetch('/api/brand').then(r => r.json()).then(x => x?.success && setFixed(x.brand.fixedTexts || [])).catch(() => {});
  }, [id]);

  const locked = post?.status === 'published' || post?.status === 'publishing';
  const set = (patch: Partial<Draft>) => setD(prev => ({ ...prev, ...patch }));
  const togglePf = (p: Platform) => set({ platforms: d.platforms.includes(p) ? d.platforms.filter(x => x !== p) : [...d.platforms, p] });
  const isoWhen = () => d.when ? new Date(d.when).toISOString() : null;

  // saves (creating the post first when it's new); returns the saved post or null
  const save = async (): Promise<PostFull | null> => {
    const body = { intent: d.intent, platforms: d.platforms, fbText: d.fbText, igText: d.igText, media: d.media.map(m => m.id), scheduledAt: isoWhen(), planId };
    let x = post
      ? await fetch(`/api/organic/posts/${post.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
      : await fetch('/api/organic/posts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    if (x?.success && !post && d.media.length) x = await fetch(`/api/organic/posts/${x.post.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    if (!x?.success) { setMsg(x?.error || 'השמירה נכשלה'); return null; }
    load(x.post); onChanged(); return x.post;
  };
  const run = async (name: string, fn: () => Promise<void>) => { setBusy(name); setMsg(''); try { await fn(); } catch (e: any) { setMsg(e?.message || 'שגיאה'); } setBusy(''); };

  const write = () => run('write', async () => {
    const p = post || await save(); if (!p) return;
    const x = await fetch(`/api/organic/posts/${p.id}/write`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intent: d.intent, platforms: d.platforms, instruction }) }).then(r => r.json());
    if (!x?.success) { setMsg(x?.error || 'הכתיבה נכשלה'); return; }
    set({ ...(d.platforms.includes('fb') ? { fbText: x.fbText } : {}), ...(d.platforms.includes('ig') ? { igText: x.igText } : {}) });
    setMsg('✓ נכתב - קראו ותקנו לפי הצורך, ואז שמרו');
  });
  const pick = (f?: File) => f && run('img', async () => { const u = await uploadOrganicImage(f); set({ media: [u] }); });
  const approve = () => run('approve', async () => {
    const p = await save(); if (!p) return;
    const x = await fetch(`/api/organic/posts/${p.id}/approve`, { method: 'POST' }).then(r => r.json());
    if (!x?.success) { setMsg(x?.error || 'האישור נכשל'); return; }
    load(x.post); onChanged(); setMsg('✓ אושר ומתוזמן - ייצא בזמן שנקבע');
  });
  const unschedule = () => run('un', async () => {
    const x = await fetch(`/api/organic/posts/${post!.id}/unschedule`, { method: 'POST' }).then(r => r.json());
    if (x?.success) { load(x.post); onChanged(); } else setMsg(x?.error || 'נכשל');
  });
  const publishNow = () => run('pub', async () => {
    if (!confirm('לפרסם עכשיו ב' + d.platforms.map(p => p === 'fb' ? 'פייסבוק' : 'אינסטגרם').join(' וב') + '? הפוסט יעלה מיד.')) return;
    const p = await save(); if (!p) return;
    const x = await fetch(`/api/organic/posts/${p.id}/publish-now`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) }).then(r => r.json());
    if (x?.post) load(x.post);
    onChanged(); setMsg(x?.success ? '✓ פורסם' : x?.error || 'הפרסום נכשל');
  });
  const del = () => run('del', async () => {
    if (!confirm('למחוק את הפוסט?')) return;
    const x = await fetch(`/api/organic/posts/${post!.id}`, { method: 'DELETE' }).then(r => r.json());
    if (x?.success) { onChanged(); onClose(); } else setMsg(x?.error || 'המחיקה נכשלה');
  });
  const insert = (text: string) => set({ [focus.current]: (d[focus.current] ? d[focus.current] + '\n' : '') + text } as any);

  const status = post?.status;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-2 overflow-y-auto" dir="rtl" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl my-4 p-4 space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <div className="font-bold text-base">{post ? 'פוסט' : 'פוסט חדש'} {status && <span className="text-xs font-bold rounded-full px-2 py-0.5 text-white mr-1" style={{ background: STATUS_COLOR[status] }}>{STATUS_LABEL[status]}</span>}</div>
          <button onClick={onClose}><X className="w-4 h-4" /></button>
        </div>

        <label className="block"><span className="font-bold text-gray-700">מה כוונת הפוסט?</span>
          <textarea disabled={locked} value={d.intent} onChange={e => set({ intent: e.target.value })} rows={2} placeholder="למשל: להזכיר שיש בדיקת ראייה מהירה בלי תור, ולהניע להתקשר" className="mt-1 w-full border rounded-lg px-3 py-2" />
        </label>

        <div className="flex flex-wrap gap-4 items-center">
          <span className="font-bold text-gray-700">פלטפורמות:</span>
          {(['fb', 'ig'] as Platform[]).map(p => <label key={p} className="flex items-center gap-1"><input type="checkbox" disabled={locked} checked={d.platforms.includes(p)} onChange={() => togglePf(p)} /> {p === 'fb' ? 'פייסבוק' : 'אינסטגרם'}</label>)}
          <label className="flex items-center gap-1 mr-auto">מועד: <input type="datetime-local" disabled={locked} value={d.when} onChange={e => set({ when: e.target.value })} className="border rounded-lg px-2 py-1" dir="ltr" /></label>
        </div>

        {!locked && (
          <div className="flex gap-2 items-center bg-amber-50 border border-amber-200 rounded-lg p-2">
            <input value={instruction} onChange={e => setInstruction(e.target.value)} placeholder="הנחיה לכתיבה (לא חובה): קצר יותר, יותר הומור…" className="flex-1 border rounded px-2 py-1 bg-white" />
            <button onClick={write} disabled={!!busy} className="bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-lg px-3 py-1.5 flex items-center gap-1 disabled:opacity-50 whitespace-nowrap">
              {busy === 'write' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} כתוב עם AI</button>
          </div>
        )}

        {d.platforms.includes('fb') && <label className="block"><span className="font-bold text-gray-700">טקסט לפייסבוק</span>
          <textarea disabled={locked} value={d.fbText} onFocus={() => (focus.current = 'fbText')} onChange={e => set({ fbText: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>}
        {d.platforms.includes('ig') && <label className="block"><span className="font-bold text-gray-700">טקסט לאינסטגרם <span className="font-normal text-xs text-gray-500">({d.igText.length}/2200 · קישורים לא לחיצים - "הקישור בביו")</span></span>
          <textarea disabled={locked} value={d.igText} onFocus={() => (focus.current = 'igText')} onChange={e => set({ igText: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>}

        {!locked && fixed.length > 0 && (
          <div className="flex flex-wrap gap-1 items-center"><span className="text-xs text-gray-500">טקסט קבוע:</span>
            {fixed.map((t, i) => <button key={i} onClick={() => insert(t.value)} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200" title={t.value}>+ {t.label}</button>)}</div>
        )}

        <div>
          <div className="font-bold text-gray-700 mb-1">תמונה</div>
          <div className="flex items-center gap-3">
            {d.media[0] ? <img src={d.media[0].url} alt="" className="w-24 h-24 object-cover rounded-lg border" /> : <div className="w-24 h-24 rounded-lg border border-dashed flex items-center justify-center text-gray-300"><ImagePlus className="w-6 h-6" /></div>}
            {!locked && <div className="space-y-1">
              <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
              <button onClick={() => file.current?.click()} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold flex items-center gap-1">{busy === 'img' && <Loader2 className="w-4 h-4 animate-spin" />}{d.media[0] ? 'החלפת תמונה' : 'העלאת תמונה'}</button>
              {d.media[0] && <button onClick={() => set({ media: [] })} className="text-xs text-red-600">הסרה</button>}
              <p className="text-xs text-gray-500">התמונה מותאמת אוטומטית לאינסטגרם. יצירת תמונה וסרטון עם AI - בשלב הבא.</p>
            </div>}
          </div>
        </div>

        {post && (post.results.fb || post.results.ig) && (
          <div className="rounded-lg bg-gray-50 border p-2 space-y-1 text-xs">
            {(['fb', 'ig'] as Platform[]).map(p => post.results[p] && (
              <div key={p}>{p === 'fb' ? 'פייסבוק' : 'אינסטגרם'}: {post.results[p]!.ok
                ? <>✅ פורסם {post.results[p]!.permalink && <a href={post.results[p]!.permalink} target="_blank" rel="noreferrer" className="text-blue-700 underline">לפוסט</a>}</>
                : <span className="text-red-700">❌ {post.results[p]!.error}</span>}</div>
            ))}
          </div>
        )}
        {post?.error && status === 'failed' && <p className="text-xs text-red-700 bg-red-50 rounded-lg p-2">{post.error}</p>}
        {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}</p>}

        {!locked && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={() => run('save', async () => { const p = await save(); if (p) setMsg('✓ נשמר'); })} disabled={!!busy} className="bg-gray-100 hover:bg-gray-200 font-bold rounded-lg px-3 py-2">שמירה כטיוטה</button>
            {status === 'scheduled'
              ? <button onClick={unschedule} disabled={!!busy} className="bg-gray-100 hover:bg-gray-200 font-bold rounded-lg px-3 py-2">ביטול תזמון</button>
              : <button onClick={approve} disabled={!!busy} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50">{busy === 'approve' ? 'מאשר…' : status === 'failed' ? 'אשר ותזמן מחדש' : 'אשר ותזמן'}</button>}
            <button onClick={publishNow} disabled={!!busy} className="bg-white border border-[#075E54] text-[#075E54] font-bold rounded-lg px-3 py-2">{status === 'failed' ? 'נסה לפרסם שוב' : 'פרסם עכשיו'}</button>
            {post && <button onClick={del} disabled={!!busy} className="text-red-600 font-bold px-3 py-2 mr-auto">מחק</button>}
          </div>
        )}
      </div>
    </div>
  );
}
