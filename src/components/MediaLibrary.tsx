// The media library: pictures / videos uploaded before (including AI ones and what was imported from the old
// system / Meta). Pick one or several instead of uploading again.
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { uploadOrganicImage, uploadVideo } from '../utils/organicImage';

export type LibItem = { id: string; url: string; type: 'image' | 'video'; size: number; name: string; createdAt: string };

export default function MediaLibrary({ type, multiple, onPick, onClose }: { type: 'image' | 'video'; multiple?: boolean; onPick: (items: LibItem[]) => void; onClose: () => void }) {
  const [items, setItems] = useState<LibItem[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [upBusy, setUpBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [msgOther, setMsgOther] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const load = () => fetch(`/api/organic/library?type=${type}`).then(r => r.json()).then(x => x?.success ? setItems(x.items) : (setErr(x?.error || 'הטעינה נכשלה'), setItems([]))).catch(() => { setErr('שגיאת רשת'); setItems([]); });
  useEffect(() => { load(); }, [type]);
  // Upload straight into the gallery (not tied to a post); the new pictures come up selected.
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUpBusy(true); setErr(''); setMsgOther('');
    const ids: string[] = [];
    const fails: string[] = [];
    let okOther = 0;
    for (const f of Array.from(files)) {
      try {
        const isVid = f.type.startsWith('video/') || /\.(mp4|mov)$/i.test(f.name);
        if (isVid) { setPct(0); const v = await uploadVideo(f, setPct); if (type === 'video') ids.push(v.id); else okOther++; }
        else { const im = await uploadOrganicImage(f); if (type === 'image') ids.push(im.id); else okOther++; }
      }
      catch (e: any) { fails.push(`${f.name}: ${e?.message || 'נכשלה'}`); }
    }
    if (okOther) setMsgOther(`הועלו ${okOther} קבצים מהסוג השני - הם בספרייה של ${type === 'image' ? 'הסרטונים' : 'התמונות'}`);
    if (fails.length) setErr(`${ids.length ? `הועלו ${ids.length}, ` : ''}נכשלו ${fails.length}: ${fails.join(' | ')}`);
    await load();
    if (ids.length) setSel(multiple ? s => [...s, ...ids] : [ids[ids.length - 1]]);
    setUpBusy(false);
  };
  const toggle = (id: string) => setSel(multiple ? (s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]) : s => s[0] === id ? [] : [id]);
  const confirm = () => onPick((items || []).filter(i => sel.includes(i.id)).sort((a, b) => sel.indexOf(a.id) - sel.indexOf(b.id)));
  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-2" dir="rtl" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col p-3 text-sm">
        <div className="flex items-center justify-between mb-2">
          <div className="font-bold text-base">📚 {type === 'video' ? 'הסרטונים שהועלו בעבר' : 'התמונות שהועלו בעבר'}</div>
          <button onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        <div className="overflow-y-auto flex-1">
          {items === null && <div className="p-6 text-center text-gray-500"><Loader2 className="w-5 h-5 animate-spin inline" /></div>}
          {err && <p className="text-red-700 text-xs">{err}</p>}
          {items && !items.length && !err && <p className="p-6 text-center text-gray-500">עוד אין כאן {type === 'video' ? 'סרטונים' : 'תמונות'}. אפשר להעלות עם הכפתור למטה; מה שתעלו או תייצרו יישמר כאן לפעם הבאה; אפשר גם לייבא את הפוסטים הישנים ("⬇️ ייבוא").</p>}
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {(items || []).map(i => {
              const n = sel.indexOf(i.id);
              return (
                <button key={i.id} onClick={() => toggle(i.id)} className={`relative aspect-square rounded-lg overflow-hidden border-2 ${n >= 0 ? 'border-[#075E54]' : 'border-transparent'} bg-gray-100`}>
                  {i.type === 'image' ? <img src={i.url} alt="" loading="lazy" className="w-full h-full object-cover" />
                    : <div className="w-full h-full flex flex-col items-center justify-center text-xs text-gray-600 p-1"><span className="text-3xl">🎬</span><span className="truncate w-full">{i.name || 'סרטון'}</span><span>{(i.size / 1048576).toFixed(1)}MB</span></div>}
                  {n >= 0 && <span className="absolute top-1 right-1 bg-[#075E54] text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-bold">{multiple ? n + 1 : '✓'}</span>}
                  <span className="absolute bottom-0 inset-x-0 bg-black/50 text-white text-[10px] px-1">{new Date(i.createdAt).toLocaleDateString('he-IL')}</span>
                </button>);
            })}
          </div>
        </div>
        <div className="pt-2 flex gap-2 justify-end items-center">
          {msgOther && <span className="text-xs text-green-700">{msgOther}</span>}
          {<>
            <input ref={fileRef} type="file" accept="image/*,video/mp4,video/quicktime" multiple className="hidden" onChange={e => { upload(e.target.files); e.target.value = ''; }} />
            <button onClick={() => fileRef.current?.click()} disabled={upBusy} className="ml-auto px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 font-bold flex items-center gap-1 disabled:opacity-50">{upBusy && <Loader2 className="w-4 h-4 animate-spin" />}⬆️ העלאה לגלריה (תמונות וסרטונים){upBusy && pct > 0 && pct < 100 ? ` ${pct}%` : ''}</button>
          </>}
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg bg-gray-100 font-bold">ביטול</button>
          <button onClick={confirm} disabled={!sel.length} className="px-3 py-1.5 rounded-lg bg-[#075E54] text-white font-bold disabled:opacity-40">בחירה{sel.length ? ` (${sel.length})` : ''}</button>
        </div>
      </div>
    </div>
  );
}
