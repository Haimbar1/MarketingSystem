// 🎨 The creative agent's screen (Haim, 2026-12-11): the agent's picture concepts per ad (size, prompt,
// why), "🎨 צור תמונה" per concept (one AI picture at a time, straight into the ad account's library),
// tick the pictures to use → added to the existing ad (default; Meta picks) or new PAUSED ads next to the old ones. Video ideas are a
// written brief for shooting. Server: server/creativeAgent.ts.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

export default function CreativePanel({ start, onBack, onOpenCampaign }: { start: { reportId?: number; recId?: string; campaignId?: string; instruction?: string; jobId?: number }; onBack: () => void; onOpenCampaign?: (c: { id: string; name: string }) => void }) {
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
    })();
  }, []);

  const generate = async (cid: string) => {
    setGenFor(cid); setError('');
    const c = job.output.concepts.find((x: any) => x.id === cid);
    const d = await post(`/api/agents/jobs/${job.id}/concepts/${cid}/generate`, prompts[cid] && prompts[cid] !== c.prompt ? { prompt: prompts[cid] } : {});
    if (d?.success) setJob({ ...job, output: d.output }); else setError(d?.error || 'יצירת התמונה נכשלה');
    setGenFor('');
  };

  const items = () => (job?.output?.concepts || []).flatMap((c: any) => (c.images || []).filter((i: any) => picked[`${c.id}:${i.hash}`]).map((i: any) => ({ conceptId: c.id, hash: i.hash, adId: c.adId })));

  const apply = async () => {
    const list = items();
    if (!list.length) return;
    if (!window.confirm(mode === 'in_ad'
      ? `${list.length} תמונות יתווספו למודעות הקיימות, ומטא תבחר מה להציג לכל אחד. המודעה חוזרת לבדיקה של מטא לזמן קצר. (במודעה שאי אפשר להוסיף לה - תיווצר מודעה חדשה מושהית.) להמשיך?`
      : `ייווצרו ${list.length} מודעות חדשות, מושהות, לצד המודעות הקיימות. להמשיך?`)) return;
    setBusy('מעלה למטא…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/apply-creative`, { items: list, mode });
    setBusy('');
    if (d?.results) setResult({ results: d.results });
    if (!d?.success) setError(d?.error || 'ההעלאה נכשלה');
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
        {job?.analyst && (
          <div className="text-xs bg-pink-50 border border-pink-200 rounded-lg p-2 space-y-1">
            <b>ההנחיה מהאנליסט: {job.analyst.title}</b>
            <p className="whitespace-pre-wrap">{job.analyst.brief}</p>
          </div>
        )}
        {out?.summary && <p className="text-sm text-gray-800">{out.summary}</p>}

        {(out?.concepts || []).map((c: any) => (
          <div key={c.id} className="border border-gray-200 rounded-lg p-3 space-y-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div><b className="text-sm">{c.title}</b> <span className="bg-gray-100 rounded px-1.5">{c.aspect}</span> <span className="text-gray-500">→ {c.adName}</span></div>
            </div>
            {c.why && <p className="text-gray-600">💭 {c.why}</p>}
            <textarea value={prompts[c.id] ?? c.prompt} onChange={e => setPrompts(p => ({ ...p, [c.id]: e.target.value }))} rows={3} dir="ltr" className="w-full border border-gray-300 rounded p-1.5 text-xs" disabled={!!result} />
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
              {!result && job.status === 'draft' && (c.images || []).length < 3 && (
                <button onClick={() => generate(c.id)} disabled={!!genFor} className="bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-lg px-3 py-2 disabled:opacity-50 flex items-center gap-1">
                  {genFor === c.id ? <Loader2 className="w-4 h-4 animate-spin" /> : null}🎨 {(c.images || []).length ? 'עוד אפשרות' : 'צור תמונה'}
                </button>
              )}
            </div>
          </div>
        ))}

        {out?.videoIdeas?.length > 0 && (
          <div className="border border-gray-200 rounded-lg p-3 space-y-2 text-xs">
            <b className="text-sm">🎬 רעיונות לסרטון (לצילום)</b>
            {out.videoIdeas.map((v: any, i: number) => (
              <div key={i} className="bg-gray-50 rounded p-2">
                <b>{v.title}</b> · {v.aspect}{v.lengthSec ? ` · ${v.lengthSec} שניות` : ''}
                <p><b>שנייה ראשונה:</b> {v.hook}</p>
                <p className="whitespace-pre-wrap">{v.script}</p>
              </div>
            ))}
            <p className="text-gray-500">סרטון מוכן מעלים למודעה דרך "🖼️ מדיה" בקמפיין.</p>
          </div>
        )}

        {job && !result && job.status === 'draft' && (
          <div className="border-t border-gray-100 pt-3 space-y-2">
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
                {r.ok ? '✅' : '❌'} {r.name}: {r.ok ? (r.inAd ? 'התמונה נוספה למודעה (חוזרת לבדיקה קצרה של מטא)' : 'נוצרה מודעה חדשה מושהית') : r.error}
                {r.note && <div className="text-amber-700">{r.note}</div>}
                {r.ok && r.newAdId && <button onClick={() => activate(r.newAdId)} className="mr-2 bg-green-600 text-white rounded px-2 py-0.5">▶️ להפעיל</button>}
              </div>
            ))}
            {onOpenCampaign && job?.campaignId && <button onClick={() => onOpenCampaign({ id: job.campaignId, name: job.campaignName })} className="text-blue-700 hover:underline">פתח את הקמפיין</button>}
          </div>
        )}
      </div>
    </div>
  );
}
