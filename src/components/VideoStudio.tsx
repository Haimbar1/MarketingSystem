// 🎬 The video studio for one video idea of the creative agent (Haim, 2026-12-12 — "we create it together:
// plan the script and the words, with Nimrod and Michal from ElevenLabs"). Steps on one card: 1. the script
// (every scene's narration, caption, what is shown, picture / clip, seconds — edit or "✨ שנה לפי הוראה"),
// 2. the voice (נמרוד / מיכל first), 3. per scene "🔊 הקרא" + "🖼️ / 🎬 צור", 4. "🎞️ חבר לסרטון" in the browser
// → watch → "⬆️ העלה לספריית מטא" → ready to add to the ad. Server: server/videoStudio.ts.
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { composeVideo, loadAsset, type CaptionStyle } from '../utils/videoCompose';
import { uploadMedia } from '../utils/mediaUpload';

const EMOTION_OPTS: [string, string][] = [['', '😐 רגיל'], ['excited', '🤩 נלהב'], ['happy', '😊 שמח'], ['surprised', '😮 מופתע'], ['curious', '🤔 סקרן'], ['warm', '🤗 חם ורגוע'], ['whispers', '🤫 לוחש'], ['laughs', '😄 צוחק']];
const MOTION_OPTS: [string, string][] = [['price', '💰 מחיר שקופץ'], ['tags', '🏷️ תגיות / יתרונות'], ['calendar', '📅 יומן עם יד שלוחצת'], ['cta', '👉 כפתור לפעולה']];
const MUSIC_MOODS: [string, string][] = [
  ['⚡ אנרגטי ושמח', 'upbeat energetic modern pop, punchy drums, bright synths, positive, 120 bpm, instrumental'],
  ['🤗 חם ונעים', 'warm acoustic pop, soft guitar, light claps, friendly and optimistic, 100 bpm, instrumental'],
  ['✨ יוקרתי ועדין', 'elegant minimal piano and soft strings, premium, calm, modern, 85 bpm, instrumental'],
  ['🎉 חגיגי', 'festive feel-good pop, brass hits, handclaps, celebratory, 115 bpm, instrumental'],
];
const sceneSec = (s: any) => Math.max(Number(s.seconds) || 4, s.line ? s.line.split(/\s+/).length / 2.5 + 0.6 : 0);

