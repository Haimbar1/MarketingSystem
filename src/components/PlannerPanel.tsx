// 🧭 The campaign planner's screen (Haim, 2026-12-11): the plan (summary, structure, budget, changes to
// existing campaigns, test plan) and up to 3 new campaigns — each with its base campaign and the
// instruction for the builder (editable), "📝 בנה טיוטה" = the builder's draft, opened in the builder for
// review and "אשר והעלה" (uploaded PAUSED). Server: server/campaignPlanner.ts.
import ReusedBar from './ReusedBar';
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const post = (url: string, body?: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

export default function PlannerPanel({ start, onBack, onOpenCampaign, onOpenDraft, onAgent }: {
  start: { reportId?: number; recId?: string; instruction?: string; jobId?: number; weekReview?: { since: string; until: string; campaignId?: string; weeks?: any[] } };
  onBack: () => void;
  onOpenCampaign?: (c: { id: string; name: string }) => void;
  onOpenDraft?: (id: number) => void;
  onAgent?: (agent: 'copywriter' | 'creative', start: any) => void;
}) {
  const [job, setJob] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [buildFor, setBuildFor] = useState('');

  // a week check: read Meta first, then the AI — two requests, each inside the 60s limit
  const thinkWeek = async (id: number) => {
    setError('');
    // two steps on the server (why it was good → what to change), each its own request
    for (let i = 0; i < 3; i++) {
      setBusy(i === 0 ? 'שלב 1 מתוך 2: מנתח מה עשה את השבוע הזה טוב…' : 'שלב 2 מתוך 2: מכין את השינויים לחזרה להגדרות של אז…');
      const d = await post(`/api/analyst/week-review/${id}/think`);
      if (!d?.success) { setError(`${d?.error === 'שגיאת רשת' ? 'החיבור נקטע' : d?.error || 'שגיאה'} — מה שנעשה נשמר, אפשר לנסות שוב.`); break; }
      setJob(d.job);
      if (d.job?.output) break;
    }
    setBusy('');
  };
  useEffect(() => {
    (async () => {
      setBusy(start.weekReview ? 'קורא ממטא את השבוע שבחרתם, מה רץ אז ומה השתנה מאז (יומן הפעילות של החשבון)…' : 'סוכן התכנון קורא את הניתוח, הקהלים והתוצאות ומכין תוכנית…');
      const d = start.jobId ? await fetch(`/api/agents/jobs/${start.jobId}`).then(r => r.json()).catch(() => null)
        : start.weekReview ? await post('/api/analyst/week-review', start.weekReview)
        : await post('/api/agents/planner/start', start);
      if (!d?.success) { setError(d?.error === 'שגיאת רשת' ? 'החיבור נקטע - נסו שוב' : d?.error || 'שגיאה'); setBusy(''); return; }
      setJob(d.job); setBusy('');
      if (d.job?.input?.weekReview && !d.job.output) await thinkWeek(d.job.id);
    })();
  }, []);

  const fresh = async () => {
    setBusy(start.weekReview ? 'קורא שוב ממטא את השבוע…' : 'מתכנן מחדש…'); setError('');
    const d = start.weekReview ? await post('/api/analyst/week-review', { ...start.weekReview, fresh: true }) : await post('/api/agents/planner/start', { ...start, fresh: true });
    if (!d?.success) { setError(d?.error || 'שגיאה'); setBusy(''); return; }
    setJob(d.job); setBusy('');
    if (d.job?.input?.weekReview && !d.job.output) await thinkWeek(d.job.id);
  };

  // check again against the same week, after the changes were made — a new check; the old one (what was done) stays
  const recheck = async () => {
    const wr = job?.input?.weekReview;
    if (!wr) return;
    setBusy('קורא שוב ממטא את ההגדרות של היום ומשווה לשבוע ההוא…'); setError('');
    const weeks = start.weekReview?.weeks || job?.input?.ai?.crmWeeks || [];
    const d = await post('/api/analyst/week-review', { since: wr.since, until: wr.until, campaignId: wr.campaignId || undefined, weeks, recheck: true, previousJobId: job.id });
    if (!d?.success) { setError(d?.error || 'שגיאה'); setBusy(''); return; }
    setJob(d.job); setBusy('');
    if (d.job?.input?.weekReview && !d.job.output) await thinkWeek(d.job.id);
  };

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
    <div dir="rtl" className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-100">
        <button onClick={onBack} className="text-xs text-blue-700 hover:underline">← חזרה לאנליסט</button>
        <h3 className="font-bold text-gray-800">🧭 סוכן תכנון הקמפיין</h3>
        <p className="text-xs text-gray-500">שינוי בקמפיין קיים (גיל, מגדר, מיקום, תקציב, עצירה) מבוצע על הסט או המודעה הקיימים, בלחיצה על "✅ בצע". קמפיין חדש מוצע רק כשמבקשים קמפיין חדש, נבנה כטיוטה ועולה מושהה.</p>
      </div>
      <div className="p-4 space-y-4">
        {busy && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
        <ReusedBar job={job} what="התוכנית הוכנה" again="תכנן מחדש" onFresh={fresh} busy={!!busy} />
        {job?.input?.weekReview?.recheck && job.output && <p className="text-xs bg-green-50 border border-green-200 rounded-lg p-2">🔁 בדיקה חוזרת אחרי השינויים - מה כבר חזר להיות כמו בשבוע ההוא ומה עדיין שונה. התוצאות עצמן ישתנו רק אחרי כמה ימים.</p>}
        {!busy && job?.input?.weekReview && job.output && (
          <button onClick={recheck} className="w-full border-2 border-green-600 text-green-800 font-bold rounded-lg py-2 text-sm hover:bg-green-50">🔁 בדוק שוב מול השבוע הזה - מה כבר חזר ומה עדיין שונה</button>
        )}
        {!busy && job?.input?.weekReview && !job.output && <button onClick={() => thinkWeek(job.id)} className="w-full bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-lg py-2 text-sm">↻ לנסות שוב את הניתוח</button>}
        {job?.analyst && (
          <div className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-2 space-y-1">
            <b>ההצעה של האנליסט:</b> {job.analyst.title}
            <p className="text-gray-700 whitespace-pre-wrap">{job.analyst.brief}</p>
          </div>
        )}
        {!job?.analyst && job?.instruction && <p className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-2"><b>ההוראה:</b> {job.instruction}</p>}

        {out?.week && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2 text-sm">
            <b>🔍 השבוע <span dir="ltr">{out.week.since.slice(8, 10)}.{out.week.since.slice(5, 7)}–{out.week.until.slice(8, 10)}.{out.week.until.slice(5, 7)}</span></b>
            {out.week.then?.length > 0 && <div><div className="text-xs font-bold text-gray-700">מה רץ אז</div>{out.week.then.map((t: string, i: number) => <p key={i} className="text-xs">• {t}</p>)}</div>}
            {out.week.sinceThen?.length > 0 && <div><div className="text-xs font-bold text-gray-700">מה השתנה מאז</div>{out.week.sinceThen.map((t: string, i: number) => <p key={i} className="text-xs">• {t}</p>)}</div>}
            {out.week.why?.length > 0 && <div><div className="text-xs font-bold text-gray-700">למה הוא היה טוב</div>{out.week.why.map((w: any, i: number) => <p key={i} className="text-xs">• {w.cause} <span className="text-gray-500">({w.confidence === 'high' ? 'ביטחון גבוה' : w.confidence === 'low' ? 'ביטחון נמוך' : 'ביטחון בינוני'})</span></p>)}</div>}
            {out.week.caveats?.length > 0 && <div className="text-xs text-amber-900">⚠️ {out.week.caveats.join(' · ')}</div>}
            <p className="text-[11px] text-gray-500">{out.week.logError ? `יומן הפעילות של מטא לא נקרא (${out.week.logError}) - ההשוואה רק לפי התוצאות.` : `נקראו ${out.week.logEvents} שינויים מיומן הפעילות של החשבון.`} השינויים לחזרה - למטה, כל אחד מבוצע רק בלחיצה.</p>
            {out.week.skippedNoop?.length > 0 && <p className="text-[11px] text-gray-500">הוסרו {out.week.skippedNoop.length} הצעות שלא משנות כלום (כבר במצב הזה): {out.week.skippedNoop.join(' · ')}</p>}
          </div>
        )}
        {out && (
          <>
            <div className="rounded-lg border border-gray-200 p-3 space-y-2">
              <b className="text-sm">{out.week ? 'הסיכום' : 'התוכנית'}</b>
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

            {out.changes?.length > 0 && (
              <div className="space-y-2">
                <b className="text-sm">🔧 שינויים לביצוע — קמפיין, סט ומודעה ({out.changes.length})</b>
                <p className="text-xs text-gray-500">כל שינוי מבוצע רק כשלוחצים עליו, עם אותן בדיקות של "ניתוח והצעות" (נקרא שוב ממטא, תקציב עד ±50%, לא עוצרים מודעה פעילה אחרונה), ונרשם עם אפשרות ביטול.</p>
                {out.changes.map((c: any) => <ChangeRow key={c.id} c={c} job={job} cur={job.input?.currency} rate={job.input?.ilsPerCurrencyUnit} setJob={setJob} onOpenCampaign={onOpenCampaign} onAgent={onAgent} />)}
              </div>
            )}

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

            {out.testPlan && <p className="text-xs bg-gray-50 rounded-lg p-2"><b>איך נבדוק:</b> {out.testPlan}</p>}

            <div className="flex gap-3 text-xs">
              {!anyDraft && !out?.week && job.status === 'draft' && <button onClick={replan} disabled={!!busy} className="text-sky-700 hover:underline">🔁 תכנן שוב עם הערה</button>}
              {job.status === 'draft' && !anyDraft && <button onClick={discard} className="text-gray-600 hover:underline">בטל תוכנית</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const ACTION_HE: Record<string, string> = {
  pause_campaign: '⏸️ עצירת קמפיין', activate_campaign: '▶️ הפעלת קמפיין', pause_adset: '⏸️ עצירת סט', activate_adset: '▶️ הפעלת סט',
  set_adset_daily_budget: '💰 תקציב סט', set_campaign_daily_budget: '💰 תקציב קמפיין', set_adset_age: '🎂 גיל', apply_value_rule_set: '⚖️ כללי ערך',
  set_adset_places: '📍 מקומות', set_adset_genders: '🚻 מגדר', set_adset_advantage_audience: '🎯 הרחבת קהל Advantage+', remove_audience_network: '🚫 הסרת Audience Network', restore_ad_creative: '↩️ החזרת המודעה למה שהיה', recreate_ad: '♻️ שחזור מודעה שנמחקה', pause_ad: '⏸️ עצירת מודעה', activate_ad: '▶️ הפעלת מודעה',
  ad_texts: '✍️ טקסטים למודעה', ad_media: '🎨 תמונות למודעה', manual: '💡 המלצה',
};
const DIRECT = ['pause_campaign', 'activate_campaign', 'pause_adset', 'activate_adset', 'set_adset_daily_budget', 'set_campaign_daily_budget', 'set_adset_age', 'apply_value_rule_set', 'set_adset_places', 'set_adset_genders', 'set_adset_advantage_audience', 'remove_audience_network', 'restore_ad_creative', 'recreate_ad', 'pause_ad', 'activate_ad'];
const GENDER_HE: Record<string, string> = { all: 'כולם', female: 'נשים', male: 'גברים' };

function ChangeRow({ c, job, cur, rate, setJob, onOpenCampaign, onAgent }: any) {
  const [budget, setBudget] = useState<string>(c.params?.dailyBudget != null ? String(c.params.dailyBudget) : '');
  const [busy, setBusy] = useState(false);
  const isBudget = /daily_budget/.test(c.action);
  const curHe = ({ USD: '$', EUR: '€', ILS: '₪' } as Record<string, string>)[cur] || cur || '';
  const detail = isBudget ? null
    : c.action === 'set_adset_age' ? `${c.params.ageMin}–${c.params.ageMax}`
    : c.action === 'set_adset_places' ? (c.params.places || []).map((p: any) => `${p.name}${p.radiusKm ? ` +${p.radiusKm} ק"מ` : ''}`).join(', ')
    : c.action === 'set_adset_genders' ? GENDER_HE[c.params.genders]
    : c.action === 'set_adset_advantage_audience' ? (c.params.enabled ? 'להפעיל' : 'לבטל - רק הקהל שהוגדר') : c.params?.instruction || null;

  const exec = async () => {
    const msg = `לבצע עכשיו במטא: ${ACTION_HE[c.action] || c.action} — ${c.targetName || c.targetId}${isBudget ? ` ל-${budget} ${curHe} ליום` : detail ? ` (${detail})` : ''}?`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    const d = await post(`/api/agents/jobs/${job.id}/changes/${c.id}/execute`, isBudget ? { params: { dailyBudget: Number(budget) } } : {});
    setBusy(false);
    if (d?.changes) setJob((j: any) => ({ ...j, output: { ...j.output, changes: d.changes } }));
    else if (!d?.success) window.alert(d?.error || 'הביצוע נכשל');
  };
  const setStatus = async (status: string, jobId?: number) => {
    const d = await post(`/api/agents/jobs/${job.id}/changes/${c.id}/status`, { status, jobId });
    if (d?.changes) setJob((j: any) => ({ ...j, output: { ...j.output, changes: d.changes } }));
  };
  const handOff = async () => {
    await setStatus('handed');
    onAgent?.(c.action === 'ad_texts' ? 'copywriter' : 'creative', { reportId: job.reportId, campaignId: c.campaignId, adIds: c.targetIds, instruction: c.params?.instruction || c.what });
  };

  const done = c.status === 'done', dismissed = c.status === 'dismissed';
  return (
    <div className={`text-xs border rounded-lg p-2 space-y-1 ${done ? 'bg-green-50 border-green-200' : dismissed ? 'opacity-50 border-gray-200' : 'border-gray-200'}`}>
      <div className="flex flex-wrap items-center gap-1">
        <span className="bg-gray-100 rounded px-1.5 font-bold">{ACTION_HE[c.action] || c.action}</span>
        <b>{c.targetName}</b>
      </div>
      <p>{c.what}</p>
      {detail && c.action !== 'manual' && <p className="text-gray-700">← {detail}</p>}
      {c.why && <p className="text-gray-600">{c.why}</p>}
      {isBudget && !done && (
        <label className="flex items-center gap-1">תקציב יומי חדש:
          <input value={budget} onChange={e => setBudget(e.target.value.replace(/[^\d.]/g, ''))} className="w-20 border rounded px-1" /> {curHe}
          {rate && cur !== 'ILS' && Number(budget) > 0 && <span className="text-gray-500">(≈₪{Math.round(Number(budget) * rate)})</span>}
        </label>
      )}
      {c.result && <p className={c.result.ok ? 'text-green-800' : 'text-red-700'}>{c.result.ok ? `✔️ בוצע · ${c.result.by}` : `✖️ ${c.result.error}`}{c.result.note ? ` · ${c.result.note}` : ''}</p>}
      {c.status === 'handed' && <p className="text-purple-800">עבר לסוכן</p>}
      <div className="flex flex-wrap gap-2 pt-0.5">
        {(DIRECT.includes(c.action) || !['manual', 'ad_texts', 'ad_media'].includes(c.action)) && !done && !dismissed && (
          <button onClick={exec} disabled={busy} className="bg-sky-600 hover:bg-sky-700 text-white font-bold rounded px-2 py-1 disabled:opacity-50 flex items-center gap-1">{busy && <Loader2 className="w-3 h-3 animate-spin" />} ✅ בצע</button>
        )}
        {(c.action === 'ad_texts' || c.action === 'ad_media') && !dismissed && (
          <button onClick={handOff} className={`${c.action === 'ad_texts' ? 'bg-purple-600 hover:bg-purple-700' : 'bg-pink-600 hover:bg-pink-700'} text-white font-bold rounded px-2 py-1`}>{c.action === 'ad_texts' ? '✍️ לקופירייטר' : '🎨 לסוכן הקריאייטיב'}</button>
        )}
        {c.action === 'manual' && c.campaignId && onOpenCampaign && <button onClick={() => onOpenCampaign({ id: c.campaignId, name: c.targetName })} className="text-blue-700 hover:underline">פתח את הקמפיין</button>}
        {!done && (dismissed ? <button onClick={() => setStatus('open')} className="text-blue-700 hover:underline">בטל</button> : <button onClick={() => setStatus('dismissed')} className="text-gray-600 hover:underline">לא רלוונטי</button>)}
      </div>
    </div>
  );
}
