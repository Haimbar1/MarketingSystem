// ✏️ A copy of a lead form with other words (Haim, 2026-12-25 — "for the multifocal campaign I need to change the
// form's wording a little"), then into the ad that should use it. Meta doesn't let a form be edited, so it's always
// a new form; the questions themselves (and their keys) stay. Server: server/leadForms.ts (duplicate / attach).
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

export type Risk = { id: string; level: 'bad' | 'warn' | 'ok' | 'unknown'; text: string };
export type FormAd = { id: string; name: string; campaign: string; running: boolean; formId?: string };
const post = (url: string, body: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

// "🔗 connect to an ad": the ads that open a lead form
export function AttachForm({ formId, formName, ads, onDone, warn }: { formId: string; formName: string; ads: FormAd[]; onDone: () => void; warn?: string }) {
  const [adId, setAdId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = ads.filter(a => a.formId !== formId);
  const attach = async () => {
    const a = can.find(x => x.id === adId);
    if (!a || !window.confirm(`לחבר את הטופס "${formName}" למודעה "${a.name}" בקמפיין "${a.campaign}"?${warn ? `\n\n⚠️ ${warn}` : ''}\n\nהוא יחליף את הטופס שיש בה היום. המודעה חוזרת לבדיקה קצרה של מטא, ואפשר לבטל ב"שינויים".`)) return;
    setBusy(true); setError('');
    const d = await post(`/api/lead-forms/${formId}/attach`, { adId });
    setBusy(false);
    if (d?.success) onDone(); else setError(d?.error || 'נכשל');
  };
  if (!can.length) return <p className="text-xs text-gray-500">אין מודעה אחרת של טופס לידים לחבר אליה.</p>;
  return (
    <div className="space-y-1.5">
      <select value={adId} onChange={e => setAdId(e.target.value)} disabled={busy} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-xs bg-white">
        <option value="">לאיזו מודעה לחבר?</option>
        {can.map(a => <option key={a.id} value={a.id}>{a.running ? '🟢' : '⏸️'} {a.name} · קמפיין: {a.campaign}</option>)}
      </select>
      <button onClick={attach} disabled={!adId || busy} className="text-xs font-bold bg-green-600 hover:bg-green-700 text-white rounded-lg px-3 py-1.5 disabled:opacity-50">{busy ? 'מחבר…' : '🔗 חבר את הטופס למודעה'}</button>
      {error && <p className="text-xs text-red-700 bg-red-50 rounded p-1.5">{error}</p>}
    </div>
  );
}

export default function FormCopyEditor({ form, ads, onCreated, onDone, onClose }: { form: { id: string; name: string }; ads: FormAd[]; onCreated: () => void; onDone: (text: string) => void; onClose: () => void }) {
  const [f, setF] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ id: string; name: string; notes: string[] } | null>(null);
  useEffect(() => {
    fetch(`/api/lead-forms/${form.id}/full`).then(r => r.json()).then(d => {
      if (!d?.success) return setError(d?.error || 'לא הצלחנו לקרוא את הטופס');
      setF({ ...d.form, name: `${d.form.name} - עותק`, intro: d.form.introLines.join('\n'), wasHigher: d.form.higherIntent, higherIntent: false, dropDisclaimer: false, drop: [] });
    }).catch(() => setError('שגיאת רשת'));
  }, [form.id]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  const create = async () => {
    if (!window.confirm(`ליצור טופס חדש "${f.name}"?\n\nהטופס המקורי לא משתנה, ושום מודעה לא משתנה עד שתחברו אליה את החדש.`)) return;
    setBusy(true); setError('');
    const edits = { name: f.name, headline: f.headline, introTitle: f.introTitle, introLines: f.intro.split('\n'), introButton: f.introButton, thanksTitle: f.thanksTitle, thanksBody: f.thanksBody, labels: Object.fromEntries(f.questions.filter((q: any) => q.custom).map((q: any) => [q.i, q.label])), higherIntent: f.higherIntent, dropDisclaimer: f.dropDisclaimer, dropQuestions: f.drop };
    let d = await post(`/api/lead-forms/${form.id}/duplicate`, { edits });
    if (!d?.success && d?.needPrivacy) {
      const u = window.prompt('בטופס המקורי לא נמצא קישור למדיניות פרטיות, ומטא דורשת אותו. הדביקו קישור (https://...):', '');
      if (u?.trim()) d = await post(`/api/lead-forms/${form.id}/duplicate`, { edits, privacyUrl: u.trim() });
    }
    setBusy(false);
    if (d?.success) { setMade({ id: d.id, name: d.name, notes: d.notes || [] }); onCreated(); } else setError(d?.error || 'נכשל');
  };

  const sms: Risk | undefined = f?.risks?.find((r: Risk) => r.id === 'sms');
  const field = (label: string, k: string, area = false) => (
    <label className="block text-xs text-gray-600">{label}
      {area ? <textarea rows={3} value={f[k]} disabled={busy} onChange={e => set(k, e.target.value)} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />
        : <input value={f[k]} disabled={busy} onChange={e => set(k, e.target.value)} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />}
    </label>
  );
  return (
    <div className="border-2 border-purple-300 bg-purple-50 rounded-xl p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <b className="text-purple-900 text-sm">{made ? `✅ הטופס "${made.name}" נוצר` : `✏️ עותק מתוקן של "${form.name}"`}</b>
        <button onClick={onClose} className="text-xs text-gray-500 underline shrink-0">סגור</button>
      </div>
      {made ? (
        <>
          {made.notes.map((n, i) => <p key={i} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-1.5">⚠️ {n}</p>)}
          <p className="text-xs text-gray-700">עוד צעד אחד: לבחור איזו מודעה תשתמש בו.</p>
          <AttachForm formId={made.id} formName={made.name} ads={ads} onDone={() => onDone(`✓ הטופס "${made.name}" חובר למודעה`)} />
        </>
      ) : !f ? (error ? null : <Loader2 className="w-4 h-4 animate-spin" />) : (
        <>
          <p className="text-[11px] text-gray-600">מטא לא מאפשרת לערוך טופס קיים, לכן נוצר טופס חדש.</p>
          <div className="bg-white border border-gray-200 rounded-lg p-2 space-y-1.5 text-xs">
            <b className="text-gray-800">מה הלקוח צריך לעבור כדי לשלוח</b>
            <div className="text-green-800">✅ אימות SMS: כבוי תמיד בטופס החדש{sms && sms.level !== 'ok' ? ` (במקור: ${sms.text})` : ''}</div>
            <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={f.higherIntent} disabled={busy} onChange={e => set('higherIntent', e.target.checked)} /><span>מסך אישור נוסף לפני השליחה ("כוונה גבוהה"){f.wasHigher ? ' - היה במקור, כיבינו כדי לקבל יותר לידים' : ''}</span></label>
            {f.risks?.some((r: Risk) => r.id === 'disclaimer') && <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={!f.dropDisclaimer} disabled={busy} onChange={e => set('dropDisclaimer', !e.target.checked)} /><span>להשאיר את תיבות ההסכמה שחובה לסמן. אם הן שם מסיבה משפטית (למשל אישור דיוור) - השאירו.</span></label>}
            <div className="text-gray-600 pt-1">שאלות בטופס (הורידו סימון ממה שמיותר):</div>
            {f.questions.map((q: any) => <label key={q.i} className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={!f.drop.includes(q.i)} disabled={busy || q.phone} onChange={e => set('drop', e.target.checked ? f.drop.filter((x: number) => x !== q.i) : [...f.drop, q.i])} /><span>{q.label}{q.phone ? ' (חובה)' : ''}</span></label>)}
          </div>
          {field('שם הטופס (רק אתם רואים)', 'name')}
          {field('כותרת הפתיחה', 'introTitle')}
          {field('טקסט הפתיחה', 'intro', true)}
          {field('כותרת מעל השאלות', 'headline')}
          {f.questions.map((q: any, i: number) => q.custom && !f.drop.includes(q.i) ? (
            <label key={i} className="block text-xs text-gray-600">שאלה
              <input value={q.label} disabled={busy} onChange={e => set('questions', f.questions.map((x: any, j: number) => (j === i ? { ...x, label: e.target.value } : x)))} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />
            </label>
          ) : null)}
          {f.hasThanks && <>{field('כותרת עמוד התודה', 'thanksTitle')}{field('טקסט עמוד התודה', 'thanksBody', true)}</>}
          <button onClick={create} disabled={busy || !f.name.trim()} className="text-sm font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-lg px-4 py-2 disabled:opacity-50">{busy ? 'יוצר…' : '✨ צור את הטופס החדש'}</button>
        </>
      )}
      {error && <p className="text-xs text-red-700 bg-red-50 rounded p-1.5 whitespace-pre-wrap">{error}</p>}
    </div>
  );
}
