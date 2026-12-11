// 🧭 The campaign planner's screen (Haim, 2026-12-11): the plan (summary, structure, budget, changes to
// existing campaigns, test plan) and up to 3 new campaigns — each with its base campaign and the
// instruction for the builder (editable), "📝 בנה טיוטה" = the builder's draft, opened in the builder for
// review and "אשר והעלה" (uploaded PAUSED). Server: server/campaignPlanner.ts.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

export default function PlannerPanel({ start, onBack, onOpenCampaign, onOpenDraft }: {
  start: { reportId?: number; recId?: string; instruction?: string; jobId?: number };
  onBack: () => void;
  onOpenCampaign?: (c: { id: string; name: string }) => void;
  onOpenDraft?: (id: number) => void;
}) {
  const [job, setJob] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [buildFor, setBuildFor] = useState('');

  useEffect(() => {
    (async () => {
      setBusy('סוכן התכנון קורא את הניתוח, הקהלים והתוצאות ומכין תוכנית…');
      const d = start.jobId ? await fetch(`/api/agents/jobs/${start.jobId}`).then(r => r.json()).catch(() => null) : await post('/api/agents/planner/start', start);
      if (d?.success) setJob(d.job); else setError(d?.error || 'שגיאה');
      setBusy('');
    })();
  }, []);

  const replan = async () => {
    const t = window.prompt('מה לשנות בתוכנית?');
    if (!t?.trim()) return;
    setBusy('מתכנן שוב…'); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/replan`, { instruction: t.trim() });
    if (d?.success) { setJob(d.job); setEdits({}); } else setError(d?.error || 'שגיאה');
    setBusy('');
  };

  const build = async (n: any) => {
    setBuildFor(n.id); setError('');
    const d = await post(`/api/agents/jobs/${job.id}/plans/${n.id}/draft`, edits[n.id] && edits[n.id] !== n.instruction ? { instruction: edits[n.id] } : {});
    setBuildFor('');
    if (!d?.success) { setError(d?.error || 'בניית הטיוטה נכשלה'); return; }
    setJob((j: any) => ({ ...j, status: 'applied', output: { ...j.output, newCampaigns: j.output.newCampaigns.map((x: any) => (x.id === n.id ? { ...x, draftId: d.draftId } : x)) } }));
    if (onOpenDraft && window.confirm('הטיוטה מוכנה. לפתוח אותה בבונה הקמפיינים כדי לבדוק ולהעלות (מושהה)?')) onOpenDraft(d.draftId);
  };

  const discard = async () => {
    if (!window.confirm('לבטל את התוכנית?')) return;
    await post(`/api/agents/jobs/${job.id}/discard`);
    onBack();
  };

  const out = job?.output;
  const anyDraft = (out?.newCampaigns || []).some((n: any) => n.draftId);
  return (
    <div dir="rtl" className="bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-100">
        <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← חזרה לאנליסט</button>
        <h3 className="font-bold text-gray-800">🧭 סוכן תכנון הקמפיין</h3>
        <p className="text-xs text-gray-500">מכין תוכנית למבנה החשבון ולקמפיינים חדשים. קמפיין חדש נבנה כטיוטה בבונה הקמפיינים, נבדק אצלכם ועולה מושהה - שום דבר לא רץ עד שמפעילים.</p>
      </div>
      <div className="p-4 space-y-4">
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        {job?.analyst && (
          <div className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-2 space-y-1">
            <b>ההצעה של האנליסט:</b> {job.analyst.title}
            <p className="text-gray-700 whitespace-pre-wrap">{job.analyst.brief}</p>
          </div>
        )}
        {!job?.analyst && job?.instruction && <p className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-2"><b>ההוראה:</b> {job.instruction}</p>}

        {out && (
          <>
            <div className="rounded-lg border border-gray-200 p-3 space-y-2">
              <b className="text-sm">התוכנית</b>
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{out.summary}</p>
              {out.structure?.length > 0 && (
                <div className="text-xs space-y-0.5">
                  <b>איך החשבון ייראה:</b>
                  {out.structure.map((s: string, i: number) => <p key={i}>• {s}</p>)}
                </div>
              )}
              {out.budget && (out.budget.nowDailyIls || out.budget.afterDailyIls) && (
                <p className="text-xs"><b>תקציב יומי:</b> עכשיו ₪{out.budget.nowDailyIls ?? '?'} → אחרי ₪{out.budget.afterDailyIls ?? '?'}{out.budget.note ? ` · ${out.budget.note}` : ''}</p>
              )}
            </div>

            <div className="space-y-2">
              <b className="text-sm">✨ קמפיינים חדשים ({out.newCampaigns?.length || 0})</b>
              {!out.newCampaigns?.length && <p className="text-xs text-gray-500">הסוכן לא מציע קמפיין חדש - המבנה הנוכחי נכון לדעתו.</p>}
              {(out.newCampaigns || []).map((n: any) => (
                <div key={n.id} className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 text-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <b className="text-sm">{n.title}</b>
                    {n.dailyBudgetIls && <span className="whitespace-nowrap bg-white border rounded px-1.5">₪{n.dailyBudgetIls} ליום</span>}
                  </div>
                  <p className="text-gray-700"><b>למה:</b> {n.why}</p>
                  <p><b>הגדרות מועתקות מ:</b> {n.baseName || n.baseCampaignId}</p>
                  {n.warnings?.map((w: string, i: number) => <p key={i} className="text-amber-800">⚠️ {w}</p>)}
                  <label className="block"><b>ההוראה לבונה הקמפיינים</b>{!n.draftId && ' (אפשר לערוך)'}:</label>
                  <textarea value={edits[n.id] ?? n.instruction} onChange={e => setEdits(x => ({ ...x, [n.id]: e.target.value }))} disabled={!!n.draftId} rows={4} className="w-full border rounded p-1.5 bg-white disabled:bg-gray-50" />
                  {n.successMetric && <p className="text-gray-600"><b>מדד הצלחה:</b> {n.successMetric} · בדיקה אחרי {n.testDays} ימים</p>}
                  {n.lastError && !n.draftId && <p className="text-red-700">הניסיון הקודם נכשל: {n.lastError}</p>}
                  <div className="flex gap-2 pt-1">
                    {n.draftId ? (
                      <button onClick={() => onOpenDraft?.(n.draftId)} className="bg-green-600 hover:bg-green-700 text-white font-bold rounded px-2 py-1">📂 פתח את הטיוטה בבונה</button>
                    ) : (
                      <button onClick={() => build(n)} disabled={!!buildFor || !!busy} className="bg-sky-600 hover:bg-sky-700 text-white font-bold rounded px-2 py-1 disabled:opacity-50 flex items-center gap-1">
                        {buildFor === n.id && <Loader2 className="w-3 h-3 animate-spin" />} 📝 בנה טיוטה
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {out.changes?.length > 0 && (
              <div className="space-y-1">
                <b className="text-sm">🔧 שינויים בקמפיינים הקיימים (מבוצעים באישור מ"ניתוח והצעות")</b>
                {out.changes.map((c: any, i: number) => (
                  <div key={i} className="text-xs border border-gray-200 rounded-lg p-2">
                    <b>{c.targetName}</b>: {c.what}
                    {c.why && <p className="text-gray-600">{c.why}</p>}
                    {c.campaignId && onOpenCampaign && <button onClick={() => onOpenCampaign({ id: c.campaignId, name: c.targetName })} className="text-blue-700 hover:underline">🔧 לבצע מ"ניתוח והצעות"</button>}
                  </div>
                ))}
              </div>
            )}

            {out.testPlan && <p className="text-xs bg-gray-50 rounded-lg p-2"><b>איך נבדוק:</b> {out.testPlan}</p>}

            <div className="flex gap-3 text-xs">
              {!anyDraft && job.status === 'draft' && <button onClick={replan} disabled={!!busy} className="text-sky-700 hover:underline">🔁 תכנן שוב עם הערה</button>}
              {job.status === 'draft' && !anyDraft && <button onClick={discard} className="text-gray-600 hover:underline">בטל תוכנית</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
