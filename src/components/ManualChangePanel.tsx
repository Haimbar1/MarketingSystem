// 🛠️ שינוי ידני עם חוות דעת (Haim, 2026-12-12 — "give me a way to change many parameters by hand, and
// before a manual change I start, give your opinion"). The person picks a campaign, what to change and
// the new value; "🤔 מה דעתך?" asks the analyst (POST /api/analyst/reports/:id/opinion — the morning's
// numbers for that campaign) and shows agree / caution / don't, the risk and why; only then "✅ בצע"
// (POST /api/analyst/reports/:id/manual) carries it out through the optimizer's checks (re-read, ±50%
// budget, never the last active ad / ad set), logged and undoable from the campaign screen.
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Opt = { id: string; label: string; level: 'campaign' | 'adset' | 'ad'; agent?: string };
const OPTIONS: Opt[] = [
  { id: 'set_campaign_daily_budget', label: '💰 תקציב יומי לקמפיין', level: 'campaign' },
  { id: 'pause_campaign', label: '⏸️ לעצור את הקמפיין', level: 'campaign' },
  { id: 'activate_campaign', label: '▶️ להפעיל את הקמפיין', level: 'campaign' },
  { id: 'set_adset_daily_budget', label: '💰 תקציב יומי לסט', level: 'adset' },
  { id: 'set_adset_age', label: '🎂 טווח גיל', level: 'adset' },
  { id: 'set_adset_genders', label: '🚻 מגדר', level: 'adset' },
  { id: 'set_adset_places', label: '📍 מיקומים ורדיוס', level: 'adset' },
  { id: 'set_adset_advantage_audience', label: '🎯 לבטל / להפעיל הרחבת קהל Advantage+', level: 'adset' },
  { id: 'remove_audience_network', label: '🚫 להוריד את Audience Network', level: 'adset' },
  { id: 'apply_value_rule_set', label: '⚖️ כללי ערך למיקומי מודעה', level: 'adset' },
  { id: 'pause_adset', label: '⏸️ לעצור סט', level: 'adset' },
  { id: 'activate_adset', label: '▶️ להפעיל סט', level: 'adset' },
  { id: 'pause_ad', label: '⏸️ לעצור מודעה', level: 'ad' },
  { id: 'activate_ad', label: '▶️ להפעיל מודעה', level: 'ad' },
  { id: 'ad_texts', label: '✍️ טקסטים חדשים למודעה (קופירייטר)', level: 'ad', agent: 'copywriter' },
  { id: 'ad_media', label: '🎨 תמונה / מידה חדשה למודעה (קריאייטיב)', level: 'ad', agent: 'creative' },
];
const LEVEL_HE = { campaign: 'קמפיין', adset: 'סט מודעות', ad: 'מודעה' };
const VERDICT: Record<string, [string, string]> = {
  agree: ['👍 מסכים', 'bg-green-50 border-green-300 text-green-900'],
  caution: ['🤔 אפשר, בזהירות', 'bg-amber-50 border-amber-300 text-amber-900'],
  disagree: ['✋ לא ממליץ', 'bg-red-50 border-red-300 text-red-900'],
  unknown: ['❔ אין חוות דעת', 'bg-gray-50 border-gray-300 text-gray-800'],
};
export const RISK_HE: Record<string, [string, string]> = {
  low: ['סיכון נמוך', 'bg-green-100 text-green-800'], medium: ['סיכון בינוני', 'bg-amber-100 text-amber-800'], high: ['סיכון גבוה', 'bg-red-100 text-red-700'],
};
const statusHe = (s?: string) => (s === 'ACTIVE' ? 'פעיל' : s === 'PAUSED' || s === 'CAMPAIGN_PAUSED' || s === 'ADSET_PAUSED' ? 'מושהה' : s || '—');
const ACTION_HE: Record<string, string> = Object.fromEntries(OPTIONS.map(o => [o.id, o.label]));

