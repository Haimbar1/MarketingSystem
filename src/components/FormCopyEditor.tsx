// ✏️ A copy of a lead form with other words (Haim, 2026-12-25 — "for the multifocal campaign I need to change the
// form's wording a little"), then into the ad that should use it. Meta doesn't let a form be edited, so it's always
// a new form; the questions themselves (and their keys) stay. Server: server/leadForms.ts (duplicate / attach).
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

export type Risk = { id: string; level: 'bad' | 'warn' | 'ok' | 'unknown'; text: string };
export type FormAd = { id: string; name: string; campaign: string; running: boolean; formId?: string; formIds?: string[] };
const post = (url: string, body: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

// Meta gives its standard questions in English
export const he = (l: string) => ({ 'full name': 'שם מלא', 'first name': 'שם פרטי', 'last name': 'שם משפחה', 'phone number': 'טלפון', phone: 'טלפון', email: 'אימייל', city: 'עיר' } as Record<string, string>)[l.trim().toLowerCase().replace(/_/g, ' ')] || l;

type Named = { id: string; name: string };
const uses = (a: FormAd, formId: string) => (a.formIds || [a.formId]).includes(formId);
async function connect(form: Named, a: FormAd, warn?: string): Promise<{ ok: boolean; error?: string } | null> {
  if (!window.confirm(`לחבר את הטופס "${form.name}" למודעה "${a.name}" בקמפיין "${a.campaign}"?${warn ? `\n\n⚠️ ${warn}` : ''}\n\nהוא יחליף את הטופס שיש בה היום. המודעה חוזרת לבדיקה קצרה של מטא, ואפשר לבטל ב"שינויים".`)) return null;
  const d = await post(`/api/lead-forms/${form.id}/attach`, { adId: a.id });
  return { ok: !!d?.success, error: d?.error || 'נכשל' };
}

// Every ad with the form it opens today; what is connected says so, the rest have one button (Haim, 2026-12-25:
// "I need to see it is already connected, and then change it - not a whole dropdown every time").
// `was` = the form this one was edited from: its ads come first.
export function AttachForm({ form, ads, forms, onDone, warn, was }: { form: Named; ads: FormAd[]; forms: Named[]; onDone: () => void; warn?: string; was?: string }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const rank = (a: FormAd) => (uses(a, form.id) ? 0 : was && uses(a, was) ? 1 : 2);
  const go = async (a: FormAd) => {
    setBusy(a.id); setError('');
    const r = await connect(form, a, warn);
    setBusy('');
    if (r?.ok) onDone(); else if (r) setError(r.error || 'נכשל');
  };
  if (!ads.length) return <p className="text-xs text-gray-500">אין בחשבון מודעה של טופס לידים לחבר אליה.</p>;
  return (
    <div className="space-y-1">
      {[...ads].sort((a, b) => rank(a) - rank(b)).map(a => (
        <div key={a.id} className={`flex items-center gap-2 text-xs rounded-lg border p-2 ${uses(a, form.id) ? 'bg-green-50 border-green-300' : 'bg-white border-gray-200'}`}>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-gray-800">{a.running ? '🟢' : '⏸️'} {a.name}</div>
            <div className="text-[11px] text-gray-500">קמפיין: {a.campaign}</div>
            {!uses(a, form.id) && <div className="text-[11px] text-gray-500">הטופס שלה היום: {forms.find(f => uses(a, f.id))?.name || 'טופס אחר'}</div>}
          </div>
          {uses(a, form.id) ? <b className="text-green-800 shrink-0">✓ מחובר</b>
            : <button onClick={() => go(a)} disabled={!!busy} className="shrink-0 font-bold bg-green-600 hover:bg-green-700 text-white rounded-lg px-2.5 py-1 disabled:opacity-50">{busy === a.id ? 'מחבר ובודק…' : '🔗 חבר'}</button>}
        </div>
      ))}
      {error && <p className="text-xs text-red-700 bg-red-50 rounded p-1.5">לא חובר: {error}</p>}
    </div>
  );
}

// a connected ad → another form instead
export function SwapForm({ ad, now, forms, onDone }: { ad: FormAd; now: string; forms: (Named & { risks?: Risk[] })[]; onDone: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const others = forms.filter(f => f.id !== now);
  const go = async (f: Named & { risks?: Risk[] }) => {
    setBusy(f.id); setError('');
    const r = await connect(f, ad, f.risks?.find(x => x.level === 'bad')?.text);
    setBusy('');
    if (r?.ok) onDone(f.name); else if (r) setError(r.error || 'נכשל');
  };
  return (
    <div className="bg-green-50 border border-green-300 rounded-lg p-2 text-xs space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><b className="text-green-900">✓ מחובר למודעה "{ad.name}"</b><div className="text-[11px] text-gray-600">{ad.running ? '🟢 רצה' : '⏸️ לא רצה'} · קמפיין: {ad.campaign}</div></div>
        {others.length > 0 && <button onClick={() => setOpen(o => !o)} disabled={!!busy} className="shrink-0 border border-gray-300 bg-white rounded px-2 py-1 hover:bg-gray-50">{open ? 'סגור' : '🔁 החלף טופס'}</button>}
      </div>
      {open && <div className="space-y-1">
        <div className="text-gray-600">איזה טופס המודעה תפתח במקום?</div>
        {others.map(f => <div key={f.id} className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg p-1.5"><span className="flex-1 min-w-0">{f.name}</span><button onClick={() => go(f)} disabled={!!busy} className="shrink-0 font-bold bg-green-600 hover:bg-green-700 text-white rounded px-2 py-0.5 disabled:opacity-50">{busy === f.id ? 'מחבר ובודק…' : 'בחר'}</button></div>)}
      </div>}
      {error && <p className="text-red-700 bg-red-50 rounded p-1.5">לא הוחלף: {error}</p>}
    </div>
  );
}

export default function FormCopyEditor({ form, ads, forms, onCreated, onDone, onClose }: { form: { id: string; name: string }; ads: FormAd[]; forms: Named[]; onCreated: () => void; onDone: (text: string) => void; onClose: () => void }) {
  const [f, setF] = useState<any>(null);
  const [orig, setOrig] = useState<any>(null); // the form as it is today (Haim, 2026-12-25: "show me exactly what was there")
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ id: string; name: string; notes: string[] } | null>(null);
  useEffect(() => {
    fetch(`/api/lead-forms/${form.id}/full`).then(r => r.json()).then(d => {
      if (!d?.success) return setError(d?.error || 'לא הצלחנו לקרוא את הטופס');
      const now = { ...d.form, intro: d.form.introLines.join('\n'), dropDisclaimer: false, drop: [] };
      setOrig(now); setF({ ...now, name: `${d.form.name} - חדש` });
    }).catch(() => setError('שגיאת רשת'));
  }, [form.id]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  const create = async () => {
    if (!window.confirm(`ליצור טופס חדש "${f.name}"?\n\n${changes.length ? `מה שונה מהיום:\n${changes.map(c => `• ${c}`).join('\n')}` : 'הוא יהיה זהה לטופס של היום.'}\n\nהטופס המקורי לא משתנה, ושום מודעה לא משתנה עד שתחברו אליה את החדש.`)) return;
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
  const was = (v: string) => <span className="block text-[11px] text-gray-500 whitespace-pre-wrap">היום: {v || 'ריק'}</span>;
  // what will be different from today, in one list above the button
  const TEXTS: [string, string][] = [['introTitle', 'כותרת הפתיחה'], ['intro', 'טקסט הפתיחה'], ['headline', 'הכותרת מעל השאלות'], ['thanksTitle', 'כותרת עמוד התודה'], ['thanksBody', 'טקסט עמוד התודה']];
  const changes: string[] = !f || !orig ? [] : [
    ...(sms && (sms.level === 'bad' || sms.level === 'warn') ? ['אימות SMS: יכבה'] : []),
    ...(f.higherIntent !== orig.higherIntent ? [`מסך אישור נוסף: ${f.higherIntent ? 'יידלק' : 'יכבה'}`] : []),
    ...(f.dropDisclaimer ? ['תיבות ההסכמה: יירדו'] : []),
    ...f.questions.filter((q: any) => f.drop.includes(q.i)).map((q: any) => `השאלה "${he(q.label)}": תרד`),
    ...f.questions.filter((q: any, i: number) => q.custom && !f.drop.includes(q.i) && q.label !== orig.questions[i].label).map((q: any) => `ניסוח שאלה: "${q.label}"`),
    ...TEXTS.filter(([k]) => f[k] !== orig[k]).map(([, l]) => `${l}: מלל חדש`),
  ];
  const field = (label: string, k: string, area = false) => (
    <label className="block text-xs text-gray-600">{label}
      {area ? <textarea rows={3} value={f[k]} disabled={busy} onChange={e => set(k, e.target.value)} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />
        : <input value={f[k]} disabled={busy} onChange={e => set(k, e.target.value)} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />}
      {k !== 'name' && f[k] !== orig[k] && was(orig[k])}
    </label>
  );
  return (
    <div className="border-2 border-purple-300 bg-purple-50 rounded-xl p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <b className="text-purple-900 text-sm">{made ? `✅ הטופס "${made.name}" נוצר` : `✏️ עריכת "${form.name}"`}</b>
        <button onClick={onClose} className="text-xs text-gray-500 underline shrink-0">סגור</button>
      </div>
      {made ? (
        <>
          {made.notes.map((n, i) => <p key={i} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-1.5">⚠️ {n}</p>)}
          <p className="text-xs text-gray-700">עוד צעד אחד: לחבר אותו למודעה. עד אז המודעה ממשיכה עם הטופס הקודם.</p>
          <AttachForm form={made} was={form.id} ads={ads} forms={forms} onDone={() => onDone(`✓ הטופס "${made.name}" חובר למודעה`)} />
        </>
      ) : !f ? (error ? null : <Loader2 className="w-4 h-4 animate-spin" />) : (
        <>
          <p className="text-xs text-gray-700">זה <b>הטופס כמו שהוא היום</b>. שנו מה שרוצים. מטא שומרת עריכה כטופס חדש, והטופס של היום לא משתנה.</p>
          <p className="text-xs text-gray-700">{ads.some(a => uses(a, form.id)) ? <>✓ מחובר היום ל: <b>{ads.filter(a => uses(a, form.id)).map(a => `"${a.name}" (קמפיין ${a.campaign})`).join(', ')}</b></> : 'לא מחובר היום לאף מודעה.'}</p>
          <div className="bg-white border border-gray-200 rounded-lg p-2 space-y-1.5 text-xs">
            <b className="text-gray-800">מה הלקוח צריך לעבור כדי לשלוח</b>
            <div>אימות טלפון בקוד SMS: <b>{sms?.level === 'ok' ? 'כבוי היום, ויישאר כבוי' : sms?.level === 'unknown' || !sms ? 'מטא לא אמרה מה המצב היום. בטופס החדש: כבוי' : `היום ${sms.level === 'bad' ? 'דולק (חובה)' : 'דולק (רשות)'} ← בחדש: כבוי`}</b></div>
            <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={f.higherIntent} disabled={busy} onChange={e => set('higherIntent', e.target.checked)} /><span>מסך אישור נוסף לפני השליחה ("כוונה גבוהה") · <b>היום: {orig.higherIntent ? 'דולק' : 'כבוי'}</b>{f.higherIntent !== orig.higherIntent ? <b className="text-purple-800"> ← בחדש: {f.higherIntent ? 'דולק' : 'כבוי'}</b> : ''}{f.higherIntent && <span className="block text-gray-500">💡 הורדת הסימון = בדרך כלל יותר לידים, חלקם פחות רציניים</span>}</span></label>
            {f.risks?.some((r: Risk) => r.id === 'disclaimer') && <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={!f.dropDisclaimer} disabled={busy} onChange={e => set('dropDisclaimer', !e.target.checked)} /><span>תיבות הסכמה שחובה לסמן · <b>היום: יש</b>{f.dropDisclaimer && <b className="text-purple-800"> ← בחדש: בלי</b>}<span className="block text-gray-500">אם הן שם מסיבה משפטית (למשל אישור דיוור) - השאירו.</span></span></label>}
            <div className="text-gray-600 pt-1">השאלות שיש היום (הורידו סימון ממה שמיותר):</div>
            {f.questions.map((q: any) => <label key={q.i} className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={!f.drop.includes(q.i)} disabled={busy || q.phone} onChange={e => set('drop', e.target.checked ? f.drop.filter((x: number) => x !== q.i) : [...f.drop, q.i])} /><span className={f.drop.includes(q.i) ? 'line-through text-gray-400' : ''}>{he(q.label)}{q.phone ? ' (חובה)' : ''}{q.options?.length > 0 && <span className="text-gray-500"> · תשובות: {q.options.join(' / ')}</span>}</span></label>)}
            {f.privacyUrl && <div className="text-gray-600 pt-1 break-all">מדיניות פרטיות (לא משתנה): <a href={f.privacyUrl} target="_blank" rel="noreferrer" className="underline text-sky-700" dir="ltr">{f.privacyUrl}</a></div>}
          </div>
          {field('שם הטופס (רק אתם רואים)', 'name')}
          {field('כותרת הפתיחה', 'introTitle')}
          {field('טקסט הפתיחה', 'intro', true)}
          {field('כותרת מעל השאלות', 'headline')}
          {f.questions.map((q: any, i: number) => q.custom && !f.drop.includes(q.i) ? (
            <label key={i} className="block text-xs text-gray-600">שאלה
              <input value={q.label} disabled={busy} onChange={e => set('questions', f.questions.map((x: any, j: number) => (j === i ? { ...x, label: e.target.value } : x)))} className="mt-0.5 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white" />
              {q.label !== orig.questions[i].label && was(orig.questions[i].label)}
            </label>
          ) : null)}
          {f.hasThanks && <>{field('כותרת עמוד התודה', 'thanksTitle')}{field('טקסט עמוד התודה', 'thanksBody', true)}</>}
          <div className="text-xs bg-white border border-purple-200 rounded-lg p-2"><b>מה ישתנה לעומת היום:</b>{changes.length ? changes.map((c, i) => <div key={i}>• {c}</div>) : ' עוד לא שיניתם כלום.'}</div>
          <button onClick={create} disabled={busy || !f.name.trim()} className="text-sm font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-lg px-4 py-2 disabled:opacity-50">{busy ? 'שומר…' : '💾 שמור כטופס חדש'}</button>
        </>
      )}
      {error && <p className="text-xs text-red-700 bg-red-50 rounded p-1.5 whitespace-pre-wrap">{error}</p>}
    </div>
  );
}
