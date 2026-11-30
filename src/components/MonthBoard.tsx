// One month as a board: a day per cell, a chip per post (drag to another day to move it), "+" to add.
import React, { useState } from 'react';
import { DAYS, MONTHS, PLATFORM_LABEL, PostLite, STATUS_COLOR, STATUS_LABEL, fmtWhen, pad } from './organicTypes';

const KIND_ICON: Record<string, string> = { image: '🖼️ תמונה', carousel: '🎞️ קרוסלה', video: '🎬 סרטון' };
const TIP_W = 300;

export default function MonthBoard({ year, month, posts, onOpen, onNew, onMove, onStep }: {
  year: number; month: number; posts: PostLite[]; onStep: (delta: -1 | 1) => void;
  onOpen: (id: string) => void; onNew: (date: Date) => void; onMove: (id: string, to: Date) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const [tip, setTip] = useState<{ p: PostLite; x: number; y: number; below: boolean } | null>(null);
  const first = new Date(year, month, 1), days = new Date(year, month + 1, 0).getDate(), lead = first.getDay();
  const today = new Date();
  const byDay: Record<number, PostLite[]> = {};
  for (const p of posts) {
    if (!p.scheduledAt) continue;
    const d = new Date(p.scheduledAt);
    if (d.getFullYear() === year && d.getMonth() === month) (byDay[d.getDate()] ||= []).push(p);
  }
  const undated = posts.filter(p => !p.scheduledAt);
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);

  const chip = (p: PostLite) => {
    const d = p.scheduledAt ? new Date(p.scheduledAt) : null;
    const movable = p.status !== 'published' && p.status !== 'publishing' && p.status !== 'fb_scheduled';
    return (
      <button key={p.id} draggable={movable} onDragStart={e => { setTip(null); e.dataTransfer.setData('text/plain', p.id); }} onClick={() => { setTip(null); onOpen(p.id); }}
        onMouseEnter={e => {
          const r = e.currentTarget.getBoundingClientRect();
          const below = r.bottom + 260 < window.innerHeight || r.top < 280;
          setTip({ p, below, y: below ? r.bottom + 6 : r.top - 6, x: Math.max(8, Math.min(window.innerWidth - TIP_W - 8, r.left + r.width / 2 - TIP_W / 2)) });
        }} onMouseLeave={() => setTip(null)}
        className="w-full text-right text-[11px] leading-tight rounded border bg-white hover:bg-gray-50 px-1 py-0.5 flex items-center gap-1 overflow-hidden">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: STATUS_COLOR[p.status] }} />
        {d && <span className="text-gray-500 shrink-0" dir="ltr">{pad(d.getHours())}:{pad(d.getMinutes())}</span>}
        <span className="truncate">{p.fbText || p.intent || '(ריק)'}</span>
        {p.imported && <span className="text-[9px] text-gray-400 shrink-0" title="מיובא מהמערכת הישנה">⬇</span>}
        <span className="text-[9px] text-gray-400 shrink-0">{p.kind === 'carousel' ? '🎞️' : p.kind === 'video' ? '🎬' : ''}{p.platforms.includes('fb') ? 'f' : ''}{p.platforms.includes('ig') ? 'ig' : ''}{p.platforms.includes('igs') ? 's' : ''}</span>
      </button>
    );
  };

  return (
    <div>
      <div className="flex items-center justify-center gap-3 mb-2">
        <button onClick={() => onStep(-1)} aria-label="החודש הקודם" className="px-3 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold">›</button>
        <div className="font-bold text-gray-800 min-w-[8rem] text-center">{MONTHS[month]} {year}</div>
        <button onClick={() => onStep(1)} aria-label="החודש הבא" className="px-3 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold">‹</button>
      </div>
      <div className="grid grid-cols-7 gap-px bg-gray-200 border border-gray-200 rounded-lg overflow-hidden text-sm">
        {DAYS.map(d => <div key={d} className="bg-gray-50 text-center text-xs font-bold text-gray-500 py-1">{d}</div>)}
        {cells.map((day, i) => day == null ? <div key={i} className="bg-gray-50 min-h-[84px]" /> : (
          <div key={i}
            onDragOver={e => { e.preventDefault(); setOver(day); }} onDragLeave={() => setOver(null)}
            onDrop={e => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) onMove(id, new Date(year, month, day)); }}
            className={`bg-white min-h-[84px] p-1 space-y-0.5 ${over === day ? 'ring-2 ring-[#075E54] ring-inset' : ''}`}>
            <div className="flex items-center justify-between">
              <span className={`text-xs ${today.getFullYear() === year && today.getMonth() === month && today.getDate() === day ? 'bg-[#075E54] text-white rounded-full px-1.5' : 'text-gray-500'}`}>{day}</span>
              <button onClick={() => onNew(new Date(year, month, day, 10, 0))} className="text-gray-300 hover:text-[#075E54] text-base leading-none" title="פוסט חדש ביום הזה">+</button>
            </div>
            {(byDay[day] || []).sort((a, b) => +new Date(a.scheduledAt!) - +new Date(b.scheduledAt!)).map(chip)}
          </div>
        ))}
      </div>
      {tip && (
        <div style={{ position: 'fixed', left: tip.x, width: TIP_W, ...(tip.below ? { top: tip.y } : { bottom: window.innerHeight - tip.y }) }}
          className="z-40 pointer-events-none bg-white border border-gray-200 rounded-xl shadow-xl p-3 text-right space-y-2" dir="rtl">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-white rounded-full px-2 py-0.5" style={{ background: STATUS_COLOR[tip.p.status] }}>{STATUS_LABEL[tip.p.status]}</span>
            <span className="text-gray-600">{fmtWhen(tip.p.scheduledAt)}</span>
            <span className="text-gray-400 mr-auto">{KIND_ICON[tip.p.kind] || ''}</span>
          </div>
          {tip.p.thumb && <img src={tip.p.thumb} alt="" className="w-full max-h-44 object-cover rounded-lg border" />}
          {tip.p.fbText && <div><div className="text-[10px] font-bold text-gray-400">פייסבוק</div><p className="text-xs text-gray-800 whitespace-pre-line line-clamp-5">{tip.p.fbText}</p></div>}
          {tip.p.igText && <div><div className="text-[10px] font-bold text-gray-400">אינסטגרם</div><p className="text-xs text-gray-800 whitespace-pre-line line-clamp-4">{tip.p.igText}</p></div>}
          {!tip.p.fbText && !tip.p.igText && <p className="text-xs text-gray-400">(עוד אין טקסט){tip.p.intent ? ` · ${tip.p.intent}` : ''}</p>}
          <div className="text-[10px] text-gray-500">{tip.p.platforms.map(x => PLATFORM_LABEL[x]).join(' · ')}{tip.p.imported ? ' · ⬇ מיובא' : ''}</div>
          {tip.p.error && <p className="text-[11px] text-red-700">{tip.p.error}</p>}
        </div>
      )}
      {undated.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-bold text-gray-600 mb-1">טיוטות ללא מועד</div>
          <div className="grid sm:grid-cols-2 gap-1">{undated.map(chip)}</div>
        </div>
      )}
    </div>
  );
}