export default function ManualChangePanel({ rep, onChanged, onAgent }: {
  rep: any; onChanged: (manualChanges: any[]) => void; onAgent: (agent: string, start: any) => void;
}) {
  const camps: any[] = rep.campaigns || [];
  const [campId, setCampId] = useState(camps[0]?.id || '');
  const [action, setAction] = useState('set_adset_daily_budget');
  const [targetId, setTargetId] = useState('');
  const [budget, setBudget] = useState('');
  const [ageMin, setAgeMin] = useState('');
  const [ageMax, setAgeMax] = useState('');
  const [genders, setGenders] = useState('all');
  const [advOn, setAdvOn] = useState(false);
  const [places, setPlaces] = useState('');
  const [rule, setRule] = useState('');
  const [instruction, setInstruction] = useState('');
  const [note, setNote] = useState('');
  const [opinion, setOpinion] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const camp = camps.find(c => c.id === campId);
  const opt = OPTIONS.find(o => o.id === action)!;
  const rate = Number(rep.ilsRate) || null;
  const cur = rep.currency || '';
  const targets: any[] = opt.level === 'adset' ? camp?.adsets || [] : opt.level === 'ad' ? camp?.ads || [] : camp ? [camp] : [];
  const target = targets.find(t => t.id === targetId);
  const tg = camp?.setup?.adsets?.find((s: any) => s.id === targetId)?.targeting || null;
  const options = OPTIONS.filter(o => o.id !== 'set_campaign_daily_budget' || camp?.dailyBudget != null);

  // a new target / action starts from the current value
  useEffect(() => { setTargetId(opt.level === 'campaign' ? campId : targets[0]?.id || ''); }, [campId, action]);
  useEffect(() => {
    setOpinion(null); setMsg(null);
    const b = action === 'set_campaign_daily_budget' ? camp?.dailyBudget : target?.dailyBudget;
    setBudget(b != null ? String(b) : '');
    const [mn, mx] = String(tg?.age || '18-65').split('-');
    setAgeMin(mn || '18'); setAgeMax(mx || '65');
    setGenders(Array.isArray(tg?.genders) ? (tg.genders.length === 1 ? (tg.genders[0] === 1 ? 'male' : 'female') : 'all') : 'all');
    setPlaces((tg?.places || []).filter((p: string) => !/^[A-Z]{2}$/.test(p)).map((p: string) => p.replace(/ \+(\d+)km$/, ', $1')).join('\n'));
    setRule('');
  }, [targetId, action]);

  const change = useMemo(() => {
    const params: any = {};
    if (/daily_budget/.test(action)) params.dailyBudget = Number(budget);
    if (action === 'set_adset_age') { params.ageMin = Number(ageMin); params.ageMax = Number(ageMax); }
    if (action === 'set_adset_genders') params.genders = genders;
    if (action === 'set_adset_places') params.places = places.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [name, r] = l.split(/[,،]/); return { name: name.trim(), radiusKm: r && Number(r.trim()) ? Number(r.trim()) : null }; });
    if (action === 'apply_value_rule_set') params.valueRuleSetId = rule;
    if (action === 'set_adset_advantage_audience') params.enabled = advOn;
    return { action, campaignId: campId, targetId, targetIds: [targetId], targetName: target?.name || '', params, what: ACTION_HE[action] };
  }, [action, campId, targetId, budget, ageMin, ageMax, genders, places, rule, target, advOn]);
  // any edit means the opinion was about something else
  useEffect(() => { setOpinion(null); }, [budget, ageMin, ageMax, genders, places, rule, note, advOn]);

  const incomplete = !targetId
    || (/daily_budget/.test(action) && !(Number(budget) > 0))
    || (action === 'set_adset_places' && !change.params.places?.length)
    || (action === 'apply_value_rule_set' && !rule)
    || (action === 'set_adset_age' && !(Number(ageMin) >= 18 && Number(ageMax) <= 65 && Number(ageMin) < Number(ageMax)));

  const ask = async () => {
    setBusy('האנליסט בודק את השינוי מול המספרים…'); setMsg(null);
    const d = await fetch(`/api/analyst/reports/${rep.id}/opinion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ change, note }) }).then(r => r.json()).catch(() => null);
    setBusy('');
    if (d?.success) setOpinion(d.opinion); else setMsg({ ok: false, text: d?.error || 'שגיאה' });
  };
  const exec = async () => {
    const warn = opinion?.verdict === 'disagree' ? '\n\nהאנליסט לא ממליץ על השינוי הזה.' : '';
    if (!window.confirm(`לבצע עכשיו במטא?\n${ACTION_HE[action]} — ${target?.name || ''}${warn}\n\nאפשר לבטל אחר כך ממסך הקמפיין.`)) return;
    setBusy('מבצע במטא…'); setMsg(null);
    const d = await fetch(`/api/analyst/reports/${rep.id}/manual`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ change, opinion }) }).then(r => r.json()).catch(() => null);
    setBusy('');
    if (d?.manualChanges) onChanged(d.manualChanges);
    setMsg(d?.success ? { ok: true, text: `✅ בוצע${d.note ? ` — ${d.note}` : ''}` } : { ok: false, text: d?.error || 'השינוי נכשל' });
    if (d?.success) setOpinion(null);
  };
  const useSuggested = () => {
    const s = opinion?.suggestedParams || {};
    if (s.dailyBudget != null) setBudget(String(s.dailyBudget));
    if (s.ageMin != null) setAgeMin(String(s.ageMin));
    if (s.ageMax != null) setAgeMax(String(s.ageMax));
    if (s.genders) setGenders(s.genders);
    if (Array.isArray(s.places)) setPlaces(s.places.map((p: any) => `${p.name}${p.radiusKm ? `, ${p.radiusKm}` : ''}`).join('\n'));
    if (s.valueRuleSetId) setRule(String(s.valueRuleSetId));
  };

  const input = 'border border-gray-300 rounded-lg px-2 py-1.5 text-sm w-full';
  const curBudget = action === 'set_campaign_daily_budget' ? camp?.dailyBudget : target?.dailyBudget;
  const ilsOf = (v: any) => (rate && Number(v) ? ` ≈ ₪${Math.round(Number(v) * rate)}` : '');

  if (!camps.length) return <p className="text-sm text-gray-600">אין קמפיינים בניתוח.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-600">בוחרים מה לשנות ואת הערך החדש. לפני הביצוע האנליסט אומר מה דעתו לפי המספרים — ואתם מחליטים. כל שינוי נשמר ואפשר לבטל אותו ממסך הקמפיין.</p>
      <div className="rounded-xl border border-gray-200 p-3 space-y-3">
        <label className="block text-xs text-gray-600">קמפיין
          <select value={campId} onChange={e => setCampId(e.target.value)} className={input}>{camps.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="block text-xs text-gray-600">מה לשנות
          <select value={action} onChange={e => setAction(e.target.value)} className={input}>
            {(['campaign', 'adset', 'ad'] as const).map(l => (
              <optgroup key={l} label={LEVEL_HE[l]}>{options.filter(o => o.level === l).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</optgroup>
            ))}
          </select>
        </label>
        {opt.level !== 'campaign' && (
          <label className="block text-xs text-gray-600">{LEVEL_HE[opt.level]}
            <select value={targetId} onChange={e => setTargetId(e.target.value)} className={input}>
              {targets.map(t => <option key={t.id} value={t.id}>{t.name} · {statusHe(t.status)}{t.m30 ? ` · ${t.m30.leads ?? 0} לידים ב-30 יום` : ''}</option>)}
            </select>
          </label>
        )}

        {/* the value */}
        {/daily_budget/.test(action) && (
          <label className="block text-xs text-gray-600">תקציב יומי חדש ({cur}) — היום: {curBudget ?? '—'}{ilsOf(curBudget)}
            <input type="number" value={budget} onChange={e => setBudget(e.target.value)} className={input} />
            <span className="text-gray-500">{ilsOf(budget)} · עד ±50% מהקיים בבת אחת</span>
          </label>
        )}
        {action === 'set_adset_age' && (
          <div className="text-xs text-gray-600">טווח גיל — היום: {tg?.age || '—'}{tg?.advantageAudience ? ' (Advantage+: מינימום עד 25)' : ''}
            <div className="flex gap-2 mt-1"><input type="number" value={ageMin} onChange={e => setAgeMin(e.target.value)} className={input} placeholder="מגיל" /><input type="number" value={ageMax} onChange={e => setAgeMax(e.target.value)} className={input} placeholder="עד גיל" /></div>
          </div>
        )}
        {action === 'set_adset_genders' && (
          <div className="text-xs text-gray-600">מגדר
            <div className="flex gap-3 mt-1 text-sm">{[['all', 'כולם'], ['female', 'נשים'], ['male', 'גברים']].map(([v, l]) => <label key={v} className="flex items-center gap-1"><input type="radio" checked={genders === v} onChange={() => setGenders(v)} /> {l}</label>)}</div>
          </div>
        )}
        {action === 'set_adset_advantage_audience' && (
          <div className="text-xs text-gray-600">הרחבת קהל Advantage+ (מטא מראה את המודעה גם מחוץ לגיל / לקהל שהגדרתם)
            <div className="flex gap-3 mt-1 text-sm">
              <label className="flex items-center gap-1"><input type="radio" checked={!advOn} onChange={() => setAdvOn(false)} /> לבטל - רק הקהל שהוגדר</label>
              <label className="flex items-center gap-1"><input type="radio" checked={advOn} onChange={() => setAdvOn(true)} /> להפעיל</label>
            </div>
            {tg ? <span className="text-gray-500">היום: {tg.advantageAudience === 1 ? 'מופעלת' : tg.advantageAudience === 0 ? 'כבויה' : 'לא ידוע'}</span> : null}
          </div>
        )}
        {action === 'remove_audience_network' && (
          <div className="text-xs text-gray-600">המודעות לא יוצגו יותר באפליקציות ובאתרים של Audience Network (פייסבוק, אינסטגרם ומסנג'ר נשארים).
            {tg?.placements ? <div className="text-gray-500">היום: {tg.placements === 'advantage+' ? 'מיקומים אוטומטיים (כולל Audience Network)' : (tg.placements.platforms || []).join(', ')}</div> : null}
          </div>
        )}
        {action === 'set_adset_places' && (
          <label className="block text-xs text-gray-600">מיקומים — שורה לכל יישוב: "שם, רדיוס בק״מ" (מחליף את המקומות של הסט)
            <textarea rows={4} value={places} onChange={e => setPlaces(e.target.value)} className={input} placeholder={'כרמיאל, 15\nעכו, 10'} />
            {tg?.places?.length ? <span className="text-gray-500">היום: {tg.places.join(' · ')}</span> : null}
          </label>
        )}
        {action === 'apply_value_rule_set' && (
          <label className="block text-xs text-gray-600">כללי ערך
            <select value={rule} onChange={e => setRule(e.target.value)} className={input}>
              <option value="">— לבחור —</option>
              {(camp?.setup?.valueRuleSets || []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        )}
        {/^(pause|activate)_/.test(action) && <p className="text-xs text-gray-600">מצב היום: {statusHe(target?.status)}</p>}

        {opt.agent ? (
          <>
            <label className="block text-xs text-gray-600">מה לבקש
              <textarea rows={2} value={instruction} onChange={e => setInstruction(e.target.value)} className={input} placeholder={opt.agent === 'copywriter' ? 'למשל: להדגיש בדיקת ראייה חינם ואת המחיר' : 'למשל: גרסת 9:16 לסטורי ולריל'} />
            </label>
            <button disabled={!targetId} onClick={() => onAgent(opt.agent!, { reportId: rep.id, campaignId: campId, adIds: [targetId], instruction: instruction.trim() || undefined })}
              className={`w-full text-white font-bold rounded-lg py-2 text-sm disabled:opacity-50 ${opt.agent === 'copywriter' ? 'bg-purple-600 hover:bg-purple-700' : 'bg-pink-600 hover:bg-pink-700'}`}>
              {opt.agent === 'copywriter' ? '✍️ לקופירייטר' : '🎨 לסוכן הקריאייטיב'} — יכין הצעה לאישור
            </button>
          </>
        ) : (
          <>
            <label className="block text-xs text-gray-600">למה? (לא חובה — עוזר לאנליסט לחוות דעה)
              <input value={note} onChange={e => setNote(e.target.value)} className={input} placeholder="למשל: רוב התורים מגיעים מנשים מעל 40" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button onClick={ask} disabled={!!busy || incomplete} className="flex-1 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-lg py-2 text-sm disabled:opacity-50">🤔 מה דעתך?</button>
              {opinion && (
                <button onClick={exec} disabled={!!busy || incomplete} className={`flex-1 text-white font-bold rounded-lg py-2 text-sm disabled:opacity-50 ${opinion.verdict === 'disagree' ? 'bg-red-600 hover:bg-red-700' : 'bg-[#075E54] hover:bg-[#064d45]'}`}>
                  {opinion.verdict === 'disagree' ? '⚠️ בצע בכל זאת' : '✅ בצע'}
                </button>
              )}
            </div>
            {!opinion && !incomplete && <button onClick={exec} disabled={!!busy} className="text-xs text-gray-500 hover:underline">לבצע בלי חוות דעת</button>}
          </>
        )}
        {busy && <p className="text-sm text-gray-600 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</p>}
        {opinion && (
          <div className={`rounded-lg border p-3 space-y-1 text-sm ${(VERDICT[opinion.verdict] || VERDICT.unknown)[1]}`}>
            <div className="flex items-center gap-2 font-bold">{(VERDICT[opinion.verdict] || VERDICT.unknown)[0]}<span className={`text-[11px] rounded px-1.5 ${(RISK_HE[opinion.risk] || RISK_HE.medium)[1]}`}>{(RISK_HE[opinion.risk] || RISK_HE.medium)[0]}</span></div>
            <p>{opinion.why}</p>
            {opinion.expected && <p className="text-xs">📈 {opinion.expected}</p>}
            {opinion.alternative && <p className="text-xs">💡 {opinion.alternative}</p>}
            {opinion.suggestedParams && <button onClick={useSuggested} className="text-xs font-bold underline">להשתמש בערך שהאנליסט מציע</button>}
          </div>
        )}
        {msg && <p className={`text-sm rounded-lg p-2 ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
      </div>

      {(rep.manualChanges || []).length > 0 && (
        <div className="space-y-1">
          <b className="text-xs">שינויים ידניים מהניתוח הזה</b>
          {[...rep.manualChanges].reverse().map((m: any, i: number) => (
            <div key={i} className={`text-xs rounded-lg border px-2 py-1 ${m.ok ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
              {m.ok ? '✅' : '❌'} {ACTION_HE[m.action] || m.action} — {m.targetName}
              {m.params?.dailyBudget ? ` → ${m.params.dailyBudget} ${cur}` : ''}{m.params?.ageMin ? ` → ${m.params.ageMin}-${m.params.ageMax}` : ''}{m.params?.genders ? ` → ${m.params.genders === 'all' ? 'כולם' : m.params.genders === 'female' ? 'נשים' : 'גברים'}` : ''}
              {m.opinion?.verdict ? ` · האנליסט: ${(VERDICT[m.opinion.verdict] || VERDICT.unknown)[0]}` : ''}
              {m.error ? ` · ${m.error}` : ''}
              <span className="text-gray-500"> · {new Date(m.at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
