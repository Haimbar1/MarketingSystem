// ✍️ The copywriter agent's screen (Haim, 2026-12-11): what it wrote per ad next to what the ad says now,
// everything editable, "✍️ כתוב שוב" with an instruction, then "✅ אשר והעלה" - as new PAUSED ads next to
// the old ones (an A/B test, recommended) or swapped into the ads. Server: server/copywriter.ts.
import ReusedBar from './ReusedBar';
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Ad = { adId: string; name?: string; bodies: string[]; titles: string[]; descriptions: string[]; wa?: { prefill: string; welcome: string; quick: string[] }; rationale?: string; warnings?: string[] };

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

function ListEdit({ label, items, onChange, fixed, max, rows = 1 }: { label: string; items: string[]; onChange: (v: string[]) => void; fixed: boolean; max: number; rows?: number }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-bold text-gray-600">{label}{fixed ? ' (מספר קבוע - המודעה בנויה עם כללי מיקום)' : ''}</div>
      {items.map((t, i) => (
        <div key={i} className="flex gap-1 items-start">
          <textarea value={t} rows={rows} onChange={e => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} className="flex-1 border border-gray-300 rounded p-1.5 text-xs" />
          <span className="text-[10px] text-gray-400 w-8 pt-1">{t.length}</span>
          {!fixed && <button onClick={() => onChange(items.filter((_, j) => j !== i))} className="text-gray-400 hover:text-red-600 text-xs pt-1">✕</button>}
        </div>
      ))}
      {!fixed && items.length < max && <button onClick={() => onChange([...items, ''])} className="text-[11px] text-blue-700 hover:underline">+ להוסיף</button>}
    </div>
  );
}

