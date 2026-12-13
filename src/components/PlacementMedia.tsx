// 📍 Which video / picture runs in which placement group of a flexible ad, and changing it (Haim, 2026-12-13 —
// "two identical 9:16 videos make no sense; why can't the module delete or add a video — in Meta I do it with
// Claude"): Ads Manager's placement customisation = groups (feeds / stories, status, reels…), each showing ONE
// video / picture. Here: pick per group, add a new one into a group, take out one no group uses.
// Server: POST /api/meta-ads/ads/:adId/placement-media (server/adMedia.ts, reassignPlacementMedia in assetRules.ts).
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { uploadMedia, type UploadedMedia } from '../utils/mediaUpload';

export type PlacementGroup = { index: number; name: string; detail: string; videoId: string | null; imageHash: string | null; hasVideoLabel: boolean; hasImageLabel: boolean };
type Asset = { type: 'video' | 'image'; id: string; title: string | null; thumb: string | null; length?: number | null; size?: string | null; perf: { leads: number } | null };

const NEW = '__new__';

export default function PlacementMedia({ adId, adName, groups, assets, onDone }: {
  adId: string; adName: string; groups: PlacementGroup[]; assets: Asset[]; onDone: (text: string) => void;
}) {
  const kinds = (['video', 'image'] as const).filter(k => groups.some(g => (k === 'video' ? g.hasVideoLabel : g.hasImageLabel)));
  const [kind, setKind] = useState<'video' | 'image'>(kinds[0] || 'video');
  const current = (g: PlacementGroup) => (kind === 'video' ? g.videoId : g.imageHash) || '';
  const [pick, setPick] = useState<Record<number, string>>({});
  const [added, setAdded] = useState<UploadedMedia | null>(null);
  const [upl, setUpl] = useState<{ pct: number; stage: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const list = assets.filter(a => a.type === kind);
  const kindGroups = groups.filter(g => (kind === 'video' ? g.hasVideoLabel : g.hasImageLabel));
  const used = new Set(kindGroups.map(current).filter(Boolean));
  const noun = kind === 'video' ? 'סרטון' : 'תמונה';
  const label = (a: Asset, i: number) => `${noun} ${i + 1}${a.length ? ` · ${a.length} שנ׳` : ''}${a.size ? ` · ${a.size}` : ''}${a.perf ? ` · ${a.perf.leads} לידים` : ''}`;
  const chosen = (g: PlacementGroup) => pick[g.index] ?? current(g);
  const changes = kindGroups.filter(g => chosen(g) !== current(g));

  const send = async (body: any, confirmText: string, okText: string) => {
    if (!window.confirm(confirmText)) return;
    setBusy(true); setError('');
    const d = await fetch(`/api/meta-ads/ads/${adId}/placement-media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy(false);
    if (d?.success) onDone(okText); else setError(d?.error || 'נכשל');
  };

  const save = () => {
    const assign: Record<string, string> = {};
    for (const g of changes) assign[g.index] = chosen(g) === NEW && added ? (added.type === 'video' ? added.id : added.hash) : chosen(g);
    const addBody = changes.some(g => chosen(g) === NEW) && added ? (added.type === 'video' ? { id: added.id, thumb: added.thumb } : { hash: added.hash }) : null;
    const lines = changes.map(g => `• ${g.name}: ${chosen(g) === NEW ? `ה${noun} החדש` : label(list.find(a => a.id === chosen(g))!, list.findIndex(a => a.id === chosen(g)))}`).join('\n');
    send({ kind, assign, add: addBody },
      `לשנות את המודעה "${adName}"?\n${lines}\n\n${kind === 'video' ? 'סרטון' : 'תמונה'} שאף קבוצה לא מציגה יוצא מהמודעה. המודעה חוזרת לבדיקה של מטא (אפשר לבטל ב"שינויים").`,
      '✓ השיוך למיקומים עודכן - המודעה חוזרת לבדיקה של מטא');
  };
  const remove = (a: Asset, i: number) => send({ kind, assign: {}, remove: a.id },
    `להסיר את ${label(a, i)} מהמודעה "${adName}"? המודעה חוזרת לבדיקה של מטא (אפשר לבטל ב"שינויים").`, `✓ ה${noun} הוסר מהמודעה`);

  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (kind === 'video' ? !f.type.startsWith('video/') : !f.type.startsWith('image/')) { setError(`צריך קובץ של ${noun}`); return; }
    setError('');
    try {
      const m = await uploadMedia(f, (pct, stage) => setUpl({ pct, stage }));
      setAdded(m);
    } catch (e: any) { setError(e?.message || 'ההעלאה נכשלה'); }
    setUpl(null);
  };

  const thumbOf = (id: string) => (id === NEW ? added?.thumb : list.find(a => a.id === id)?.thumb) || '';

  return (
    <div className="space-y-2 bg-indigo-50 border border-indigo-200 rounded p-2">
      {groups.length > 0 ? (
        <>
          <div className="font-bold text-indigo-900">📍 מה רץ באיזה מיקום</div>
          <p className="text-gray-600">במודעה יש התאמה לפי מיקום: כל קבוצת מיקומים מציגה {kind === 'video' ? 'סרטון אחד' : 'תמונה אחת'}. לכן יכולים להופיע שני סרטונים דומים - אחד לפיד ואחד לסטוריז/רילס.</p>
          {kinds.length > 1 && (
            <div className="flex gap-1">{kinds.map(k => <button key={k} onClick={() => { setKind(k); setPick({}); setAdded(null); }} className={`px-2 py-0.5 rounded-full border ${kind === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white border-gray-300'}`}>{k === 'video' ? '🎬 סרטונים' : '🖼️ תמונות'}</button>)}</div>
          )}
          {kindGroups.map(g => (
            <div key={g.index} className="flex items-center gap-2 bg-white rounded border border-gray-200 p-1.5">
              <div className="w-12 h-12 rounded overflow-hidden bg-gray-100 shrink-0">{thumbOf(chosen(g)) ? <img src={thumbOf(chosen(g))} alt="" className="w-full h-full object-cover" /> : null}</div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-gray-800">{g.name}</div>
                {g.detail && <div className="text-[10px] text-gray-500 truncate" title={g.detail}>{g.detail}</div>}
                <select value={chosen(g)} disabled={busy} onChange={e => setPick(p => ({ ...p, [g.index]: e.target.value }))} className="mt-0.5 w-full border border-gray-300 rounded px-1 py-0.5">
                  {!current(g) && <option value="">— לא נמצא —</option>}
                  {list.map((a, i) => <option key={a.id} value={a.id}>{label(a, i)}{a.id === current(g) ? ' (עכשיו)' : ''}</option>)}
                  {added && <option value={NEW}>✨ ה{noun} החדש שהועלה</option>}
                </select>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2 flex-wrap">
            {!upl && (
              <label className="inline-flex items-center gap-1 bg-white border border-dashed border-indigo-400 text-indigo-800 rounded px-2 py-1 cursor-pointer">
                ➕ {added ? `${noun} חדש הועלה ✓ - בחרו אותו בקבוצה` : `להעלות ${noun} חדש לאחת הקבוצות`}
                <input type="file" accept={kind === 'video' ? 'video/*' : 'image/*'} className="hidden" disabled={busy} onChange={e => upload(e.target.files?.[0])} />
              </label>
            )}
            {upl && <span className="text-gray-600 flex items-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" />{upl.stage === 'processing' ? 'מטא מעבדת את הסרטון…' : `מעלה… ${upl.pct}%`}</span>}
            <button onClick={save} disabled={busy || !changes.length || !!upl} className="bg-indigo-600 text-white font-bold rounded px-3 py-1 disabled:opacity-40">
              {busy ? 'שומר…' : changes.length ? `💾 שמור שיוך (${changes.length})` : 'שמור שיוך'}
            </button>
          </div>
        </>
      ) : (
        <div className="font-bold text-indigo-900">🗑️ להסיר תמונה / סרטון מהמודעה</div>
      )}
      {/* taking one out: only what no group shows (in an ad without groups — anything, ≥1 stays) */}
      {(() => {
        const removable = (groups.length ? list : assets).filter(a => !(groups.length ? used.has(a.id) : false));
        if (!removable.length || (!groups.length && assets.length < 2)) return null;
        return (
          <div className="space-y-1">
            {groups.length > 0 && <div className="text-gray-600">במודעה, אבל אף קבוצה לא מציגה:</div>}
            {removable.map(a => {
              const i = assets.filter(x => x.type === a.type).findIndex(x => x.id === a.id);
              return (
                <div key={a.id} className="flex items-center gap-2 bg-white rounded border border-gray-200 p-1">
                  {a.thumb ? <img src={a.thumb} alt="" className="w-8 h-8 rounded object-cover" /> : <span>{a.type === 'video' ? '🎬' : '🖼️'}</span>}
                  <span className="flex-1 truncate">{`${a.type === 'video' ? 'סרטון' : 'תמונה'} ${i + 1}${a.length ? ` · ${a.length} שנ׳` : ''}${a.size ? ` · ${a.size}` : ''}`}</span>
                  <button onClick={() => { if (a.type !== kind) setKind(a.type); remove(a, i); }} disabled={busy} className="text-red-700 border border-red-200 rounded px-2 py-0.5 disabled:opacity-40">🗑️ הסר מהמודעה</button>
                </div>
              );
            })}
          </div>
        );
      })()}
      {error && <p className="text-red-700 bg-red-50 rounded p-1.5">{error}</p>}
    </div>
  );
}