// 💾 the joined film is kept on the server (server/videoReview.ts) — so it survives a refresh and can be sent for approval
async function saveFilm(base: string, blob: Blob, seconds: number, onPct: (p: number) => void) {
  const st = await post(`${base}/film/start`, { size: blob.size, mime: blob.type });
  if (!st?.success) throw new Error(st?.error || 'שמירת הסרטון נכשלה');
  const PIECE = 3 * 1024 * 1024;
  let pos = 0;
  while (pos < blob.size) {
    const r = await fetch(`${base}/film/chunk?uploadId=${st.uploadId}&pos=${pos}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob.slice(pos, pos + PIECE) }).then(x => x.json()).catch(() => null);
    if (r?.success) pos = r.position;
    else if (typeof r?.position === 'number') pos = r.position;
    else throw new Error(r?.error || 'שמירת הסרטון נכשלה (רשת)');
    onPct(Math.round((pos / blob.size) * 100));
  }
  const f = await post(`${base}/film/finish`, { uploadId: st.uploadId, size: blob.size, seconds });
  if (!f?.success) throw new Error(f?.error || 'שמירת הסרטון נכשלה');
  return f;
}

const post = (url: string, body?: any, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

// ▶️ one clear play / stop button for a scene's narration (the browser's own audio bar looked like a broken picture)
function PlayAudio({ id }: { id: string }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  useEffect(() => () => { ref.current?.pause(); if (ref.current?.src) URL.revokeObjectURL(ref.current.src); }, [id]);
  const toggle = async () => {
    if (state === 'playing') { ref.current?.pause(); if (ref.current) ref.current.currentTime = 0; setState('idle'); return; }
    try {
      setState('loading');
      if (!ref.current) { const a = new Audio(URL.createObjectURL(await loadAsset(id))); a.onended = () => setState('idle'); ref.current = a; }
      await ref.current.play(); setState('playing');
    } catch { setState('idle'); }
  };
  return <button onClick={toggle} className="bg-purple-600 hover:bg-purple-700 text-white rounded px-2 py-1 font-bold">{state === 'playing' ? '⏹️ עצור' : state === 'loading' ? '⏳ טוען…' : '▶️ השמע'}</button>;
}

function AssetMedia({ id, kind, className }: { id: string; kind: 'audio' | 'image' | 'video'; className?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { let u = ''; loadAsset(id).then(b => { u = URL.createObjectURL(b); setUrl(u); }).catch(() => {}); return () => { if (u) URL.revokeObjectURL(u); }; }, [id]);
  if (!url) return <span className="text-gray-400">טוען…</span>;
  if (kind === 'audio') return <audio src={url} controls className={className || 'h-8 w-48'} />;
  if (kind === 'video') return <video src={url} muted loop autoPlay playsInline className={className || 'h-32 rounded'} />;
  return <img src={url} alt="" className={className || 'h-32 rounded'} />;
}

// 🔍 A free check of the Gemini key (lists models only, no paid call): which key, does it see Veo
function VeoCheck() {
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  if (!r) return <button disabled={busy} onClick={async () => { setBusy(true); setR(await fetch('/api/video-studio/veo-check').then(x => x.json()).catch(() => ({ error: 'שגיאת רשת' }))); setBusy(false); }} className="underline text-amber-900 font-bold">{busy ? 'בודק…' : '🔍 בדוק את מפתח ה-Gemini'}</button>;
  if (r.error) return <span className="text-red-700">❌ {r.error}</span>;
  return (
    <span className="block mt-1 bg-amber-50 border border-amber-200 rounded p-2 text-gray-800 leading-6">
      <b>המפתח:</b> {r.keySource === 'business' ? `של העסק (מהפורטל, מסתיים ב-${r.keyTail})` : r.keySource === 'platform' ? `הכללי של SmartEsek (מסתיים ב-${r.keyTail}) - לעסק אין מפתח Gemini בפורטל` : 'אין מפתח'}<br />
      {!r.listOk ? <>❌ גוגל לא ענה לרשימת המודלים: {r.listError}</> : <>
        גוגל מראה למפתח הזה {r.models} מודלים. <b>Veo:</b> {r.veo.length ? r.veo.join(', ') : 'אף אחד'}<br />
        {!r.veo.length && <>גוגל לא פותח את Veo למפתח הזה. זה קורה גם בפרויקט ב-Paid tier - למשל בחיוב מראש (Prepaid) או ב-Tier 1 - ואז צריך לבדוק ב-AI Studio את ה-Tier של הפרויקט ואת המכסה (Rate limits) של Veo, או לפנות לגוגל. מנוי Gemini / Google One לא נחשב.</>}
        {!!r.videoLike?.length && <><br /><b>מודלים של וידאו שגוגל כן מראה:</b> {r.videoLike.join(', ')}</>}
        {!!r.all?.length && <details className="mt-1"><summary className="cursor-pointer">כל {r.all.length} המודלים</summary><span dir="ltr" className="block text-[11px] text-gray-600 break-words">{r.all.join(', ')}</span></details>}
      </>}
    </span>
  );
}

export default function VideoStudio({ jobId, idea, disabled, onOutput }: { jobId: number; idea: any; disabled: boolean; onOutput: (out: any) => void }) {
  const base = `/api/agents/jobs/${jobId}/videos/${idea.id}`;
  const [scenes, setScenes] = useState<any[]>(idea.scenes || []);
  const [dirty, setDirty] = useState(false);
  const [voices, setVoices] = useState<any[] | null>(null);
  const [voiceErr, setVoiceErr] = useState('');
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [capStyle, setCapStyleRaw] = useState<CaptionStyle>(() => (localStorage.getItem('mk_caption_style') as CaptionStyle) || 'pop');
  const setCapStyle = (v: CaptionStyle) => { setCapStyleRaw(v); localStorage.setItem('mk_caption_style', v); };
  const [film, setFilm] = useState<{ blob: Blob; url: string } | null>(null);
  const [pct, setPct] = useState(0);
  const polling = useRef(false);
  const [autoJoin, setAutoJoin] = useState(false);
  const [onScene, setOnScene] = useState<{ sid: string; err?: string } | null>(null);
  const [needVoice, setNeedVoice] = useState(false);
  const [filmSave, setFilmSave] = useState<{ state: 'saving' | 'saved' | 'failed'; pct?: number; err?: string } | null>(null);
  const [share, setShare] = useState<{ url: string; copied?: boolean } | null>(null);
  // the saved film comes back after a refresh / from another device
  useEffect(() => {
    if (film || !idea.film?.assetId) return;
    let off = false;
    loadAsset(idea.film.assetId).then(b => { if (!off) setFilm(f => f || { blob: b, url: URL.createObjectURL(b) }); }).catch(() => {});
    return () => { off = true; };
  }, [idea.film?.assetId]);
  const [musicPrompt, setMusicPrompt] = useState<string>(idea.musicPrompt || '');
  useEffect(() => { setMusicPrompt(idea.musicPrompt || ''); }, [idea.musicPrompt]);
  const musicOn = idea.musicOn !== false;

  useEffect(() => { if (!dirty) setScenes(idea.scenes || []); }, [idea]);
  useEffect(() => { fetch('/api/video-studio/voices').then(r => r.json()).then(d => d?.success ? setVoices(d.voices) : setVoiceErr(d?.error || 'שגיאה')).catch(() => setVoiceErr('שגיאת רשת')); }, []);

  const apply = (d: any) => { if (d?.success) { onOutput(d.output); setDirty(false); } else setErr(d?.error || 'שגיאה'); return d; };
  const run = async (label: string, fn: () => Promise<any>) => { setBusy(label); setErr(''); try { await fn(); } finally { setBusy(''); } };
  const save = async () => { if (dirty) apply(await post(base, { scenes }, 'PUT')); };

  const write = () => run(scenes.length ? 'משנה את התסריט…' : 'כותב תסריט…', async () => { apply(await post(`${base}/script`, { instruction, scenes: dirty ? scenes : undefined })); setInstruction(''); });
  // 🎭 one tone for the whole video (next to the voice); a scene can override it
  const toneName = (e: string) => (EMOTION_OPTS.find(([v]) => v === e) || EMOTION_OPTS[0])[1];
  const setVideoTone = (e: string) => run('מעדכן טון…', async () => {
    if ((idea.emotion || '') === e) return;
    const affected = scenes.filter(s => s.audio && !s.emotion).length;
    if (affected && !window.confirm(`לשנות את הטון של הסרטון ל"${toneName(e)}"? ${affected} סצנות שמוקראות בטון של הסרטון יוקראו מחדש ב"🎬 צור את הסרטון" (סצנות עם טון משלהן לא ישתנו).`)) return;
    await save(); apply(await post(base, { emotion: e }, 'PUT'));
  });
  const setVoice = (v: any) => run('בוחר קול…', async () => {
    if (v.name === idea.voice?.name) return;
    if (scenes.some(s => s.audio) && !window.confirm(`להחליף לקול ${v.name}? ההקראות הקיימות יימחקו, ו"🎬 צור את הסרטון" יקריא הכל מחדש בקול החדש (התמונות נשארות).`)) return;
    await save(); apply(await post(base, { voice: v }, 'PUT'));
    if (film) { URL.revokeObjectURL(film.url); setFilm(null); }
  });
  const voiceAll = () => run('מקריא…', async () => {
    await save();
    for (const s of scenes) if (s.line && !s.audio) { const d = apply(await post(`${base}/scenes/${s.id}/voice`)); if (!d?.success) break; }
  });
  // a scene's own button shows its progress / error next to it (they used to show far below, after all the scenes)
  const onOne = (sid: string, label: string, url: string) => run(label, async () => {
    setOnScene({ sid });
    await save();
    const d = apply(await post(url));
    setOnScene(d?.success ? null : { sid, err: d?.error || 'שגיאה' });
  });
  const voiceOne = (sid: string) => onOne(sid, 'מקריא…', `${base}/scenes/${sid}/voice`);
  const visualOne = (s: any) => onOne(s.id, s.kind === 'video' ? 'מתחיל קליפ (1-3 דקות)…' : 'יוצר תמונה… (כ-15 שניות)', `${base}/scenes/${s.id}/visual`);

  // clips in the making → poll every 10s
  const generating = (idea.scenes || []).filter((s: any) => s.clip?.state === 'generating');
  useEffect(() => {
    if (!generating.length) return;
    const t = setInterval(async () => {
      if (polling.current) return; polling.current = true;
      try { for (const s of generating) { const d = await post(`${base}/scenes/${s.id}/poll`); if (d?.success) onOutput(d.output); } } finally { polling.current = false; }
    }, 10000);
    return () => clearInterval(t);
  }, [generating.map((s: any) => s.id).join()]);
  // the uploaded video being processed by Meta
  useEffect(() => {
    if (idea.video?.state !== 'processing') return;
    const t = setInterval(async () => { const d = await post(`${base}/poll`); if (d?.success) onOutput(d.output); }, 8000);
    return () => clearInterval(t);
  }, [idea.video?.state]);

  const edit = (i: number, patch: any) => { setScenes(sc => sc.map((s, k) => (k === i ? { ...s, ...patch } : s))); setDirty(true); };
  const move = (i: number, d: number) => { setScenes(sc => { const n = [...sc]; const j = i + d; if (j < 0 || j >= n.length) return sc; [n[i], n[j]] = [n[j], n[i]]; return n; }); setDirty(true); };
  const hasVisual = (s: any) => s.kind === 'motion' || !!s.visualAsset;
  const musicReady = !musicOn || !!idea.music;
  const ready = scenes.length > 0 && !dirty && scenes.every(s => (!s.line || s.audio) && hasVisual(s)) && musicReady;
  const totalSec = scenes.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  const makeMusic = (prompt?: string) => post(`${base}/music`, { prompt: prompt ?? musicPrompt, seconds: Math.round(scenes.reduce((a, s) => a + sceneSec(s), 0) + 2) });
  const musicNow = (prompt?: string) => run('יוצר מוזיקה ב-ElevenLabs… (עד דקה)', async () => { await save(); apply(await makeMusic(prompt)); });

  const join = () => run('מחבר את הסרטון - השאירו את הלשונית פתוחה וגלויה…', async () => {
    setPct(0);
    try {
      const list = await Promise.all(scenes.map(async s => ({
        kind: s.kind === 'motion' ? 'motion' as const : s.visualAsset.kind, visual: s.kind === 'motion' ? null : await loadAsset(s.visualAsset.assetId), audio: s.audio ? await loadAsset(s.audio.assetId) : null,
        seconds: Number(s.seconds) || 4, caption: idea.captions === false ? '' : s.caption, motion: s.motion, confetti: !!s.confetti,
      })));
      const colors = (await fetch('/api/brand').then(r => r.json()).catch(() => null))?.brand?.colors;
      const music = musicOn && idea.music ? await loadAsset(idea.music.assetId) : null;
      const blob = await composeVideo(list, idea.aspect === '16:9' ? '16:9' : '9:16', setPct, { style: capStyle, brand: capStyle === 'brand' ? colors : undefined }, { music, colors });
      if (film) URL.revokeObjectURL(film.url);
      setFilm({ blob, url: URL.createObjectURL(blob) });
      setShare(null);
      keepFilm(blob);
    } catch (e: any) { setErr(e?.message || 'החיבור נכשל'); }
  });
  // 🎬 one button for everything after the script (Haim, 2026-12-12 — "no clear place to tell it to make the video
  // after we wrote the script"): save → read every scene → make every picture / start every clip → join.
  const makeAll = () => {
    if (!idea.voice) { setNeedVoice(true); setErr('קודם בוחרים קול למעלה (🎙️ הקול) - ואז שוב "צור את הסרטון".'); return; }
    return run('מכין את הסרטון…', async () => {
      if (dirty) { const d = apply(await post(base, { scenes }, 'PUT')); if (!d?.success) return; }
      let cur: any[] = scenes;
      const take = (d: any) => { const sc = d?.output?.videoIdeas?.find((v: any) => v.id === idea.id)?.scenes; if (sc) cur = sc; };
      for (let i = 0; i < cur.length; i++) {
        const sid = cur[i].id;
        if (cur[i].line && !cur[i].audio) {
          setBusy(`מקריא סצנה ${i + 1} מתוך ${cur.length}…`);
          const d = apply(await post(`${base}/scenes/${sid}/voice`)); if (!d?.success) return; take(d);
        }
        const sc = cur.find(x => x.id === sid);
        if (sc && sc.kind !== 'motion' && !sc.visualAsset && sc.clip?.state !== 'generating') {
          setBusy(sc.kind === 'video' ? `מתחיל קליפ לסצנה ${i + 1}…` : `יוצר תמונה לסצנה ${i + 1} מתוך ${cur.length}…`);
          const d = apply(await post(`${base}/scenes/${sid}/visual`)); if (!d?.success) return; take(d);
        }
      }
      if (musicOn && !idea.music) { setBusy('יוצר מוזיקה ב-ElevenLabs… (עד דקה)'); const d = apply(await makeMusic()); if (!d?.success) return; }
      setAutoJoin(true); // joins as soon as everything is ready (clips take 1-3 minutes)
    });
  };
  useEffect(() => { if (autoJoin && ready && !busy) { setAutoJoin(false); join(); } }, [autoJoin, ready, busy]);
  const voiced = scenes.filter(s => !s.line || s.audio).length, shown = scenes.filter(hasVisual).length;

  const keepFilm = async (blob: Blob) => {
    setFilmSave({ state: 'saving', pct: 0 });
    try {
      const f = await saveFilm(base, blob, Math.round(scenes.reduce((a, s) => a + sceneSec(s), 0)), p => setFilmSave({ state: 'saving', pct: p }));
      onOutput(f.output); setFilmSave({ state: 'saved' });
    } catch (e: any) { setFilmSave({ state: 'failed', err: e?.message || 'שמירה נכשלה' }); }
  };
  const makeLink = () => run('מכין קישור…', async () => {
    const d = await post(`${base}/film/share`);
    if (!d?.success) { setErr(d?.error || 'שגיאה'); return; }
    let copied = false;
    try { await navigator.clipboard.writeText(d.url); copied = true; } catch { /* no clipboard */ }
    setShare({ url: d.url, copied });
  });
  const checkAnswer = () => run('בודק אם יש תשובה…', async () => {
    const d = await fetch(`/api/agents/jobs/${jobId}`).then(r => r.json()).catch(() => null);
    if (d?.job?.output) onOutput(d.job.output);
  });
  const review = idea.film && idea.review?.assetId === idea.film.assetId ? idea.review : null;
  const fmt = (iso: string) => new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

  const upload = () => run('מעלה לספריית הסרטונים של מטא…', async () => {
    if (!film) return;
    const ext = film.blob.type.includes('mp4') ? 'mp4' : 'webm';
    try {
      const m = await uploadMedia(new File([film.blob], `${idea.title || 'video'}.${ext}`, { type: film.blob.type }), (p, st) => setBusy(st === 'processing' ? 'מטא מעבדת את הסרטון…' : `מעלה… ${p}%`));
      if (m.type !== 'video') throw new Error('ההעלאה נכשלה');
      apply(await post(`${base}/uploaded`, { videoId: m.id }));
    } catch (e: any) { setErr(e?.message || 'ההעלאה נכשלה'); }
  });

  return (
    <div className="border border-purple-200 bg-purple-50/40 rounded-lg p-3 space-y-3 text-xs">
      <div>
        <b className="text-sm">🎬 {idea.title}</b> <span className="bg-gray-100 rounded px-1.5">{idea.aspect}</span> <span className="text-gray-500">→ {idea.adName}</span>
        {idea.hook && <p className="text-gray-600 mt-1"><b>שנייה ראשונה:</b> {idea.hook}</p>}
        {idea.script && <p className="text-gray-600 whitespace-pre-wrap">{idea.script}</p>}
      </div>

      {/* the voice */}
      <div className={`space-y-1 ${needVoice && !idea.voice ? 'ring-2 ring-red-400 rounded p-1' : ''}`}>
        <b>🎙️ הקול</b>
        {voiceErr && <p className="text-red-700">{voiceErr}</p>}
        {!voices && !voiceErr && <p className="text-gray-500">טוען קולות מ-ElevenLabs…</p>}
        {voices && (
          <div className="flex flex-wrap gap-1.5 items-center">
            {voices.filter(v => v.suggested).map(v => (
              <button key={v.id} disabled={disabled || !!busy} onClick={() => setVoice(v)} className={`rounded-full px-3 py-1 border ${idea.voice?.name === v.name ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-gray-300'}`}>{v.name}{v.labels?.gender === 'male' ? ' · גבר' : v.labels?.gender === 'female' ? ' · אישה' : ''}{v.own ? '' : ' (מהספרייה)'}</button>
            ))}
            <select disabled={disabled || !!busy} value="" onChange={e => { const v = voices.find(x => x.id === e.target.value); if (v) setVoice(v); }} className="border border-gray-300 rounded px-1 py-0.5">
              <option value="">קול אחר…</option>
              {voices.filter(v => !v.suggested).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            {voices.some(v => v.suggested) ? null : <span className="text-amber-700">נמרוד ומיכל לא נמצאו בחשבון ElevenLabs - אפשר לבחור קול אחר</span>}
            {voices.filter(v => v.suggested && v.preview).map(v => <span key={`p${v.id}`} className="flex items-center gap-1">{v.name}: <audio src={v.preview} controls className="h-6 w-32" /></span>)}
          </div>
        )}
        {idea.voice && <p className="text-gray-600">נבחר: <b>{idea.voice.name}</b></p>}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <b>🎭 טון לכל הסרטון:</b>
          {EMOTION_OPTS.map(([v, l]) => (
            <button key={v || 'none'} disabled={disabled || !!busy} onClick={() => setVideoTone(v)} className={`rounded-full px-2.5 py-0.5 border ${(idea.emotion || '') === v ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-purple-300 hover:bg-purple-50'}`}>{l}</button>
          ))}
        </div>
        <p className="text-gray-500">כל הסצנות מוקראות בטון הזה, אלא אם בחרתם לסצנה טון אחר (בתוך הסצנה).</p>
      </div>

      {/* the music */}
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <b>🎵 מוזיקת רקע</b>
          <label className="flex items-center gap-1"><input type="checkbox" checked={musicOn} disabled={disabled || !!busy} onChange={async e => apply(await post(base, { musicOn: e.target.checked }, 'PUT'))} /> עם מוזיקה (יורדת אוטומטית מתחת לקריין)</label>
        </div>
        {musicOn && <>
          <div className="flex flex-wrap gap-1.5">
            {MUSIC_MOODS.map(([l, p]) => <button key={l} disabled={disabled || !!busy} onClick={() => setMusicPrompt(p)} className={`rounded-full px-2.5 py-0.5 border ${musicPrompt === p ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-purple-300 hover:bg-purple-50'}`}>{l}</button>)}
          </div>
          <div className="flex gap-2">
            <input value={musicPrompt} disabled={disabled} onChange={e => setMusicPrompt(e.target.value)} dir="ltr" placeholder="upbeat warm acoustic pop, light percussion…" className="flex-1 border border-gray-300 rounded p-1" />
            <button disabled={disabled || !!busy} onClick={() => musicNow()} className="bg-white border border-purple-300 hover:bg-purple-50 rounded px-2 py-1 disabled:opacity-40">{idea.music ? '🔄 צור מוזיקה אחרת' : '🎵 צור מוזיקה'}</button>
            {idea.music && <PlayAudio key={idea.music.assetId} id={idea.music.assetId} />}
          </div>
          <p className="text-gray-500">{idea.music ? `נוצרה מוזיקה של ${idea.music.seconds} שניות (נחזרת אם הסרטון ארוך יותר).` : 'אם לא תיצרו - "🎬 צור את הסרטון" יוצר אותה לבד. ElevenLabs Music, אינסטרומנטלי.'}</p>
        </>}
      </div>

      {/* the script */}
      <div className="space-y-2">
        <div className="flex items-center justify-between"><b>📝 התסריט {scenes.length ? `(${scenes.length} סצנות, ~${totalSec} שניות)` : ''}</b>
          <label className="flex items-center gap-1"><input type="checkbox" checked={idea.captions !== false} disabled={disabled || !!busy} onChange={async e => apply(await post(base, { captions: e.target.checked }, 'PUT'))} /> כתוביות על המסך</label>
        </div>
        {idea.notes && <p className="text-gray-600">💭 {idea.notes}</p>}
        {scenes.map((s, i) => (
          <div key={s.id} className="bg-white border border-gray-200 rounded p-2 space-y-1">
            <div className="flex items-center gap-2">
              <b>סצנה {i + 1}</b>
              <select value={s.kind} disabled={disabled} onChange={e => edit(i, { kind: e.target.value })} className="border border-gray-300 rounded px-1">
                <option value="image">🖼️ תמונת AI (זול)</option><option value="motion">🎨 גרפיקה מונפשת (חינם)</option><option value="video">🎬 קליפ AI (כמה דולרים)</option>
              </select>
              <input type="number" min={2} max={8} value={s.seconds} disabled={disabled} onChange={e => edit(i, { seconds: Number(e.target.value) })} className="w-12 border border-gray-300 rounded px-1" /> שניות
              <span className="mr-auto flex gap-1">
                <button disabled={disabled} onClick={() => move(i, -1)}>▲</button><button disabled={disabled} onClick={() => move(i, 1)}>▼</button>
                <button disabled={disabled} onClick={() => { setScenes(sc => sc.filter((_, k) => k !== i)); setDirty(true); }} className="text-red-600">🗑️</button>
              </span>
            </div>
            <label className="block">🗣️ מה אומרים
              <textarea value={s.line} disabled={disabled} onChange={e => edit(i, { line: e.target.value })} rows={2} className="w-full border border-gray-300 rounded p-1" />
            </label>
            <label className="block">💬 כתובית
              <input value={s.caption || ''} disabled={disabled} onChange={e => edit(i, { caption: e.target.value })} className="w-full border border-gray-300 rounded p-1" />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <span>🎭 טון:</span>
              <select value={s.emotion || ''} disabled={disabled} onChange={e => edit(i, { emotion: e.target.value })} className={`border rounded px-1 ${s.emotion ? 'border-purple-500 bg-purple-50 font-bold' : 'border-gray-300'}`}>
                <option value="">כמו הסרטון ({toneName(idea.emotion || '')})</option>
                <option value="neutral">😐 רגיל (בלי טון)</option>
                {EMOTION_OPTS.filter(([v]) => v).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {s.emotion && <span className="text-purple-700">טון משלה</span>}
              <label className="flex items-center gap-1"><input type="checkbox" checked={!!s.confetti} disabled={disabled} onChange={e => edit(i, { confetti: e.target.checked })} /> 🎉 קונפטי</label>
            </div>
            {s.kind === 'motion' ? (
              <div className="bg-purple-50 border border-purple-200 rounded p-2 space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span>🎨 תבנית:</span>
                  {MOTION_OPTS.map(([v, l]) => <button key={v} disabled={disabled} onClick={() => edit(i, { motion: { ...(s.motion || {}), type: v } })} className={`rounded-full px-2 py-0.5 border ${(s.motion?.type || 'cta') === v ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-purple-300'}`}>{l}</button>)}
                </div>
                <label className="block">כותרת<input value={s.motion?.title || ''} disabled={disabled} onChange={e => edit(i, { motion: { ...(s.motion || { type: 'cta' }), title: e.target.value } })} className="w-full border border-gray-300 rounded p-1" /></label>
                {s.motion?.type === 'price' && (
                  <div className="flex gap-2">
                    <label>מחיר ₪<input value={s.motion?.price || ''} disabled={disabled} onChange={e => edit(i, { motion: { ...s.motion, price: e.target.value } })} className="w-20 border border-gray-300 rounded p-1 mr-1" dir="ltr" /></label>
                    <label>מחיר קודם ₪ (לא חובה)<input value={s.motion?.oldPrice || ''} disabled={disabled} onChange={e => edit(i, { motion: { ...s.motion, oldPrice: e.target.value } })} className="w-20 border border-gray-300 rounded p-1 mr-1" dir="ltr" /></label>
                  </div>
                )}
                {s.motion?.type === 'tags' && (
                  <label className="block">תגיות (שורה לכל תגית, עד 4)
                    <textarea value={(s.motion?.items || []).join('\n')} disabled={disabled} onChange={e => edit(i, { motion: { ...s.motion, items: e.target.value.split('\n').slice(0, 4) } })} rows={3} className="w-full border border-gray-300 rounded p-1" />
                  </label>
                )}
                {(s.motion?.type || 'cta') === 'cta' && <label className="block">טקסט הכפתור<input value={s.motion?.button || ''} disabled={disabled} onChange={e => edit(i, { motion: { ...(s.motion || { type: 'cta' }), button: e.target.value } })} placeholder="לקביעת תור" className="w-full border border-gray-300 rounded p-1" /></label>}
                <p className="text-gray-500">נוצר בצבעי המותג בזמן החיבור לסרטון - לא צריך ליצור תמונה.</p>
              </div>
            ) : (
              <label className="block">👁️ מה רואים (באנגלית, להוראת ה-AI)
                <textarea value={s.visual} disabled={disabled} onChange={e => edit(i, { visual: e.target.value })} rows={2} dir="ltr" className="w-full border border-gray-300 rounded p-1" />
              </label>
            )}
            {!dirty && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {s.audio ? <PlayAudio key={s.audio.assetId} id={s.audio.assetId} /> : null}
                {s.audio?.model && s.audio.model !== 'eleven_v3' && <span className="text-amber-800" title={s.audio.fallbackWhy || ''}>⚠️ הוקרא במודל הישן של ElevenLabs - בלי טון{s.audio.fallbackWhy ? ` (eleven_v3 ענה: ${s.audio.fallbackWhy})` : ''}</span>}
                <button disabled={disabled || !!busy || !idea.voice} title={!idea.voice ? 'קודם בוחרים קול למעלה' : busy ? 'מחכה שהפעולה הנוכחית תסתיים' : ''} onClick={() => voiceOne(s.id)} className="bg-white border border-purple-300 hover:bg-purple-50 rounded px-2 py-1 disabled:opacity-40 disabled:cursor-not-allowed">{s.audio ? '🔄 הקרא מחדש' : '🔊 הקרא'}</button>
                {s.kind === 'motion' ? <span className="text-purple-700">🎨 גרפיקה מונפשת - תופיע בחיבור לסרטון</span> : <>
                {s.visualAsset ? <AssetMedia id={s.visualAsset.assetId} kind={s.visualAsset.kind} /> : null}
                {s.clip?.state === 'generating'
                  ? <span className="flex items-center gap-1 text-purple-700"><Loader2 className="w-3 h-3 animate-spin" /> הקליפ בהכנה…</span>
                  : <button disabled={disabled || !!busy} title={busy ? 'מחכה שהפעולה הנוכחית תסתיים' : ''} onClick={() => visualOne(s)} className="bg-white border border-purple-300 hover:bg-purple-50 rounded px-2 py-1 disabled:opacity-40 disabled:cursor-not-allowed">{s.kind === 'video' ? '🎬' : '🖼️'} {s.visualAsset ? 'צור שוב' : 'צור'}</button>}
                </>}
                {onScene?.sid === s.id && busy && <span className="text-purple-800 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> {busy}</span>}
                {onScene?.sid === s.id && onScene.err && <span className="text-red-700">❌ {onScene.err}</span>}
                {s.clip?.state === 'failed' && <span className="text-red-700">{s.clip.error}</span>}
                {s.clip?.state === 'fallback' && <span className="text-amber-800">ℹ️ {s.clip.error} <VeoCheck /></span>}
              </div>
            )}
          </div>
        ))}
        {dirty && <button onClick={() => run('שומר…', save)} disabled={!!busy} className="bg-purple-600 text-white rounded px-3 py-1.5 font-bold">💾 שמור את השינויים</button>}
        {!disabled && (
          <div className="flex gap-2">
            <input value={instruction} onChange={e => setInstruction(e.target.value)} placeholder={scenes.length ? 'מה לשנות? למשל "פתיחה עם שאלה", "קצר יותר", "להדגיש את המחיר"' : 'הנחיה לתסריט (לא חובה)'} className="flex-1 border border-gray-300 rounded p-1.5" />
            <button onClick={write} disabled={!!busy} className="bg-purple-600 hover:bg-purple-700 text-white rounded px-3 py-1.5 font-bold">{scenes.length ? '✨ שנה לפי הוראה' : '✨ כתוב תסריט'}</button>
          </div>
        )}
        {scenes.length > 0 && !dirty && idea.voice && scenes.some(s => s.line && !s.audio) && !disabled && <button onClick={voiceAll} disabled={!!busy} className="bg-white border border-purple-300 rounded px-3 py-1.5">🔊 הקרא את כל הסצנות</button>}
      </div>

      {busy && <p className="flex items-center gap-2 text-purple-800"><Loader2 className="w-4 h-4 animate-spin" /> {busy}{busy.startsWith('מחבר') ? ` ${pct}%` : ''}</p>}
      {err && <p className="text-red-700 bg-red-50 rounded p-2">{err}</p>}

      {/* make, watch, upload */}
      {scenes.length > 0 && !disabled && (
        <div className="border-t border-purple-200 pt-2 space-y-2">
          <b className="text-sm">🎬 יצירת הסרטון</b>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-gray-700">
            <span>{idea.voice ? '✔️' : '⬜'} קול{idea.voice ? `: ${idea.voice.name}` : ''}</span>
            <span>{voiced === scenes.length ? '✔️' : '⬜'} הקראה {voiced}/{scenes.length}</span>
            <span>{shown === scenes.length ? '✔️' : '⬜'} תמונות / קליפים {shown}/{scenes.length}{generating.length ? ` (${generating.length} קליפים בהכנה)` : ''}</span>
            {musicOn && <span>{idea.music ? '✔️' : '⬜'} מוזיקה</span>}
            <span>{film ? '✔️' : '⬜'} חיבור לסרטון</span>
          </div>
          {idea.captions !== false && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-gray-700">✨ כתוביות:</span>
              {([['pop', '🌈 צבעוני עם אפקטים'], ['brand', '🎨 בצבעי המותג'], ['classic', '⬛ פשוט']] as [CaptionStyle, string][]).map(([v, l]) => (
                <button key={v} onClick={() => setCapStyle(v)} className={`rounded-full px-2.5 py-0.5 border ${capStyle === v ? 'bg-purple-700 text-white border-purple-700' : 'bg-white border-purple-300 hover:bg-purple-50'}`}>{l}</button>
              ))}
              {film && <span className="text-gray-500">(אחרי שינוי - "🎞️ חבר שוב לסרטון")</span>}
            </div>
          )}
          {!ready && (
            <button onClick={makeAll} disabled={!!busy || autoJoin} className="w-full bg-purple-700 hover:bg-purple-800 text-white rounded-lg px-4 py-2.5 font-bold text-sm disabled:opacity-60">
              {autoJoin ? '⏳ מחכה לקליפים - הסרטון יחובר לבד כשיהיו מוכנים' : '🎬 צור את הסרטון'}
            </button>
          )}
          {!ready && !autoJoin && <p className="text-gray-500">מקריא את כל הסצנות בקול שבחרתם, יוצר לכל סצנה תמונה / קליפ, יוצר מוזיקה, ומחבר לסרטון. השאירו את הלשונית פתוחה.</p>}
          {ready && <button onClick={join} disabled={!!busy} className="w-full bg-purple-700 hover:bg-purple-800 text-white rounded-lg px-4 py-2.5 font-bold text-sm">🎞️ {film ? 'חבר שוב לסרטון' : 'חבר לסרטון'}</button>}
          {film && (
            <div className="space-y-2">
              <video src={film.url} controls playsInline className="max-h-96 rounded border" />
              <div className="text-gray-700">
                {filmSave?.state === 'saving' ? <span className="text-purple-800">💾 שומר את הסרטון… {filmSave.pct || 0}%</span>
                  : filmSave?.state === 'failed' ? <span className="text-red-700">❌ הסרטון לא נשמר: {filmSave.err} <button onClick={() => keepFilm(film.blob)} className="underline font-bold">נסה שוב</button></span>
                  : idea.film ? <span>💾 הסרטון שמור במערכת ({fmt(idea.film.at)}) - נשאר גם אחרי רענון, בלי להעלות למטא.</span> : null}
              </div>
              {idea.film && filmSave?.state !== 'saving' && (
                <div className="bg-white border border-purple-200 rounded p-2 space-y-1.5">
                  <b>👀 אישור של בעל העסק</b>
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={makeLink} disabled={!!busy} className="bg-purple-700 hover:bg-purple-800 text-white rounded px-3 py-1.5 font-bold">🔗 קישור לאישור</button>
                    {share && <>
                      <a href={`https://wa.me/?text=${encodeURIComponent(`היי, הכנו סרטון למודעה "${idea.title || ''}" 🎬\nאפשר לצפות ולאשר (או לבקש שינויים) כאן:\n${share.url}`)}`} target="_blank" rel="noreferrer" className="bg-[#25D366] text-white rounded px-3 py-1.5 font-bold">שלח בוואטסאפ</a>
                      <a href={share.url} target="_blank" rel="noreferrer" className="underline">פתח את הדף</a>
                      <span className="text-gray-500">{share.copied ? '✔️ הקישור הועתק' : ''}</span>
                    </>}
                    <button onClick={checkAnswer} disabled={!!busy} className="mr-auto text-purple-800 underline">🔄 בדוק תשובה</button>
                  </div>
                  {share && <input readOnly value={share.url} onFocus={e => e.target.select()} dir="ltr" className="w-full border border-gray-200 rounded p-1 text-[11px] text-gray-600" />}
                  {!review || review.state === 'pending' ? <p className="text-gray-500">⏳ עוד לא התקבלה תשובה. הקישור תמיד מראה את הגרסה האחרונה ששמרתם (בתוקף 60 יום).</p>
                    : review.state === 'approved' ? <p className="bg-green-50 text-green-800 rounded p-2 font-bold">✅ אושר{review.name ? ` ע"י ${review.name}` : ''} · {fmt(review.at)}</p>
                    : <div className="bg-amber-50 text-amber-900 rounded p-2"><b>✏️ ביקש/ה שינויים{review.name ? ` (${review.name})` : ''} · {fmt(review.at)}</b><p className="whitespace-pre-wrap">{review.note}</p>
                      <button onClick={() => setInstruction(review.note)} className="underline mt-1">✨ להעביר את הבקשה ל"שנה לפי הוראה"</button></div>}
                </div>
              )}
              {idea.video?.state === 'processing' ? <p className="text-purple-800">⏳ מטא מעבדת את הסרטון…</p>
                : idea.video?.state === 'ready' ? null
                : <button onClick={upload} disabled={!!busy} className="bg-[#075E54] text-white rounded-lg px-4 py-2 font-bold">⬆️ מאשר - העלה לספריית מטא</button>}
            </div>
          )}
        </div>
      )}
      {idea.video?.state === 'ready' && <p className="text-green-800 bg-green-50 rounded p-2">✅ הסרטון בספריית מטא. סמנו אותו למטה ("להשתמש") כדי להוסיף אותו למודעה.</p>}
      {idea.video?.state === 'failed' && <p className="text-red-700">{idea.video.error}</p>}
    </div>
  );
}
