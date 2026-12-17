// One post: intent → kind (picture / carousel / video) → texts for Facebook / Instagram → media (upload or AI)
// → all formats → a time → approve. Nothing goes out without "אשר ותזמן" (or an explicit "פרסם עכשיו").
// Once published it's read-only (links to the posts).
import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, X } from 'lucide-react';
import { EMOJI_GROUPS, emojiForLabel, withEmoji } from '../utils/emoji';
import { FORMATS, makeFormats, uploadOrganicImage, uploadVideo } from '../utils/organicImage';
import MediaLibrary, { LibItem } from './MediaLibrary';
import { Kind, PLATFORM_LABEL, Platform, PostFull, STATUS_COLOR, STATUS_LABEL, toLocalInput } from './organicTypes';

type Media = PostFull['media'][number];
type Formats = PostFull['formats'];
type Draft = { intent: string; kind: Kind; platforms: Platform[]; fbText: string; igText: string; media: Media[]; formats: Formats; when: string };
const empty = (when: string): Draft => ({ intent: '', kind: 'image', platforms: ['fb', 'ig'], fbText: '', igText: '', media: [], formats: {}, when });
const KIND_LABEL: Record<Kind, string> = { image: '🖼️ תמונה', carousel: '🎞️ קרוסלה', video: '🎬 סרטון' };

