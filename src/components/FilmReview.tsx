// 🎬 The business owner's page for a film sent for approval (Haim, 2026-12-12 — "a link to give the owner to approve").
// Opened as /?review=<signed token>, no login: plays the idea's CURRENT film (served in ≤3MB parts) and records
// ✅ approve / ✏️ changes + a note. Server: server/videoReview.ts.
import React, { useEffect, useState } from 'react';

export default function FilmReview({ token }: { token: string }) {
  const api = `/api/review/${encodeURIComponent(token)}`;
  const [info, setInfo] = useState<any>(null);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  const [pct, setPct] = useState(0);
  const [mode, setMode] = useState<'' | 'changes'>('');
  const [note, setNote] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('mk_review_name') || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    let u = '';
    (async () => {
      const d = await fetch(api).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת - נסו לרענן' }));
      if (!d?.success) { setErr(d?.error || 'הקישור לא תקף'); return; }
      setInfo(d);
      document.title = `${d.title} - לאישור`;
      try {
        const parts: Blob[] = [];
        for (let i = 0; i < d.film.parts; i++) {
          const r = await fetch(`${api}/part/${i}`);
          if (!r.ok) throw new Error();
          parts.push(await r.blob()); setPct(Math.round(((i + 1) / d.film.parts) * 100));
        }
        u = URL.createObjectURL(new Blob(parts, { type: d.film.mime })); setUrl(u);
      } catch { setErr('טעינת הסרטון נכשלה - נסו לרענן את הדף'); }
    })();
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [api]);

  const decide = async (decision: 'approved' | 'changes') => {
    setBusy(true);
    if (name) localStorage.setItem('mk_review_name', name);
    const d = await fetch(`${api}/decision`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note, name }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy(false);
    if (!d?.success) { alert(d?.error || 'שגיאה'); return; }
    setInfo((x: any) => ({ ...x, review: d.review })); setMode(''); setNote('');
  };

  const r = info?.review;
  const when = (iso: string) => new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div dir="rtl" className="min-h-screen bg-gray-50 flex justify-center p-4 font-sans">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          {info?.business && <p className="text-sm text-gray-500">{info.business}</p>}
          <h1 className="text-xl font-bold">🎬 {info?.title || 'סרטון לאישור'}</h1>
          {info?.adName && <p className="text-xs text-gray-500">למודעה: {info.adName}</p>}
        </div>
        {err && <p className="bg-red-50 text-red-700 rounded-lg p-3 text-center">{err}</p>}
        {!err && !url && <p className="text-center text-gray-500 py-16">טוען את הסרטון… {pct ? `${pct}%` : ''}</p>}
        {url && <video src={url} controls playsInline autoPlay className={`w-full rounded-xl shadow bg-black ${info?.aspect === '16:9' ? '' : 'max-h-[70vh]'}`} />}
        {info && !err && (
          <div className="bg-white rounded-xl shadow p-4 space-y-3">
            {r?.state === 'approved' && <p className="bg-green-50 text-green-800 rounded-lg p-3 text-center font-bold">✅ אישרת את הסרטון{r.name ? ` (${r.name})` : ''} · {when(r.at)}<br /><span className="font-normal text-sm">תודה! אפשר לשנות את התשובה למטה.</span></p>}
            {r?.state === 'changes' && <div className="bg-amber-50 text-amber-900 rounded-lg p-3"><b>✏️ ביקשת שינויים{r.name ? ` (${r.name})` : ''} · {when(r.at)}</b><p className="whitespace-pre-wrap text-sm mt-1">{r.note}</p></div>}
            {info.locked ? <p className="text-gray-500 text-center">הסרטון הזה כבר לא פתוח לאישור.</p> : <>
              <input value={name} onChange={e => setName(e.target.value)} placeholder="השם שלך (לא חובה)" className="w-full border border-gray-300 rounded-lg p-2" />
              {mode === 'changes' ? (
                <div className="space-y-2">
                  <textarea value={note} onChange={e => setNote(e.target.value)} rows={4} autoFocus placeholder="מה לשנות? למשל: המחיר צריך להיות 199, לקצר את הפתיחה, קול אחר…" className="w-full border border-gray-300 rounded-lg p-2" />
                  <div className="flex gap-2">
                    <button disabled={busy || !note.trim()} onClick={() => decide('changes')} className="flex-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg py-3 font-bold disabled:opacity-50">שלח את הבקשה</button>
                    <button onClick={() => setMode('')} className="px-4 border border-gray-300 rounded-lg">ביטול</button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button disabled={busy || !url} onClick={() => decide('approved')} className="flex-1 bg-green-600 hover:bg-green-700 text-white rounded-lg py-3 font-bold disabled:opacity-50">✅ מאשר/ת</button>
                  <button disabled={busy} onClick={() => setMode('changes')} className="flex-1 bg-white border-2 border-amber-400 text-amber-800 rounded-lg py-3 font-bold">✏️ לבקש שינויים</button>
                </div>
              )}
            </>}
            {!!info.script?.length && <details className="text-sm text-gray-600"><summary className="cursor-pointer">📝 הטקסט שהקריין אומר</summary><ol className="list-decimal pr-5 mt-1 space-y-0.5">{info.script.map((l: string, i: number) => <li key={i}>{l}</li>)}</ol></details>}
          </div>
        )}
        <p className="text-center text-[11px] text-gray-400">SmartEsek · שיווק</p>
      </div>
    </div>
  );
}