export default function CopywriterPanel({ start, onBack, onOpenCampaign }: { start: { reportId?: number; recId?: string; campaignId?: string; instruction?: string; jobId?: number }; onBack: () => void; onOpenCampaign?: (c: { id: string; name: string }) => void }) {
  const [job, setJob] = useState<any>(null);
  const [ads, setAds] = useState<Ad[]>([]);
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<'new_ad' | 'replace'>('new_ad');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [again, setAgain] = useState('');
  const [result, setResult] = useState<any>(null);

  const take = (j: any) => {
    setJob(j);
    const list: Ad[] = j?.output?.ads || [];
    setAds(list);
    setKeep(Object.fromEntries(list.map(a => [a.adId, true])));
    if (j?.status === 'applied') setResult(j.result);
  };

  useEffect(() => {
    (async () => {
      setBusy('הקופירייטר קורא את המודעות ואת הניתוח וכותב טקסטים חדשים…');
      const d = start.jobId ? await fetch(`/api/agents/jobs/${start.jobId}`).then(r => r.json()).catch(() => null) : await post('/api/agents/copywriter/start', start);
      if (d?.success) take(d.job); else setError(d?.error || 'שגיאה');
      setBusy('');
    })();
  }, []);

  const fresh = async () => {
    setBusy('כותב מחדש…'); setError('');
    const d = await post('/api/agents/copywriter/start', { ...start, fresh: true });
    if (d?.success) take(d.job); else setError(d?.error || 'שגיאה');
    setBusy('');
  };

  const rewrite = async () => {
    setBusy('כותב שוב…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/rewrite`, { instruction: again });
    if (d?.success) { take(d.job); setAgain(''); } else setError(d?.error || 'שגיאה');
    setBusy('');
  };

  const apply = async () => {
    const chosen = ads.filter(a => keep[a.adId]);
    if (!chosen.length) return;
    const how = mode === 'new_ad' ? `ייווצרו ${chosen.length} מודעות חדשות, מושהות, לצד הקיימות` : `הטקסט יוחלף ב-${chosen.length} מודעות - הן חוזרות לבדיקה של מטא והלמידה שלהן מתחילה מחדש`;
    if (!window.confirm(`${how}.\n\nלהמשיך?`)) return;
    setBusy('מעלה למטא…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/apply`, { mode, ads: chosen });
    setBusy('');
    if (d?.results) setResult({ mode: d.mode, results: d.results });
    if (!d?.success) setError(d?.error || 'ההעלאה נכשלה');
  };

  const activate = async (adId: string) => {
    const d = await post(`/api/meta-ads/campaigns/${job.campaignId}/manual-change`, { action: 'activate_ad', targetId: adId });
    window.alert(d?.success ? 'המודעה הופעלה' : `ההפעלה נכשלה: ${d?.error || 'שגיאה'}`);
  };

  const cur = (id: string) => (job?.current || []).find((a: any) => String(a.adId) === id) || {};
  const set = (id: string, patch: Partial<Ad>) => setAds(list => list.map(a => (a.adId === id ? { ...a, ...patch } : a)));

  return (
    <div dir="rtl" className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-100">
        <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← חזרה לאנליסט</button>
        <h3 className="font-bold text-gray-800">✍️ הסוכן הקופירייטר{job?.campaignName ? ` · ${job.campaignName}` : ''}</h3>
        <p className="text-xs text-gray-500">כותב טקסטים חדשים למודעות לפי הניתוח. שום דבר לא עולה למטא לפני "אשר והעלה", ומודעה חדשה נשארת מושהית עד שמפעילים אותה.</p>
      </div>
      <div className="p-4 space-y-3">
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        <ReusedBar job={job} what="הטקסטים נכתבו" again="כתוב מחדש" onFresh={fresh} busy={!!busy} />

        {job?.analyst && (
          <div className="text-xs bg-purple-50 border border-purple-200 rounded-lg p-2 space-y-1">
            <b>ההנחיה מהאנליסט: {job.analyst.title}</b>
            <p className="whitespace-pre-wrap">{job.analyst.brief}</p>
            {job.analyst.successMetric && <p className="text-gray-600">מדד הצלחה: {job.analyst.successMetric}</p>}
          </div>
        )}
        {job?.instruction && <p className="text-xs bg-gray-50 rounded p-2"><b>ההוראה:</b> {job.instruction}</p>}
        {job?.output?.summary && <p className="text-sm text-gray-800">{job.output.summary}</p>}
        {job?.output?.testPlan && <p className="text-xs text-gray-600"><b>איך נבחן:</b> {job.output.testPlan}</p>}

        {ads.map(a => {
          const c = cur(a.adId);
          const fixed = !!c.placementRules;
          return (
            <div key={a.adId} className={`border rounded-lg p-3 space-y-2 ${keep[a.adId] ? 'border-purple-300' : 'border-gray-200 opacity-60'}`}>
              <label className="flex items-center gap-2 font-bold text-sm">
                <input type="checkbox" checked={!!keep[a.adId]} onChange={e => setKeep(k => ({ ...k, [a.adId]: e.target.checked }))} disabled={!!result} />
                {a.name || c.name || a.adId}{c.whatsapp ? ' · מודעת וואטסאפ' : ''}
              </label>
              {a.rationale && <p className="text-xs text-gray-600">💭 {a.rationale}</p>}
              <div className="grid md:grid-cols-2 gap-3">
                <div className="text-xs space-y-1 bg-gray-50 rounded p-2">
                  <div className="font-bold text-gray-500">עכשיו במודעה</div>
                  {(c.bodies || []).map((t: string, i: number) => <p key={i} className="whitespace-pre-wrap border-b border-gray-200 pb-1">{t}</p>)}
                  {c.titles?.length > 0 && <p><b>כותרות:</b> {c.titles.join(' | ')}</p>}
                  {c.descriptions?.length > 0 && <p><b>תיאורים:</b> {c.descriptions.join(' | ')}</p>}
                  {c.wa && <p><b>וואטסאפ:</b> {c.wa.prefill}</p>}
                </div>
                <div className="space-y-2">
                  <div className="font-bold text-xs text-purple-800">ההצעה (אפשר לערוך)</div>
                  <ListEdit label="טקסט ראשי" items={a.bodies} onChange={v => set(a.adId, { bodies: v })} fixed={fixed} max={5} rows={4} />
                  <ListEdit label="כותרות (עד 40 תווים)" items={a.titles} onChange={v => set(a.adId, { titles: v })} fixed={fixed} max={5} />
                  <ListEdit label="תיאורים (עד 30 תווים)" items={a.descriptions} onChange={v => set(a.adId, { descriptions: v })} fixed={fixed} max={3} />
                  {a.wa && (
                    <div className="space-y-1 bg-green-50 rounded p-2">
                      <div className="text-[11px] font-bold text-green-800">💬 מה הלקוח רואה בוואטסאפ</div>
                      <textarea value={a.wa.prefill} onChange={e => set(a.adId, { wa: { ...a.wa!, prefill: e.target.value } })} rows={2} placeholder="ההודעה שכבר כתובה ללקוח" className="w-full border border-gray-300 rounded p-1.5 text-xs" />
                      <textarea value={a.wa.welcome} onChange={e => set(a.adId, { wa: { ...a.wa!, welcome: e.target.value } })} rows={2} placeholder="הודעת הפתיחה" className="w-full border border-gray-300 rounded p-1.5 text-xs" />
                      <input value={a.wa.quick.join(' | ')} onChange={e => set(a.adId, { wa: { ...a.wa!, quick: e.target.value.split('|').map(x => x.trim()).filter(Boolean).slice(0, 3) } })} placeholder="כפתורים, מופרדים ב-|" className="w-full border border-gray-300 rounded p-1.5 text-xs" />
                    </div>
                  )}
                  {a.warnings?.map((w, i) => <p key={i} className="text-[11px] text-amber-800">⚠️ {w}</p>)}
                </div>
              </div>
            </div>
          );
        })}

        {job && !result && job.status === 'draft' && (
          <div className="space-y-3 border-t border-gray-100 pt-3">
            <div className="flex gap-2">
              <input value={again} onChange={e => setAgain(e.target.value)} placeholder='לכתוב שוב עם הוראה, למשל "יותר קצר, להדגיש את המבצע"' className="flex-1 border border-gray-300 rounded-lg p-2 text-xs" />
              <button onClick={rewrite} disabled={!!busy} className="bg-purple-100 hover:bg-purple-200 text-purple-900 text-xs font-bold rounded-lg px-3 disabled:opacity-50">✍️ כתוב שוב</button>
            </div>
            <div className="text-xs space-y-1">
              <label className="flex items-center gap-2"><input type="radio" checked={mode === 'new_ad'} onChange={() => setMode('new_ad')} /> <b>מודעה חדשה לצד הקיימת, מושהית</b> (מומלץ - מבחן A/B, הישנה ממשיכה לרוץ)</label>
              <label className="flex items-center gap-2"><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> להחליף את הטקסט במודעה הקיימת (חוזרת לבדיקה של מטא, הלמידה מתחילה מחדש)</label>
            </div>
            <div className="flex gap-2">
              <button onClick={apply} disabled={!!busy || !ads.some(a => keep[a.adId])} className="bg-[#075E54] hover:bg-[#064d45] text-white text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-50">✅ אשר והעלה ({ads.filter(a => keep[a.adId]).length})</button>
              <button onClick={async () => { await post(`/api/agents/jobs/${job.id}/discard`); onBack(); }} className="text-xs text-gray-600 hover:underline">לא עכשיו - לבטל</button>
            </div>
          </div>
        )}

        {result && (
          <div className="border-t border-gray-100 pt-3 space-y-1 text-xs">
            <b className="text-sm">תוצאה</b>
            {(result.results || []).map((r: any, i: number) => (
              <div key={i} className={`rounded p-2 ${r.ok ? 'bg-green-50' : 'bg-red-50'}`}>
                {r.ok ? '✅' : '❌'} {r.name}: {r.ok ? (result.mode === 'new_ad' ? 'נוצרה מודעה חדשה מושהית' : 'הטקסט הוחלף') : r.error}
                {r.note && <span className="text-amber-800"> · {r.note}</span>}
                {r.ok && r.newAdId && <button onClick={() => activate(r.newAdId)} className="mr-2 bg-green-600 text-white rounded px-2 py-0.5">▶️ להפעיל</button>}
              </div>
            ))}
            {onOpenCampaign && job?.campaignId && <button onClick={() => onOpenCampaign({ id: job.campaignId, name: job.campaignName })} className="text-blue-700 hover:underline">פתח את הקמפיין (שינויים ← ביטול)</button>}
          </div>
        )}
      </div>
    </div>
  );
}
