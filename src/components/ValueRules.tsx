// 📊 Percent per placement (Haim, 2026-12-25 — instead of Meta's JSON). Server: server/valueRules.ts.
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const HE: Record<string, string> = {
  facebook_feed: 'פיד', facebook_stories: 'סטוריז', facebook_reels: 'רילס', facebook_marketplace: 'מרקטפלייס', facebook_search: 'חיפוש', facebook_video: 'סרטונים',
  instagram_feed: 'פיד', instagram_stories: 'סטוריז', instagram_reels: 'רילס', instagram_explore: 'אקספלור', audience_network: 'אפליקציות ואתרים אחרים',
};
// the ad set's own name for the same position - a percent on a placement the set doesn't use does nothing
const POS: Record<string, string[]> = { facebook_feed: ['feed'], facebook_stories: ['story'], facebook_reels: ['facebook_reels'], facebook_marketplace: ['marketplace'], facebook_search: ['search'], facebook_video: ['instream_video', 'video_feeds'], instagram_feed: ['stream'], instagram_stories: ['story'], instagram_reels: ['reels'], instagram_explore: ['explore', 'explore_home'] };
type Adset = { id: string; name: string; status: string; campaign: string; setId: string | null; multipliers: boolean; platforms: string[] | null; facebook: string[] | null; instagram: string[] | null };
type RuleSet = { id: string; name: string; status: string; readable: boolean; percents: Record<string, number>; other: string[] };
const platOf = (k: string) => (k.startsWith('facebook') ? 'facebook' : k.startsWith('instagram') ? 'instagram' : k);
const shows = (s: Adset, k: string) => {
  const p = platOf(k);
  if (s.platforms && !s.platforms.includes(p)) return false;
  const list = p === 'facebook' ? s.facebook : p === 'instagram' ? s.instagram : null;
  return !list?.length || !POS[k] || POS[k].some(x => list.includes(x));
};
const fullName = (k: string) => (k === 'audience_network' ? HE[k] : HE[k] ? `${platOf(k) === 'facebook' ? 'פייסבוק' : 'אינסטגרם'} ${HE[k]}` : k);
const inWords = (p: Record<string, number>) => Object.entries(p).filter(([, v]) => v).map(([k, v]) => `${fullName(k)}: ${Math.abs(v)}% ${v > 0 ? 'יותר' : 'פחות'}`).join('\n');
const post = (url: string, body: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));

