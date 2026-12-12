// 🎨 The creative agent's screen (Haim, 2026-12-11): the agent's picture concepts per ad (size, prompt,
// why), "🎨 צור תמונה" per concept (one AI picture at a time, straight into the ad account's library),
// tick the pictures to use → added to the existing ad (default; Meta picks) or new PAUSED ads next to the old ones. Video ideas are a
// written brief for shooting. Server: server/creativeAgent.ts.
import ReusedBar from './ReusedBar';
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import VideoStudio from './VideoStudio';
import { renderFormat } from '../utils/organicImage';
import { uploadMedia } from '../utils/mediaUpload';

const perfText = (p: any) => (p?.spendIls ? `₪${p.spendIls.toLocaleString('he-IL')} · ${p.leads} לידים${p.cplIls ? ` · ₪${p.cplIls} לליד` : ''}${p.active ? ` · פעילה ב-${p.active} מודעות` : ''}` : 'עוד לא רצה');
const SRC: Record<string, string> = { ai: 'נוצרה ב-AI', resize: 'התאמת מידה', meta: 'רצה במודעות', upload: 'הועלתה' };

// 🖼️ pictures from the gallery: the agent's picks (by fit and past results) + "בחר מהגלריה"
function GalleryPicks({ job, picked, setPicked, disabled, onOutput }: { job: any; picked: Record<string, boolean>; setPicked: (f: (p: Record<string, boolean>) => Record<string, boolean>) => void; disabled: boolean; onOutput: (o: any) => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[] | null>(null);
  const [aspect, setAspect] = useState('');
  const [adId, setAdId] = useState(job.input?.ads?.[0]?.adId || '');
  const [err, setErr] = useState('');
  const picks = job.output?.galleryPicks || [];
  const ads = job.input?.ads || [];
  const openPicker = async () => {
    setOpen(true); setErr('');
    if (!items) { const d = await fetch('/api/gallery').then(r => r.json()).catch(() => null); d?.success ? setItems(d.items) : setErr(d?.error || 'שגיאה'); }
  };
  const choose = async (hash: string) => {
    const d = await post(`/api/agents/jobs/${job.id}/gallery-pick`, { hash, adId });
    if (d?.success) { onOutput(d.output); setPicked(p => ({ ...p, [`gal:${hash}:${adId}`]: true })); } else setErr(d?.error || 'שגיאה');
  };
  if (!picks.length && disabled) return null;
  return (
    <div className="border border-amber-200 bg-amber-50/50 rounded-lg p-3 space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <b className="text-sm">🖼️ מהגלריה</b>
        {!disabled && <button onClick={() => (open ? setOpen(false) : openPicker())} className="bg-white border border-amber-300 rounded px-2 py-1">{open ? 'סגור' : '🖼️ בחר מהגלריה'}</button>}
      </div>
      {picks.length === 0 && <p className="text-gray-600">הסוכן לא מצא בגלריה תמונה שמתאימה לבקשה הזו - אפשר לבחור בעצמכם.</p>}
      <div className="flex flex-wrap gap-2">
        {picks.map((g: any) => {
          const k = `gal:${g.hash}:${g.adId}`;
          return (
            <label key={k} className={`border-2 rounded-lg p-1 w-44 cursor-pointer bg-white ${picked[k] ? 'border-green-600' : 'border-transparent'}`}>
              {g.url ? <img src={g.url} alt="" className="h-32 rounded mx-auto" /> : <div className="h-32 bg-gray-100 rounded" />}
              <div className="mt-1 space-y-0.5">
                <div><span className="bg-gray-100 rounded px-1">{g.aspect}</span> → {g.adName}</div>
                <div className="text-gray-700">📊 {perfText(g.perf)}</div>
                {g.why && <div className="text-gray-600">💭 {g.why}</div>}
                <div className="flex items-center gap-1"><input type="checkbox" checked={!!picked[k]} disabled={disabled} onChange={e => setPicked(p => ({ ...p, [k]: e.target.checked }))} /> להשתמש</div>
              </div>
            </label>
          );
        })}
      </div>
      {open && (
        <div className="bg-white border border-amber-200 rounded p-2 space-y-2">
          <div className="flex flex-wrap gap-2 items-center">
            <span>למודעה:</span>
            <select value={adId} onChange={e => setAdId(e.target.value)} className="border border-gray-300 rounded px-1">{ads.map((a: any) => <option key={a.adId} value={a.adId}>{a.name}</option>)}</select>
            <span>מידה:</span>
            {['', '4:5', '9:16', '1:1', '1.91:1'].map(a => <button key={a} onClick={() => setAspect(a)} className={`rounded-full px-2 py-0.5 border ${aspect === a ? 'bg-amber-500 text-white border-amber-500' : 'border-gray-300'}`}>{a || 'הכל'}</button>)}
          </div>
          {!items && !err && <p className="text-gray-500 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> טוען את הגלריה והתוצאות…</p>}
          {items && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-96 overflow-y-auto">
              {items.filter(g => !aspect || g.aspect === aspect).map(g => (
                <button key={g.hash} onClick={() => choose(g.hash)} className="border border-gray-200 rounded p-1 text-right hover:border-amber-500">
                  {g.url ? <img src={g.url} alt="" className="h-24 w-full object-contain rounded" /> : <div className="h-24 bg-gray-100 rounded" />}
                  <div className="truncate">{g.aspect} · {SRC[g.source] || g.source}</div>
                  <div className="text-gray-600">{perfText(g.perf)}</div>
                </button>
              ))}
              {items.length === 0 && <p className="text-gray-500 col-span-3">הגלריה ריקה עדיין - כל תמונה שתיווצר כאן תישמר בה.</p>}
            </div>
          )}
          <p className="text-gray-500">לחיצה על תמונה מוסיפה אותה לרשימה למעלה, מסומנת לשימוש במודעה שנבחרה.</p>
        </div>
      )}
      {err && <p className="text-red-700">{err}</p>}
    </div>
  );
}

// the page's own fetch carries the session; an <img src> wouldn't
function SourceThumb({ hash }: { hash: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { let u = ''; fetch(`/api/agents/source-image/${hash}`).then(r => (r.ok ? r.blob() : null)).then(b => { if (b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {}); return () => { if (u) URL.revokeObjectURL(u); }; }, [hash]);
  return url ? <img src={url} alt="" className="h-12 rounded border" /> : <span className="h-12 w-9 bg-gray-100 rounded inline-block" />;
}

// 📐 the sizes an ad lacks, made from its own pictures (no new picture needed)
const SIZE: Record<string, [number, number]> = { '4:5': [1080, 1350], '9:16': [1080, 1920], '1:1': [1080, 1080] };
function ResizeBox({ jobId, onOutput, onMade, onAttach, attachCount }: { jobId: number; onOutput: (o: any) => void; onMade: (keys: string[]) => void; onAttach: () => void; attachCount: number }) {
  const [ads, setAds] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState('');
  const [made, setMade] = useState(0);
  const load = () => fetch(`/api/agents/jobs/${jobId}/resize-sources`).then(r => r.json()).then(d => {
    if (!d?.success) return setErr(d?.error || 'שגיאה');
    setAds(d.ads);
    // every missing size of every picture is ticked to start with
    const s: Record<string, boolean> = {};
    for (const a of d.ads) for (const i of a.images.slice(0, 4)) for (const asp of a.missing) s[`${a.adId}|${i.hash}|${asp}`] = true;
    setSel(s);
  }).catch(() => setErr('שגיאת רשת'));
  useEffect(() => { load(); }, [jobId]);
  const makeOne = async (ad: any, hash: string, aspect: string) => {
    const blob = await fetch(`/api/agents/source-image/${hash}`).then(r => { if (!r.ok) throw new Error('לא הצלחתי לקרוא את התמונה הקיימת'); return r.blob(); });
    const img = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d')!.drawImage(img, 0, 0);
    const el = new Image(); el.src = c.toDataURL('image/jpeg', 0.95); await el.decode();
    const [w, h] = SIZE[aspect];
    const out = await renderFormat(el, w, h, null);
    const m = await uploadMedia(new File([out], `resize-${aspect.replace(':', 'x')}-${hash.slice(0, 6)}.jpg`, { type: 'image/jpeg' }), () => {});
    if (m.type !== 'image') throw new Error('ההעלאה נכשלה');
    const d = await post(`/api/agents/jobs/${jobId}/resized`, { adId: ad.adId, aspect, hash: m.hash, url: m.thumb.startsWith('blob:') ? null : m.thumb, fromHash: hash });
    if (!d?.success) throw new Error(d?.error || 'שגיאה');
    onOutput(d.output);
    const concept = (d.output?.concepts || []).find((x: any) => x.resized && (x.images || []).some((i: any) => i.hash === m.hash));
    return concept ? `${concept.id}:${m.hash}` : '';
  };
  const makeAll = async () => {
    const todo = (ads || []).flatMap(a => a.images.slice(0, 4).flatMap((i: any) => a.missing.filter((asp: string) => sel[`${a.adId}|${i.hash}|${asp}`]).map((asp: string) => ({ a, hash: i.hash, asp }))));
    if (!todo.length) return;
    setErr(''); const keys: string[] = []; const fails: string[] = [];
    for (let n = 0; n < todo.length; n++) {
      setProgress(`יוצר ${n + 1} מתוך ${todo.length}…`);
      try { const k = await makeOne(todo[n].a, todo[n].hash, todo[n].asp); if (k) keys.push(k); }
      catch (e: any) { fails.push(`${todo[n].asp}: ${e?.message || 'שגיאה'}`); }
    }
    setProgress('');
    if (keys.length) { onMade(keys); setMade(m => m + keys.length); }
    if (fails.length) setErr(`לא נוצרו ${fails.length}: ${fails.join(' · ')}`);
    load();
  };
  if (!ads) return err ? <p className="text-xs text-red-700">{err}</p> : null;
  const need = ads.filter(a => a.missing.length && a.images.length);
  if (!need.length && !made) return null;
  const count = Object.values(sel).filter(Boolean).length;
  const setAll = (v: boolean) => setSel(s => Object.fromEntries(Object.keys(s).map(k => [k, v])));
  return (
    <div className="border border-sky-200 bg-sky-50 rounded-lg p-3 space-y-2 text-xs">
      <b className="text-sm">📐 מידות חסרות - מהתמונות הקיימות</b>
      {need.length > 0 && <>
        <p className="text-gray-600"><b>1.</b> סמנו אילו מידות ליצור (כולן מסומנות). <b>2.</b> לחצו "צור". <b>3.</b> לחצו "צרף למודעות". כל תמונה נכנסת שלמה למידה החסרה, על רקע מטושטש שלה, ומטא מציגה אותה במיקום המתאים.</p>
        <div className="flex gap-3"><button onClick={() => setAll(true)} className="text-blue-700 hover:underline">סמן הכל</button><button onClick={() => setAll(false)} className="text-blue-700 hover:underline">נקה</button></div>
        {need.map(a => (
          <div key={a.adId} className="bg-white rounded p-2 space-y-1">
            <b>{a.adName}</b> <span className="text-gray-500">יש: {[...new Set(a.images.map((i: any) => i.aspect))].join(', ') || '—'} · חסר: {a.missing.join(', ')}</span>
            {a.images.slice(0, 4).map((i: any) => (
              <div key={i.hash} className="flex flex-wrap items-center gap-2">
                <SourceThumb hash={i.hash} />
                <span className="text-gray-500 w-8">{i.aspect}</span>
                {a.missing.map((asp: string) => {
                  const k = `${a.adId}|${i.hash}|${asp}`;
                  return (
                    <label key={asp} className={`flex items-center gap-1 rounded-lg border-2 px-2 py-1 cursor-pointer hover:shadow ${sel[k] ? 'border-sky-600 bg-sky-100 font-bold' : 'border-gray-200 text-gray-500'}`}>
                      <input type="checkbox" checked={!!sel[k]} onChange={e => setSel(s => ({ ...s, [k]: e.target.checked }))} disabled={!!progress} /> {asp}
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        ))}
        <button onClick={makeAll} disabled={!!progress || !count} className="w-full bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center justify-center gap-1.5">
          {progress ? <><Loader2 className="w-4 h-4 animate-spin" /> {progress}</> : `📐 צור ${count} מידות שסומנו`}
        </button>
      </>}
      {made > 0 && !progress && (
        <div className="bg-green-50 border border-green-200 rounded p-2 space-y-1.5">
          <p>✅ נוצרו {made} תמונות והן מסומנות. למטה רואים בדיוק מה יעלה ולאיזו מודעה, ומשם מצרפים:</p>
          <button onClick={onAttach} disabled={!attachCount} className="w-full bg-[#075E54] hover:bg-[#064d45] text-white text-sm font-bold rounded-lg px-3 py-2 disabled:opacity-50">👇 לראות מה יעלה ולצרף ({attachCount})</button>
        </div>
      )}
      {err && <p className="text-red-700">{err}</p>}
    </div>
  );
}

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

// ➕ one finished video into its ad (its own request — works after the job's pictures were applied)
function VideoApply({ job, v, onOutput }: { job: any; v: any; onOutput: (o: any) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ad = (job.input?.ads || []).find((a: any) => a.adId === v.adId);
  const carousel = ad?.kind === 'carousel';
  const go = async (mode: 'in_ad' | 'new_ad') => {
    if (!window.confirm(mode === 'in_ad' ? `להוסיף את הסרטון למודעה "${v.adName}"? המודעה חוזרת לבדיקה קצרה של מטא, ומטא בוחרת מה להציג.` : `ליצור מודעה חדשה מושהית עם הסרטון, ליד "${v.adName}"?`)) return;
    setBusy(true); setErr('');
    const d = await fetch(`/api/agents/jobs/${job.id}/videos/${v.id}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy(false);
    if (d?.output) onOutput(d.output);
    if (!d?.success) setErr(d?.error || 'שגיאה');
  };
  if (v.appliedAt) return <p className="text-xs text-green-800 bg-green-50 rounded p-2">✅ הסרטון נוסף{v.applyResult?.inAd ? ` למודעה "${v.adName}"` : ' כמודעה חדשה מושהית'} - אפשר לראות ולבטל בלשונית "שינויים".</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs bg-green-50 border border-green-200 rounded-lg p-2">
      {v.video.thumb && <img src={v.video.thumb} alt="" className="h-14 rounded" />}
      <span className="font-bold">הסרטון מוכן בספריית מטא</span>
      {!carousel && <button onClick={() => go('in_ad')} disabled={busy} className="bg-[#075E54] hover:bg-[#064d45] text-white font-bold rounded-lg px-3 py-1.5 disabled:opacity-50">{busy ? '⏳ מוסיף…' : `➕ הוסף למודעה "${v.adName}"`}</button>}
      {carousel ? <span className="text-gray-700">"{v.adName}" היא מודעת קרוסלה - את הסרטון מוסיפים ידנית ב-"🖼️ מדיה" של המודעה (בלשונית "סטים ומודעות").</span>
        : <button onClick={() => go('new_ad')} disabled={busy} className="bg-white border border-gray-300 rounded-lg px-3 py-1.5 disabled:opacity-50">🆕 מודעה חדשה מושהית</button>}
      {err && <span className="text-red-700 w-full">{/#613/.test(err) ? 'מטא מרשה שינוי אחד למודעה כל 30 שניות - נסו שוב בעוד דקה' : err}</span>}
    </div>
  );
}

export default function CreativePanel({ start, onBack, onOpenCampaign }: { start: { reportId?: number; recId?: string; campaignId?: string; instruction?: string; jobId?: number; videoId?: string }; onBack: () => void; onOpenCampaign?: (c: { id: string; name: string }) => void }) {
  const [job, setJob] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [genFor, setGenFor] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'in_ad' | 'new_ad'>('in_ad');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<any>(null);

  useEffect(() => {
    (async () => {
      setBusy('סוכן הקריאייטיב בודק את המדיה והתוצאות ומתכנן תמונות…');
      const d = start.jobId ? await fetch(`/api/agents/jobs/${start.jobId}`).then(r => r.json()).catch(() => null) : await post('/api/agents/creative/start', start);
      if (d?.success) { setJob(d.job); if (d.job.status === 'applied') setResult(d.job.result); } else setError(d?.error || 'שגיאה');
      setBusy('');
      if (start.videoId) setTimeout(() => document.getElementById(`vid-${start.videoId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    })();
  }, []);

  const fresh = async () => {
    setBusy('מתכנן מחדש…'); setError(''); setPicked({}); setResult(null);
    const d = await post('/api/agents/creative/start', { ...start, fresh: true });
    if (d?.success) setJob(d.job); else setError(d?.error || 'שגיאה');
    setBusy('');
  };

  const generate = async (cid: string) => {
    setGenFor(cid); setError('');
    const c = job.output.concepts.find((x: any) => x.id === cid);
    const d = await post(`/api/agents/jobs/${job.id}/concepts/${cid}/generate`, prompts[cid] && prompts[cid] !== c.prompt ? { prompt: prompts[cid] } : {});
    if (d?.success) setJob({ ...job, output: d.output }); else setError(d?.error || 'יצירת התמונה נכשלה');
    setGenFor('');
  };

  const items = () => [
    ...(job?.output?.concepts || []).flatMap((c: any) => (c.images || []).filter((i: any) => picked[`${c.id}:${i.hash}`]).map((i: any) => ({ conceptId: c.id, hash: i.hash, adId: c.adId }))),
    ...(job?.output?.galleryPicks || []).filter((g: any) => picked[`gal:${g.hash}:${g.adId}`]).map((g: any) => ({ galleryHash: g.hash, adId: g.adId })),
  ];

  // what will be uploaded, with its picture, the ad it goes into and what happens there (Haim, 2026-12-12 —
  // "as a user I don't understand which 3 pictures go up")
  const preview = () => {
    const ads = new Map<string, any>((job?.input?.ads || []).map((a: any) => [String(a.adId), a]));
    const fate = (adId: string, video = false) => {
      const ad = ads.get(String(adId));
      if (ad?.kind === 'carousel') return { text: 'לא תעלה - מודעת קרוסלה (כרטיס מוסיפים ידנית ב"🖼️ מדיה")', cls: 'text-gray-500' };
      if (mode === 'new_ad') return { text: 'מודעה חדשה מושהית לצדה', cls: 'text-sky-800' };
      if (ad?.kind === 'flexible' && !ad?.placementRules) return { text: `${video ? 'הסרטון' : 'התמונה'} מתווספת למודעה - מטא בוחרת מה להציג`, cls: 'text-green-800' };
      return { text: ad?.placementRules ? 'במודעה יש התאמה לפי מיקום → מודעה חדשה מושהית' : 'מודעה של תמונה / סרטון יחיד → מודעה חדשה מושהית', cls: 'text-sky-800' };
    };
    return [
      ...(job?.output?.concepts || []).flatMap((c: any) => (c.images || []).filter((i: any) => picked[`${c.id}:${i.hash}`]).map((i: any) => ({ key: `${c.id}:${i.hash}`, hash: i.hash, url: i.url, title: c.title, aspect: c.aspect, adId: c.adId, adName: c.adName, ...fate(c.adId) }))),
      ...(job?.output?.galleryPicks || []).filter((g: any) => picked[`gal:${g.hash}:${g.adId}`]).map((g: any) => ({ key: `gal:${g.hash}:${g.adId}`, hash: g.hash, url: g.url, title: 'מהגלריה', aspect: g.aspect, adId: g.adId, adName: g.adName, ...fate(g.adId) })),
    ];
  };
  const goToAttach = () => document.getElementById('mk-attach')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const apply = async () => {
    const list = items();
    if (!list.length) return;
    if (!window.confirm(mode === 'in_ad'
      ? `${list.length} תמונות / סרטונים יתווספו למודעות הקיימות, ומטא תבחר מה להציג לכל אחד. המודעה חוזרת לבדיקה של מטא לזמן קצר. (במודעה שאי אפשר להוסיף לה - תיווצר מודעה חדשה מושהית.) להמשיך?`
      : `ייווצרו ${list.length} מודעות חדשות, מושהות, לצד המודעות הקיימות. להמשיך?`)) return;
    setBusy('מעלה למטא…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/apply-creative`, { items: list, mode });
    setBusy('');
    if (d?.results) setResult({ results: d.results });
    if (!d?.success) setError(d?.error || 'ההעלאה נכשלה');
  };

  const retryFailed = async () => {
    setBusy('מנסה שוב…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/retry-failed`);
    setBusy('');
    if (d?.results) setResult((r: any) => ({ ...(r || {}), results: d.results }));
    if (!d?.success) setError(d?.error || 'לא הצליח');
  };

  const activate = async (adId: string) => {
    const d = await post(`/api/meta-ads/campaigns/${job.campaignId}/manual-change`, { action: 'activate_ad', targetId: adId });
    window.alert(d?.success ? 'המודעה הופעלה' : `ההפעלה נכשלה: ${d?.error || 'שגיאה'}`);
  };

  const out = job?.output;
  return (
    <div dir="rtl" className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-100">
        <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← חזרה לאנליסט</button>
        <h3 className="font-bold text-gray-800">🎨 סוכן הקריאייטיב{job?.campaignName ? ` · ${job.campaignName}` : ''}</h3>
        <p className="text-xs text-gray-500">מתכנן ויוצר תמונות במידות הנכונות. בוחרים אם להוסיף אותן למודעה הקיימת (מטא בוחרת מה להציג) או ליצור מודעה חדשה מושהית.</p>
      </div>
      <div className="p-4 space-y-3">
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        <ReusedBar job={job} what="התכנון נעשה" again="תכנן מחדש" onFresh={fresh} busy={!!busy} />
        {job?.analyst && (
          <div className="text-xs bg-pink-50 border border-pink-200 rounded-lg p-2 space-y-1">
            <b>ההנחיה מהאנליסט: {job.analyst.title}</b>
            <p className="whitespace-pre-wrap">{job.analyst.brief}</p>
          </div>
        )}
        {out?.summary && <p className="text-sm text-gray-800">{out.summary}</p>}

        {job && <GalleryPicks job={job} picked={picked} setPicked={setPicked} disabled={!!result || job.status !== 'draft'} onOutput={o => setJob((j: any) => ({ ...j, output: o }))} />}

        {job?.status === 'draft' && !result && out?.media !== 'video' && <ResizeBox jobId={job.id} onOutput={o => setJob((j: any) => ({ ...j, output: o }))} onMade={keys => setPicked(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, true])) }))} onAttach={goToAttach} attachCount={items().length} />}

        {(out?.concepts || []).map((c: any) => (
          <div key={c.id} className="border border-gray-200 rounded-lg p-3 space-y-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div><b className="text-sm">{c.title}</b> <span className="bg-gray-100 rounded px-1.5">{c.aspect}</span> <span className="text-gray-500">→ {c.adName}</span></div>
            </div>
            {c.why && <p className="text-gray-600">💭 {c.why}</p>}
            {!c.resized && <textarea value={prompts[c.id] ?? c.prompt} onChange={e => setPrompts(p => ({ ...p, [c.id]: e.target.value }))} rows={3} dir="ltr" className="w-full border border-gray-300 rounded p-1.5 text-xs" disabled={!!result} />}
            <div className="flex flex-wrap gap-2 items-start">
              {(c.images || []).map((i: any) => {
                const k = `${c.id}:${i.hash}`;
                return (
                  <label key={i.hash} className={`border-2 rounded-lg p-1 cursor-pointer ${picked[k] ? 'border-green-600' : 'border-transparent'}`}>
                    {i.url ? <img src={i.url} alt="" className="h-40 rounded" /> : <div className="h-40 w-28 bg-gray-100 rounded flex items-center justify-center">{i.hash.slice(0, 6)}</div>}
                    <div className="flex items-center gap-1 mt-1"><input type="checkbox" checked={!!picked[k]} onChange={e => setPicked(p => ({ ...p, [k]: e.target.checked }))} disabled={!!result} /> להשתמש</div>
                  </label>
                );
              })}
              {!result && job.status === 'draft' && !c.resized && (c.images || []).length < 3 && (
                <button onClick={() => generate(c.id)} disabled={!!genFor} className="bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center gap-1">
                  {genFor === c.id ? <Loader2 className="w-4 h-4 animate-spin" /> : null}🎨 {(c.images || []).length ? 'עוד אפשרות' : 'צור תמונה'}
                </button>
              )}
            </div>
          </div>
        ))}

        {out?.videoIdeas?.length > 0 && (
          <div className="space-y-2">
            <b className="text-sm">🎬 סרטונים - בונים יחד: תסריט, קריינות ותמונות</b>
            {out.videoIdeas.map((v: any) => (
              <div key={v.id} id={`vid-${v.id}`} className="space-y-1">
                <VideoStudio jobId={job.id} idea={v} disabled={!!v.appliedAt || !!v.applying} onOutput={o => setJob((j: any) => ({ ...j, output: o }))} />
                {v.video?.state === 'ready' && <VideoApply job={job} v={v} onOutput={o => setJob((j: any) => ({ ...j, output: o }))} />}
              </div>
            ))}
          </div>
        )}

        {job && !result && job.status === 'draft' && (
          <div id="mk-attach" className="border-t border-gray-100 pt-3 space-y-2">
            {(() => {
              const list = preview();
              return list.length ? (
                <div className="rounded-xl border-2 border-[#075E54]/30 bg-green-50/40 p-2.5 space-y-2 text-xs">
                  <b className="text-sm">מה יעלה ({list.length}):</b>
                  {list.map(x => (
                    <div key={x.key} className="flex items-center gap-2 bg-white rounded-lg border border-gray-200 p-1.5">
                      {x.url ? <img src={x.url} alt="" className="h-16 w-12 object-cover rounded border" /> : x.hash ? <SourceThumb hash={x.hash} /> : <span className="h-16 w-12 bg-gray-100 rounded" />}
                      <div className="min-w-0 flex-1">
                        <div className="font-bold truncate">{x.title} {x.aspect && <span className="bg-gray-100 rounded px-1 font-normal">{x.aspect}</span>}</div>
                        <div className="text-gray-600 truncate">← {x.adName || 'מודעה'}</div>
                        <div className={x.cls}>{x.text}</div>
                      </div>
                      <button onClick={() => setPicked(p => ({ ...p, [x.key]: false }))} title="להוציא מהרשימה" className="text-gray-400 hover:text-red-600 px-1 text-base">✕</button>
                    </div>
                  ))}
                  <p className="text-gray-500">כל מה שנכנס לאותה מודעה עולה בשינוי אחד. המודעה חוזרת לבדיקה קצרה של מטא. אפשר לבטל אחר כך בטאב "שינויים".</p>
                </div>
              ) : <p className="text-xs text-gray-500">עוד לא סומנו תמונות או סרטונים להעלאה.</p>;
            })()}
            <div className="text-xs space-y-1">
              <label className="flex items-start gap-1.5"><input type="radio" checked={mode === 'in_ad'} onChange={() => setMode('in_ad')} className="mt-0.5" /><span><b>➕ להוסיף למודעה הקיימת (מומלץ)</b> - התמונה מצטרפת לתמונות של המודעה ומטא בוחרת מה להציג לכל אחד. בקרוסלה - כרטיס נוסף.</span></label>
              <label className="flex items-start gap-1.5"><input type="radio" checked={mode === 'new_ad'} onChange={() => setMode('new_ad')} className="mt-0.5" /><span><b>🆕 מודעה חדשה מושהית</b> לצד הקיימת - כדי להשוות ביניהן; לא רצה עד שמפעילים.</span></label>
            </div>
            <div className="flex gap-2">
            <button onClick={apply} disabled={!!busy || !items().length} className="bg-[#075E54] hover:bg-[#064d45] text-white text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-50">{mode === 'in_ad' ? `✅ הוסף למודעות (${items().length})` : `✅ צור מודעות חדשות מושהות (${items().length})`}</button>
            <button onClick={async () => { await post(`/api/agents/jobs/${job.id}/discard`); onBack(); }} className="text-xs text-gray-600 hover:underline">לא עכשיו - לבטל</button>
            </div>
          </div>
        )}
        {result && (
          <div className="border-t border-gray-100 pt-3 space-y-1 text-xs">
            <b className="text-sm">תוצאה</b>
            {(result.results || []).map((r: any, i: number) => (
              <div key={i} className={`rounded p-2 ${r.ok ? 'bg-green-50' : 'bg-red-50'}`}>
                {r.ok ? '✅' : '❌'} {r.name}{r.conceptId?.startsWith?.('g:') ? ' (מהגלריה)' : r.videoIdeaId ? ' (סרטון)' : ''}: {r.ok ? (r.inAd ? 'התמונה נוספה למודעה (חוזרת לבדיקה קצרה של מטא)' : 'נוצרה מודעה חדשה מושהית') : /#613/.test(String(r.error)) ? 'מטא מרשה שינוי אחד למודעה כל 30 שניות - לא נוסף. לחצו "לנסות שוב" למטה' : r.error}
                {r.note && <div className="text-amber-700">{r.note}</div>}
                {r.ok && r.newAdId && <button onClick={() => activate(r.newAdId)} className="mr-2 bg-green-600 text-white rounded px-2 py-0.5">▶️ להפעיל</button>}
              </div>
            ))}
            {(result.results || []).some((r: any) => !r.ok) && (
              <button onClick={retryFailed} disabled={!!busy} className="w-full bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-lg px-3 py-2 disabled:opacity-50">🔁 לנסות שוב את מה שנכשל ({(result.results || []).filter((r: any) => !r.ok).length}) - כל המדיה של מודעה בשינוי אחד</button>
            )}
            {onOpenCampaign && job?.campaignId && <button onClick={() => onOpenCampaign({ id: job.campaignId, name: job.campaignName })} className="text-blue-700 hover:underline">פתח את הקמפיין</button>}
          </div>
        )}
      </div>
    </div>
  );
}
