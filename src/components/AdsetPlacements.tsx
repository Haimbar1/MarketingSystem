// "📍 איפה המודעות מוצגות" - an ad set's placements by hand (Haim, 2026-12-25 — "it shows all the placements there,
// I want to take that off; how do I do it from here?"). Placements belong to the ad set, so a change holds for every
// ad in it. Ticks → POST …/edit-adsets { placements } (targeting only; logged in mk_changes, undoable).
import React, { useState } from 'react';

const FB: [string, string][] = [['feed', 'פיד'], ['story', 'סטוריז'], ['facebook_reels', 'רילס'], ['marketplace', 'מרקטפלייס'], ['instream_video', 'בתוך סרטונים'], ['search', 'חיפוש'], ['profile_feed', 'פיד בפרופילים'], ['right_hand_column', 'עמודה ימנית (מחשב)']];
const IG: [string, string][] = [['stream', 'פיד'], ['story', 'סטוריז'], ['reels', 'רילס'], ['explore', 'אקספלור'], ['explore_home', 'אקספלור (בית)'], ['profile_feed', 'פיד בפרופילים'], ['profile_reels', 'רילס בפרופילים'], ['ig_search', 'חיפוש']];
const OTHER_HE: Record<string, string> = { messenger: "מסנג'ר", audience_network: 'Audience Network (אפליקציות ואתרים אחרים)', threads: 'Threads', whatsapp: 'וואטסאפ' };

// what the set shows now; null = automatic (every placement)
function current(t: any) {
  const plats: string[] | null = Array.isArray(t?.publisher_platforms) && t.publisher_platforms.length ? t.publisher_platforms : null;
  const pos = (p: string, key: string, all: [string, string][]): string[] =>
    plats && !plats.includes(p) ? [] : Array.isArray(t?.[key]) && t[key].length ? t[key].map(String) : all.map(x => x[0]);
  return {
    auto: !plats,
    facebook: pos('facebook', 'facebook_positions', FB),
    instagram: pos('instagram', 'instagram_positions', IG),
    others: plats ? plats.filter(p => p !== 'facebook' && p !== 'instagram') : ['messenger', 'audience_network'],
  };
}
// a position we don't list but the set has stays visible, so it can be taken off too
const withExtra = (list: [string, string][], have: string[]): [string, string][] => [...list, ...have.filter(h => !list.some(l => l[0] === h)).map((h): [string, string] => [h, h])];

export default function AdsetPlacements({ set, adsCount, onClose, onDone }: { set: any; adsCount: number; onClose: () => void; onDone: () => void }) {
  const was = current(set.targeting);
  const [fb, setFb] = useState(was.facebook);
  const [ig, setIg] = useState(was.instagram);
  const [others, setOthers] = useState(was.others);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = (a: string[], b: string[], c: string[]) => JSON.stringify([a, b, c].map(x => [...x].sort()));
  const changed = key(fb, ig, others) !== key(was.facebook, was.instagram, was.others);
  const none = !fb.length && !ig.length && !others.length;

  const save = async () => {
    const he = (list: [string, string][], v: string[]) => v.map(x => list.find(l => l[0] === x)?.[1] || x).join(', ');
    const lines = [fb.length ? `פייסבוק: ${he(FB, fb)}` : '', ig.length ? `אינסטגרם: ${he(IG, ig)}` : '', ...others.map(o => OTHER_HE[o] || o)].filter(Boolean).join('\n');
    if (!window.confirm(`המודעות בסט "${set.name}" יוצגו רק ב:\n\n${lines}\n\nהשינוי חל על ${adsCount === 1 ? 'המודעה' : `כל ${adsCount} המודעות`} בסט, והסט עשוי לחזור לתקופת למידה. לשמור?`)) return;
    setBusy(true); setMsg(null);
    const d = await fetch(`/api/meta-ads/campaigns/${set.campaign_id}/edit-adsets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adsetIds: [String(set.id)], placements: { facebook: fb, instagram: ig, others } }),
    }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy(false);
    if (d?.success) { setMsg({ ok: true, text: '✓ המיקומים עודכנו במטא. אפשר לבטל ב"🧠 האנליסט" ← "שינויים".' }); onDone(); }
    else setMsg({ ok: false, text: `לא בוצע: ${d?.results?.[0]?.error || d?.error || 'שגיאה'}` });
  };

  const group = (title: string, list: [string, string][], v: string[], setV: (x: string[]) => void) => (
    <div className="space-y-1">
      <div className="font-bold text-gray-800">{title}{' '}
        <button type="button" disabled={busy} onClick={() => setV(v.length ? [] : list.map(x => x[0]))} className="font-normal text-sky-700 underline">{v.length ? 'נקה' : 'סמן הכל'}</button></div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {list.map(([k, he]) => (
          <label key={k} className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" disabled={busy} checked={v.includes(k)} onChange={e => setV(e.target.checked ? [...v, k] : v.filter(x => x !== k))} /> {he}
          </label>
        ))}
      </div>
    </div>
  );
  return (
    <div className="border border-sky-300 bg-white rounded-lg p-3 space-y-3 text-xs">
      <div className="flex items-start gap-2">
        <div className="flex-1"><b className="text-sm">📍 איפה המודעות מוצגות</b>
          <p className="text-gray-600">המיקומים נקבעים בסט, ולכן השינוי חל על {adsCount === 1 ? 'המודעה' : `כל ${adsCount} המודעות`} שבסט "{set.name}". מורידים סימון ממה שלא רוצים.</p>
          {was.auto && <p className="text-amber-700">כרגע: אוטומטי - מטא מציגה בכל המיקומים. אחרי שמירה יוצג רק מה שמסומן.</p>}</div>
        <button type="button" onClick={onClose} className="text-gray-500 underline">סגירה</button>
      </div>
      {group('פייסבוק', withExtra(FB, was.facebook), fb, setFb)}
      {group('אינסטגרם', withExtra(IG, was.instagram), ig, setIg)}
      {was.others.length > 0 && group('אחרים', was.others.map((o): [string, string] => [o, OTHER_HE[o] || o]), others, setOthers)}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !changed || none} onClick={save} className="bg-blue-600 text-white font-bold rounded px-3 py-1.5 disabled:opacity-50">{busy ? 'שומר…' : '💾 שמור מיקומים'}</button>
        {none && <span className="text-red-700">חייב להישאר לפחות מיקום אחד</span>}
        {msg && <span className={`font-bold ${msg.ok ? 'text-green-700' : 'text-red-700'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