export default function PostEditor({ id, startAt, planId, onClose, onChanged }: { id: string | null; startAt?: Date; planId?: string | null; onClose: () => void; onChanged: () => void }) {
  const [post, setPost] = useState<PostFull | null>(null);
  const [d, setD] = useState<Draft>(empty(startAt ? toLocalInput(startAt.toISOString()) : ''));
  const [brand, setBrand] = useState<{ fixedTexts: { label: string; value: string }[]; logo: string | null }>({ fixedTexts: [], logo: null });
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [instruction, setInstruction] = useState('');
  const [mediaPrompt, setMediaPrompt] = useState('');
  const [aspect, setAspect] = useState('4:5');
  const [withLogo, setWithLogo] = useState(true);
  const [progress, setProgress] = useState(0);
  const focus = useRef<'fbText' | 'igText'>('fbText');
  const fbRef = useRef<HTMLTextAreaElement>(null);
  const igRef = useRef<HTMLTextAreaElement>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showLib, setShowLib] = useState(false);
  const imgFile = useRef<HTMLInputElement>(null);
  const vidFile = useRef<HTMLInputElement>(null);

  const load = (p: PostFull) => { setPost(p); setD({ intent: p.intent, kind: p.kind as Kind, platforms: p.platforms, fbText: p.fbText, igText: p.igText, media: p.media, formats: p.formats || {}, when: toLocalInput(p.scheduledAt) }); };
  useEffect(() => {
    if (id) fetch(`/api/organic/posts/${id}`).then(r => r.json()).then(x => x?.success ? load(x.post) : setMsg(x?.error || 'לא נמצא'));
    fetch('/api/brand').then(r => r.json()).then(x => x?.success && setBrand({ fixedTexts: x.brand.fixedTexts || [], logo: x.brand.logo || null })).catch(() => {});
  }, [id]);

  // 📸 a Facebook post (imported from the Page): its Instagram copy, or the button that makes one
  const isFbOnly = !!post && post.platforms.includes('fb') && !post.platforms.includes('ig') && (!!post.imported || post.status === 'published');
  const [igCopy, setIgCopy] = useState<PostFull | null | undefined>(undefined);
  useEffect(() => {
    if (!isFbOnly || !post) return;
    fetch(`/api/organic/posts/${post.id}/mirror-ig`).then(r => r.json()).then(x => setIgCopy(x?.success ? x.copy : null)).catch(() => setIgCopy(null));
  }, [isFbOnly, post?.id]);
  const locked = post?.status === 'published' || post?.status === 'publishing' || post?.status === 'fb_scheduled';
  const set = (patch: Partial<Draft>) => setD(prev => ({ ...prev, ...patch }));
  const togglePf = (p: Platform) => set({ platforms: d.platforms.includes(p) ? d.platforms.filter(x => x !== p) : [...d.platforms, p] });
  const isoWhen = () => d.when ? new Date(d.when).toISOString() : null;
  const setKind = (kind: Kind) => set({ kind, media: [], formats: {}, platforms: kind === 'image' ? d.platforms : d.platforms.filter(p => p !== 'igs') });

  // saves (creating the post first when it's new); returns the saved post or null
  const save = async (over: Partial<Draft> = {}): Promise<PostFull | null> => {
    const m = { ...d, ...over };
    const body = { intent: m.intent, kind: m.kind, platforms: m.platforms, fbText: m.fbText, igText: m.igText, media: m.media.map(x => x.id),
      formats: Object.fromEntries(Object.entries(m.formats).map(([k, v]) => [k, v!.id])), scheduledAt: m.when ? new Date(m.when).toISOString() : null, planId };
    const put = (pid: string) => fetch(`/api/organic/posts/${pid}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    let x = post ? await put(post.id)
      : await fetch('/api/organic/posts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    if (x?.success && !post) x = await put(x.post.id);
    if (!x?.success) { setMsg(x?.error || 'השמירה נכשלה'); return null; }
    load(x.post); onChanged(); return x.post;
  };
  const run = async (name: string, fn: () => Promise<void>) => { setBusy(name); setMsg(''); try { await fn(); } catch (e: any) { setMsg(e?.message || 'שגיאה'); } setBusy(''); setProgress(0); };
  const json = (url: string, body?: any, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json());

  const write = () => run('write', async () => {
    const p = post || await save(); if (!p) return;
    const x = await json(`/api/organic/posts/${p.id}/write`, { intent: d.intent, platforms: d.platforms.filter(q => q !== 'igs'), instruction });
    if (!x?.success) { setMsg(x?.error || 'הכתיבה נכשלה'); return; }
    set({ ...(d.platforms.includes('fb') ? { fbText: x.fbText } : {}), ...(d.platforms.includes('ig') ? { igText: x.igText } : {}) });
    setMsg('✓ נכתב - קראו ותקנו לפי הצורך, ואז שמרו');
  });

  // --- media ---
  const addImages = (files: FileList | null) => files && run('img', async () => {
    const list = Array.from(files);
    const ups = [];
    for (const f of list) ups.push({ ...(await uploadOrganicImage(f)), type: 'image' as const, size: 0 });
    set(d.kind === 'carousel' ? { media: [...d.media, ...ups].slice(0, 10), formats: {} } : { media: [ups[0]], formats: {} });
  });
  const fromLibrary = (items: LibItem[]) => {
    setShowLib(false);
    if (!items.length) return;
    const ms: Media[] = items.map(i => ({ id: i.id, url: i.url, type: i.type, size: i.size }));
    if (d.kind === 'video') set({ media: [ms[0]], formats: {} });
    else set(d.kind === 'carousel' ? { media: [...d.media, ...ms].slice(0, 10), formats: {} } : { media: [ms[0]], formats: {} });
  };
  const genImage = () => run('genimg', async () => {
    const p = post || await save(); if (!p) return;
    const x = await json(`/api/organic/posts/${p.id}/generate-image`, { prompt: mediaPrompt, aspect });
    if (!x?.success) { setMsg(x?.error || 'יצירת התמונה נכשלה'); return; }
    const m: Media = { id: x.id, url: x.url, type: 'image', size: 0 };
    set(d.kind === 'carousel' ? { media: [...d.media, m].slice(0, 10), formats: {} } : { media: [m], formats: {} });
    setMsg('✓ נוצרה תמונה - אם לא מתאים, צרו שוב');
  });
  const genVideo = () => run('genvid', async () => {
    const p = post || await save(); if (!p) return;
    const x = await json(`/api/organic/posts/${p.id}/generate-video`, { prompt: mediaPrompt, aspect: aspect === '16:9' ? '16:9' : '9:16' });
    if (!x?.success) { setMsg(x?.error || 'יצירת הסרטון נכשלה'); return; }
    for (let i = 0; i < 60; i++) { // up to ~8 minutes
      await new Promise(r => setTimeout(r, 8000));
      setProgress(Math.min(95, Math.round(((i + 1) / 30) * 100)));
      const j = await fetch(`/api/organic/jobs/${x.jobId}`).then(r => r.json());
      if (j?.status === 'done') { set({ media: [{ id: j.id, url: j.url, type: 'video', size: 0 }], formats: {} }); setMsg('✓ הסרטון מוכן - צפו בו ושמרו'); return; }
      if (j?.status === 'failed' || !j?.success) { setMsg(j?.error || 'יצירת הסרטון נכשלה'); return; }
    }
    setMsg('הסרטון עדיין בעבודה - נסו לפתוח את הפוסט שוב בעוד כמה דקות');
  });
  const pickVideo = (f?: File) => f && run('upvid', async () => {
    const u = await uploadVideo(f, setProgress);
    set({ media: [{ id: u.id, url: u.url, type: 'video', size: u.size }], formats: {} });
  });
  const makeAll = () => run('formats', async () => {
    if (!d.media[0]) return;
    const f = await makeFormats(d.media[0].url, withLogo ? brand.logo : null);
    const p = await save({ formats: f }); if (p) setMsg('✓ נוצרו כל הפורמטים');
  });
  const moveMedia = (i: number, dir: -1 | 1) => { const a = [...d.media]; const j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ media: a, formats: {} }); };

  // --- lifecycle ---
  const approve = () => run('approve', async () => {
    const p = await save(); if (!p) return;
    const x = await json(`/api/organic/posts/${p.id}/approve`);
    if (!x?.success) { setMsg(x?.error || 'האישור נכשל'); return; }
    load(x.post); onChanged(); setMsg('✓ אושר ומתוזמן - ייצא בזמן שנקבע');
  });
  const unschedule = () => run('un', async () => {
    const x = await json(`/api/organic/posts/${post!.id}/unschedule`);
    if (x?.success) { load(x.post); onChanged(); } else setMsg(x?.error || 'נכשל');
  });
  const publishNow = () => run('pub', async () => {
    if (!confirm('לפרסם עכשיו ב' + d.platforms.map(p => PLATFORM_LABEL[p]).join(' וב') + '? הפוסט יעלה מיד.')) return;
    const p = await save(); if (!p) return;
    const x = await json(`/api/organic/posts/${p.id}/publish-now`, { confirm: true });
    if (x?.post) load(x.post);
    onChanged(); setMsg(x?.success ? '✓ פורסם' : x?.error || 'הפרסום נכשל');
  });
  const del = () => run('del', async () => {
    if (!confirm('למחוק את הפוסט?')) return;
    const x = await json(`/api/organic/posts/${post!.id}`, undefined, 'DELETE');
    if (x?.success) { onChanged(); onClose(); } else setMsg(x?.error || 'המחיקה נכשלה');
  });
  const mirrorIg = () => run('ig', async () => {
    const later = post!.status === 'fb_scheduled';
    if (!confirm(later ? 'לתזמן את הפוסט גם לאינסטגרם, לאותה שעה שהוא מתוזמן בפייסבוק?' : 'לפרסם את הפוסט גם באינסטגרם? הוא יעלה תוך דקות.')) return;
    const x = await json(`/api/organic/posts/${post!.id}/mirror-ig`, {});
    if (!x?.success) { setMsg(x?.error || 'לא הצלחנו להכין את הפוסט לאינסטגרם'); return; }
    setIgCopy(x.post); onChanged();
    setMsg(x.existed ? '✓ כבר יש לפוסט הזה העתק לאינסטגרם' : later ? '✓ תוזמן גם לאינסטגרם לאותה שעה' : '✓ יעלה לאינסטגרם תוך דקות');
  });
  const duplicate = () => run('dup', async () => {
    const x = await json(`/api/organic/posts/${post!.id}/duplicate`);
    if (!x?.success) { setMsg(x?.error || 'השכפול נכשל'); return; }
    onChanged(); load(x.post); setMsg('✓ נוצרה טיוטה חדשה מהפוסט (בלי מועד) - אפשר לערוך אותה' + (x.note ? ` · ${x.note}` : ''));
  });
  // inserts at the cursor of the last-used text box (fixed texts start on their own line)
  const insertAt = (text: string, ownLine = false) => {
    const key = focus.current;
    const el = key === 'fbText' ? fbRef.current : igRef.current;
    const cur = d[key];
    const s = el ? el.selectionStart : cur.length, e = el ? el.selectionEnd : cur.length;
    const before = cur.slice(0, s), after = cur.slice(e);
    const pre = ownLine && before && !before.endsWith('\n') ? '\n' : '';
    const next = before + pre + text + after;
    const pos = (before + pre + text).length;
    set({ [key]: next } as any);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(pos, pos); }, 0);
  };
  // Facebook / Instagram show no markdown; Latin letters and digits can be bold with Unicode characters (Hebrew can't)
  const boldSelection = () => {
    const key = focus.current, el = key === 'fbText' ? fbRef.current : igRef.current;
    if (!el || el.selectionStart === el.selectionEnd) { setMsg('סמנו קודם בטקסט את המילים להדגשה (עובד לאותיות לועזיות ומספרים; בעברית - אימוג\'י וקווים)'); return; }
    const conv = (c: string) => { const n = c.codePointAt(0)!; return n >= 65 && n <= 90 ? String.fromCodePoint(0x1D5D4 + n - 65) : n >= 97 && n <= 122 ? String.fromCodePoint(0x1D5EE + n - 97) : n >= 48 && n <= 57 ? String.fromCodePoint(0x1D7EC + n - 48) : c; };
    const s0 = el.selectionStart, e0 = el.selectionEnd, cur = d[key];
    set({ [key]: cur.slice(0, s0) + Array.from(cur.slice(s0, e0)).map(conv).join('') + cur.slice(e0) } as any);
  };
  const insert = (t: { label: string; value: string }) => insertAt(withEmoji(t.label, t.value), true);

  const status = post?.status;
  const vid = d.media[0]?.type === 'video' ? d.media[0] : null;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-2 overflow-y-auto" dir="rtl" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl my-4 p-4 space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <div className="font-bold text-base">{post ? 'פוסט' : 'פוסט חדש'} {status && <span className="text-xs font-bold rounded-full px-2 py-0.5 text-white mr-1" style={{ background: STATUS_COLOR[status] }}>{STATUS_LABEL[status]}</span>}</div>
          <button onClick={onClose}><X className="w-4 h-4" /></button>
        </div>

        <div className="lg:grid lg:grid-cols-2 lg:gap-5 space-y-3 lg:space-y-0">
        <div className="space-y-3 min-w-0">
        <label className="block"><span className="font-bold text-gray-700">מה כוונת הפוסט?</span>
          <textarea disabled={locked} value={d.intent} onChange={e => set({ intent: e.target.value })} rows={2} placeholder="למשל: להזכיר שיש בדיקת ראייה מהירה בלי תור, ולהניע להתקשר" className="mt-1 w-full border rounded-lg px-3 py-2" />
        </label>

        {!locked && <div className="flex gap-1">{(Object.keys(KIND_LABEL) as Kind[]).map(k => (
          <button key={k} onClick={() => k !== d.kind && (d.media.length && !confirm('החלפת סוג הפוסט מוחקת את המדיה שנבחרה. להמשיך?') ? null : setKind(k))}
            className={`px-3 py-1.5 rounded-lg font-bold ${d.kind === k ? 'bg-[#075E54] text-white' : 'bg-gray-100 hover:bg-gray-200'}`}>{KIND_LABEL[k]}</button>))}</div>}

        <div className="flex flex-wrap gap-4 items-center">
          <span className="font-bold text-gray-700">פלטפורמות:</span>
          {(['fb', 'ig', ...(d.kind === 'image' ? ['igs'] : [])] as Platform[]).map(p => <label key={p} className="flex items-center gap-1"><input type="checkbox" disabled={locked} checked={d.platforms.includes(p)} onChange={() => togglePf(p)} /> {PLATFORM_LABEL[p]}</label>)}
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
          <textarea ref={fbRef} disabled={locked} value={d.fbText} onFocus={() => (focus.current = 'fbText')} onChange={e => set({ fbText: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>}
        {d.platforms.includes('ig') && <label className="block"><span className="font-bold text-gray-700">טקסט לאינסטגרם <span className="font-normal text-xs text-gray-500">({d.igText.length}/2200 · קישורים לא לחיצים - "הקישור בביו")</span></span>
          <textarea ref={igRef} disabled={locked} value={d.igText} onFocus={() => (focus.current = 'igText')} onChange={e => set({ igText: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>}
        {!locked && brand.fixedTexts.length > 0 && (
          <div className="flex flex-wrap gap-1 items-center"><span className="text-xs text-gray-500">טקסט קבוע:</span>
            {brand.fixedTexts.map((t, i) => <button key={i} onClick={() => insert(t)} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200" title={withEmoji(t.label, t.value)}>{emojiForLabel(t.label, t.value)} + {t.label}</button>)}</div>
        )}
        {!locked && (
          <div>
            <div className="flex flex-wrap gap-1">
            <button onClick={() => setShowEmoji(v => !v)} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 font-bold">😊 הוספת אימוג'י</button>
            <button onMouseDown={ev => ev.preventDefault()} onClick={() => insertAt('\n━━━━━━━━━━\n')} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 font-bold">━ קו מפריד</button>
            <button onMouseDown={ev => ev.preventDefault()} onClick={() => insertAt('✅ ', true)} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 font-bold">✅ תבליט</button>
            <button onMouseDown={ev => ev.preventDefault()} onClick={boldSelection} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 font-bold" title="לאותיות לועזיות ומספרים">𝗕 הדגשה</button>
            </div>
            {showEmoji && (
              <div className="mt-1 border rounded-lg p-2 bg-white space-y-1 max-h-52 overflow-y-auto">
                <div className="text-xs text-gray-500">נכנס במקום הסמן בתיבת הטקסט האחרונה ({focus.current === 'fbText' ? 'פייסבוק' : 'אינסטגרם'})</div>
                {EMOJI_GROUPS.map(g => (
                  <div key={g.title} className="flex flex-wrap gap-0.5 items-center">
                    <span className="text-xs text-gray-400 w-24">{g.title}</span>
                    {g.items.map(e => <button key={e} onMouseDown={ev => ev.preventDefault()} onClick={() => insertAt(e)} className="text-xl w-8 h-8 rounded hover:bg-gray-100">{e}</button>)}
                  </div>))}
              </div>)}
          </div>
        )}

        </div>
        <div className="space-y-3 min-w-0">
        {/* ---- media ---- */}
        <div className="border rounded-lg p-2 space-y-2">
          <div className="font-bold text-gray-700">{d.kind === 'video' ? 'סרטון' : d.kind === 'carousel' ? 'תמונות הקרוסלה (2-10, לפי הסדר)' : 'תמונה'}</div>
          {(d.kind !== 'video' || !vid) && (
            <div className="flex flex-wrap gap-2">
              {d.media.length === 0 && <div className="w-24 h-24 rounded-lg border border-dashed flex items-center justify-center text-gray-300"><ImagePlus className="w-6 h-6" /></div>}
              {d.media.map((m, i) => (
                <div key={m.id} className="relative">
                  <img src={m.url} alt="" className="w-32 h-32 object-cover rounded-lg border" />
                  {!locked && <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 text-white text-xs rounded-b-lg px-1">
                    {d.kind === 'carousel' ? <><button onClick={() => moveMedia(i, -1)}>›</button><button onClick={() => set({ media: d.media.filter((_, j) => j !== i), formats: {} })}>✕</button><button onClick={() => moveMedia(i, 1)}>‹</button></> : <button className="mx-auto" onClick={() => set({ media: [], formats: {} })}>הסרה</button>}
                  </div>}
                </div>))}
            </div>)}
          {vid && (
            <div className="space-y-1">
              {vid.size === 0 || vid.size <= 4_000_000 ? <video src={vid.url} controls className="max-h-64 rounded-lg border" /> : <div className="text-xs text-gray-600">🎬 סרטון {(vid.size / 1048576).toFixed(1)}MB (תצוגה מקדימה זמינה רק לסרטונים עד 4MB)</div>}
              {!locked && <button onClick={() => set({ media: [] })} className="text-xs text-red-600">הסרה</button>}
            </div>)}
          {!locked && (
            <>
              <div className="flex flex-wrap gap-2 items-center">
                <input ref={imgFile} type="file" accept="image/*" multiple={d.kind === 'carousel'} className="hidden" onChange={e => { addImages(e.target.files); e.target.value = ''; }} />
                <input ref={vidFile} type="file" accept="video/mp4,video/quicktime" className="hidden" onChange={e => { pickVideo(e.target.files?.[0]); e.target.value = ''; }} />
                <button onClick={() => setShowLib(true)} disabled={!!busy || (d.kind === 'carousel' && d.media.length >= 10)} className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 hover:bg-blue-100 font-bold">📚 מהספרייה</button>
                {d.kind !== 'video'
                  ? <button onClick={() => imgFile.current?.click()} disabled={!!busy || (d.kind === 'carousel' && d.media.length >= 10)} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold flex items-center gap-1">{busy === 'img' && <Loader2 className="w-4 h-4 animate-spin" />}{d.kind === 'carousel' ? 'הוספת תמונות' : d.media[0] ? 'החלפת תמונה' : 'העלאת תמונה מהמחשב'}</button>
                  : <button onClick={() => vidFile.current?.click()} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold flex items-center gap-1">{busy === 'upvid' && <Loader2 className="w-4 h-4 animate-spin" />}העלאת סרטון מהמחשב (MP4){busy === 'upvid' && ` ${progress}%`}</button>}
              </div>
              <div className="flex flex-wrap gap-2 items-center bg-purple-50 border border-purple-200 rounded-lg p-2">
                <input value={mediaPrompt} onChange={e => setMediaPrompt(e.target.value)} placeholder={d.kind === 'video' ? 'מה יהיה בסרטון? (ריק = לפי כוונת הפוסט)' : 'מה לצייר? (ריק = לפי כוונת הפוסט)'} className="flex-1 min-w-[10rem] border rounded px-2 py-1 bg-white" />
                <select value={aspect} onChange={e => setAspect(e.target.value)} className="border rounded px-2 py-1 bg-white">
                  {d.kind === 'video' ? <><option value="9:16">9:16 (ריל)</option><option value="16:9">16:9</option></> : <><option value="4:5">4:5</option><option value="1:1">1:1</option><option value="16:9">16:9</option><option value="9:16">9:16</option></>}
                </select>
                <button onClick={d.kind === 'video' ? genVideo : genImage} disabled={!!busy} className="bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-lg px-3 py-1.5 flex items-center gap-1 disabled:opacity-50 whitespace-nowrap">
                  {busy === 'genimg' || busy === 'genvid' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}{d.kind === 'video' ? `צור סרטון עם AI${busy === 'genvid' ? ` ${progress}%` : ''}` : 'צור תמונה עם AI'}</button>
              </div>
              {d.kind === 'video' && <p className="text-xs text-gray-500">סרטון AI לוקח כמה דקות - אפשר להישאר במסך. סרטון שהפקתם בעצמכם - מעלים מוכן.</p>}
            </>)}
        </div>

        {/* ---- formats of one picture ---- */}
        {d.kind === 'image' && d.media[0] && (
          <div className="border rounded-lg p-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-gray-700">כל הפורמטים</span>
              {!locked && <button onClick={makeAll} disabled={!!busy} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold flex items-center gap-1">{busy === 'formats' && <Loader2 className="w-4 h-4 animate-spin" />}צור פורמטים מהתמונה הזו</button>}
              {!locked && brand.logo && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={withLogo} onChange={e => setWithLogo(e.target.checked)} /> עם הלוגו</label>}
            </div>
            <div className="flex flex-wrap gap-3">
              {FORMATS.map(f => (
                <div key={f.key} className="text-xs text-center">
                  {d.formats[f.key] ? <img src={d.formats[f.key]!.url} alt="" className="h-24 rounded border mx-auto" /> : <div className="h-24 w-16 rounded border border-dashed text-gray-300 flex items-center justify-center">—</div>}
                  <div className="text-gray-600 mt-1">{f.label}</div></div>))}
            </div>
            <p className="text-xs text-gray-500">אחרי שהתמונה מאושרת: פייסבוק, אינסטגרם וסטורי מקבלים כל אחד את הצורה שלו (התמונה כולה על רקע מטושטש + הלוגו). בלי זה - נשלחת התמונה כמו שהיא.</p>
          </div>
        )}

        {post && (['fb', 'ig', 'igs'] as Platform[]).some(p => post.results[p]) && (
          <div className="rounded-lg bg-gray-50 border p-2 space-y-1 text-xs">
            {(['fb', 'ig', 'igs'] as Platform[]).map(p => post.results[p] && (
              <div key={p}>{PLATFORM_LABEL[p]}: {post.results[p]!.ok
                ? <>✅ פורסם {post.results[p]!.permalink && <a href={post.results[p]!.permalink} target="_blank" rel="noreferrer" className="text-blue-700 underline">לפוסט</a>}</>
                : post.results[p]!.pending ? <span className="text-amber-700">⏳ {post.results[p]!.error}</span> : <span className="text-red-700">❌ {post.results[p]!.error}</span>}</div>
            ))}
          </div>
        )}
        </div>
        </div>
        <div className="sticky bottom-0 -mx-4 -mb-4 px-4 py-2 bg-white/95 border-t rounded-b-xl space-y-2">
        {post?.error && status === 'failed' && <p className="text-xs text-red-700 bg-red-50 rounded-lg p-2">{post.error}</p>}
        {msg && <p className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}</p>}

        {post && locked && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isFbOnly && igCopy === null && <button onClick={mirrorIg} disabled={!!busy} className="bg-pink-600 text-white font-bold rounded-lg px-3 py-2">{busy === 'ig' ? 'מכין…' : status === 'fb_scheduled' ? '📸 תזמן גם באינסטגרם' : '📸 פרסם גם באינסטגרם'}</button>}
            {isFbOnly && igCopy && <span className="text-xs bg-pink-50 text-pink-800 rounded-lg px-2 py-1">📸 אינסטגרם: {igCopy.status === 'published'
              ? <>פורסם {igCopy.results?.ig?.permalink && <a href={igCopy.results.ig.permalink} target="_blank" rel="noreferrer" className="underline">לפוסט</a>}</>
              : igCopy.status === 'scheduled' ? `יעלה ${igCopy.scheduledAt ? new Date(igCopy.scheduledAt).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}`
              : igCopy.status === 'failed' ? `נכשל - ${igCopy.error || ''}` : igCopy.error || 'טיוטה'}
              {' '}<button onClick={() => { const c = igCopy; onClose(); setTimeout(() => window.dispatchEvent(new CustomEvent('mk-open-post', { detail: c.id })), 0); }} className="underline font-bold">פתח</button></span>}
            <button onClick={duplicate} disabled={!!busy} className="bg-[#075E54] text-white font-bold rounded-lg px-3 py-2">📋 שכפל כפוסט חדש</button>
            {post.imported && <span className="text-xs text-gray-500">⬇ מיובא מהמערכת הישנה / מ-Meta</span>}
            {status === 'fb_scheduled' && <span className="text-xs text-purple-700">פייסבוק תפרסם אותו בעצמה במועד שנקבע; שינוי או ביטול - ב-Meta Business Suite</span>}
          </div>)}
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
      {showLib && <MediaLibrary type={d.kind === 'video' ? 'video' : 'image'} multiple={d.kind === 'carousel'} onPick={fromLibrary} onClose={() => setShowLib(false)} />}
    </div>
  );
}