function Percents({ placements, value, onChange, used, disabled }: { placements: string[]; value: Record<string, number>; onChange: (v: Record<string, number>) => void; used: Adset[]; disabled: boolean }) {
  const keys = [...placements, ...Object.keys(value).filter(k => !placements.includes(k))];
  const groups: [string, string[]][] = [['פייסבוק', keys.filter(k => k.startsWith('facebook'))], ['אינסטגרם', keys.filter(k => k.startsWith('instagram'))], ['אחר', keys.filter(k => !/^(facebook|instagram)/.test(k))]];
  const set = (k: string, v: number) => onChange({ ...value, [k]: Math.max(-90, Math.min(1000, Math.round(v) || 0)) });
  return (
    <div className="space-y-2">
      {groups.filter(g => g[1].length).map(([title, list]) => (
        <div key={title}>
          <div className="text-xs font-bold text-gray-600 mb-1">{title}</div>
          <div className="space-y-1">
            {list.map(k => {
              const v = value[k] || 0, off = used.length > 0 && !used.some(s => shows(s, k));
              return (
                <div key={k} className={`flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 ${v > 0 ? 'bg-green-50 border-green-300' : v < 0 ? 'bg-red-50 border-red-300' : 'bg-white border-gray-200'}`}>
                  <span className="w-28 text-sm text-gray-800">{HE[k] || k}</span>
                  <button disabled={disabled || v <= -90} aria-label="פחות" onClick={() => set(k, v - 10)} className="w-7 h-7 rounded border border-gray-300 bg-white font-bold disabled:opacity-40">−</button>
                  <input type="number" step={5} min={-90} max={1000} disabled={disabled} value={v} onChange={e => set(k, Number(e.target.value))} dir="ltr" className="w-16 text-center border border-gray-300 rounded px-1 py-1 text-sm bg-white" />
                  <button disabled={disabled} aria-label="יותר" onClick={() => set(k, v + 10)} className="w-7 h-7 rounded border border-gray-300 bg-white font-bold disabled:opacity-40">+</button>
                  <span className={`text-xs font-bold ${v > 0 ? 'text-green-800' : v < 0 ? 'text-red-800' : 'text-gray-400'}`}>{v > 0 ? `מטא תציע ${v}% יותר` : v < 0 ? `מטא תציע ${-v}% פחות` : 'רגיל'}</span>
                  {v !== 0 && off && <span className="text-[11px] text-amber-800">⚠️ לא משפיע - המיקום הזה לא מסומן בסט</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function SetCard({ s, placements, adsets, reload }: { s: RuleSet; placements: string[]; adsets: Adset[]; reload: (note: string) => void }) {
  const [v, setV] = useState(s.percents);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const used = adsets.filter(a => a.setId === s.id);
  const clean = (p: Record<string, number>) => JSON.stringify(Object.entries(p).filter(([, x]) => x).sort());
  const changed = clean(v) !== clean(s.percents);
  const save = async () => {
    if (!window.confirm(`לשנות את האחוזים בכלל "${s.name}"?\n\n${inWords(v) || 'בלי אחוזים'}\n\n${used.length ? `חל על: ${used.map(a => `"${a.name}" (קמפיין ${a.campaign})`).join(', ')}.` : 'הכלל לא מחובר עכשיו לאף סט.'} אפשר לבטל ב"שינויים".`)) return;
    setBusy('save'); setError('');
    const d = await post(`/api/value-rules/${s.id}`, { percents: v });
    setBusy('');
    if (d?.success) reload('✓ האחוזים עודכנו במטא'); else setError(d?.error || 'נכשל');
  };
  const connect = async (a: Adset, on: boolean) => {
    if (!window.confirm(`${on ? 'לחבר' : 'לנתק'} את הכלל "${s.name}" ${on ? 'לסט' : 'מהסט'} "${a.name}" בקמפיין "${a.campaign}"?${on && a.setId ? '\n\nהוא יחליף את הכלל שמחובר לסט היום.' : ''}\n\nהסט עשוי לחזור לתקופת למידה. אפשר לבטל ב"שינויים".`)) return;
    setBusy(a.id); setError('');
    const d = await post(`/api/value-rules/${s.id}/adset`, { adsetId: a.id, on });
    setBusy('');
    if (d?.success) reload(on ? `✓ הכלל חובר לסט "${a.name}"` : `✓ הכלל נותק מהסט "${a.name}"`); else setError(d?.error || 'נכשל');
  };
  const list = adsets.filter(a => a.setId === s.id || ['ACTIVE', 'CAMPAIGN_PAUSED', 'PAUSED', 'WITH_ISSUES', 'IN_PROCESS'].includes(a.status));
  return (
    <div className="border-2 border-gray-200 rounded-xl p-3 space-y-3">
      <div className="font-bold text-gray-900">{s.name}</div>
      <div className="space-y-1">
        <div className="text-sm font-bold text-gray-800">על אילו סטים הכלל חל?</div>
        {!used.length && <p className="text-xs text-amber-800">על אף סט. הוא לא משפיע עד שמחברים אותו.</p>}
        {list.map(a => (
          <label key={a.id} className={`flex items-start gap-2 text-xs rounded-lg border p-2 cursor-pointer ${a.setId === s.id ? 'bg-green-50 border-green-300' : 'bg-white border-gray-200'}`}>
            <input type="checkbox" className="mt-0.5" checked={a.setId === s.id} disabled={!!busy || (a.multipliers && a.setId !== s.id)} onChange={e => connect(a, e.target.checked)} />
            <span><b>{a.name}</b><span className="text-gray-500"> · קמפיין: {a.campaign}{a.status !== 'ACTIVE' ? ' · לא פעיל' : ''}{a.setId && a.setId !== s.id ? ' · מחובר לכלל אחר' : ''}</span>{busy === a.id ? ' …' : ''}</span>
          </label>
        ))}
      </div>
      {s.readable ? (
        <>
          <div className="text-sm font-bold text-gray-800">כמה אחוזים לכל מיקום?</div>
          <Percents placements={placements} value={v} onChange={setV} used={used} disabled={!!busy} />
          {s.other.length > 0 && <p className="text-xs text-gray-600">כללים נוספים שנשארים כמו שהם: {s.other.join(' | ')}</p>}
          <div className="flex gap-2">
            <button onClick={save} disabled={!changed || !!busy} className="bg-green-600 hover:bg-green-700 text-white text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-40">{busy === 'save' ? 'שומר…' : '💾 שמור אחוזים'}</button>
            {changed && !busy && <button onClick={() => setV(s.percents)} className="text-xs text-gray-600 underline">בטל את מה ששיניתי</button>}
          </div>
        </>
      ) : <p className="text-xs text-amber-900 bg-amber-50 rounded p-2">מטא לא החזירה לאילו מיקומים האחוזים שייכים, לכן אי אפשר לשנות אותם מכאן.</p>}
      {error && <p className="text-xs text-red-700 bg-red-50 rounded p-2">לא בוצע: {error}</p>}
    </div>
  );
}

export default function ValueRules() {
  const [d, setD] = useState<{ placements: string[]; sets: RuleSet[]; adsets: Adset[]; adsetsError?: string } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [rev, setRev] = useState(0);
  const [nw, setNw] = useState<{ name: string; p: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (n = '') => {
    setNote(n); setError('');
    fetch('/api/value-rules').then(r => r.json()).then(x => { if (x?.success) { setD(x); setRev(v => v + 1); } else setError(x?.error || 'לא הצלחנו לקרוא'); }).catch(() => setError('שגיאת רשת'));
  };
  useEffect(() => { load(); }, []);
  const create = async () => {
    if (!nw || !window.confirm(`ליצור כלל חדש "${nw.name}"?\n\n${inWords(nw.p)}\n\nהוא לא ישפיע על כלום עד שתחברו אותו לסט.`)) return;
    setBusy(true);
    const x = await post('/api/value-rules', { name: nw.name, percents: nw.p });
    setBusy(false);
    if (x?.success) { setNw(null); load('✓ הכלל נוצר. עכשיו סמנו על אילו סטים הוא חל.'); } else setError(x?.error || 'נכשל');
  };
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-xs text-gray-700 bg-sky-50 rounded-lg p-2">האחוזים אומרים למטא כמה יותר או פחות להציע על כל מיקום. <b>כלל חל רק על הסטים שמסומנים בו</b>, לא על כל הקמפיינים. התקציב היומי לא משתנה, רק החלוקה שלו.</p>
      {note && <p className="text-xs font-bold text-green-800 bg-green-50 rounded-lg p-2">{note}</p>}
      {error && <p className="text-xs text-red-700 bg-red-50 rounded-lg p-2">{error}</p>}
      {!d ? (!error && <Loader2 className="w-4 h-4 animate-spin" />) : (
        <>
          {d.adsetsError && <p className="text-xs text-red-700">לא הצלחנו לקרוא את הסטים: {d.adsetsError}</p>}
          {!d.sets.length && <p className="text-sm text-gray-500">עדיין אין כללים בחשבון.</p>}
          {d.sets.map(s => <SetCard key={`${s.id}:${rev}`} s={s} placements={d.placements} adsets={d.adsets} reload={load} />)}
          {!nw ? <button onClick={() => setNw({ name: '', p: {} })} className="text-xs font-bold border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-50">➕ כלל חדש (אחוזים אחרים לסט אחר)</button> : (
            <div className="border-2 border-dashed border-gray-300 rounded-xl p-3 space-y-2">
              <input value={nw.name} onChange={e => setNw({ ...nw, name: e.target.value })} placeholder="שם הכלל, למשל: רילס +30% למולטיפוקל" className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
              <Percents placements={d.placements} value={nw.p} onChange={p => setNw({ ...nw, p })} used={[]} disabled={busy} />
              <div className="flex gap-2">
                <button onClick={create} disabled={busy || !nw.name.trim() || !Object.values(nw.p).some(Boolean)} className="bg-green-600 text-white text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-40">{busy ? 'יוצר…' : 'צור כלל'}</button>
                <button onClick={() => setNw(null)} className="text-xs underline text-gray-600">ביטול</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
