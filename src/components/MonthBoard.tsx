// One month as a board: a day per cell, a chip per post (drag to another day to move it), "+" to add.
import React, { useState } from 'react';
import { DAYS, MONTHS, PostLite, STATUS_COLOR, STATUS_LABEL, pad } from './organicTypes';

export default function MonthBoard({ year, month, posts, onOpen, onNew, onMove, onStep }: {
  year: number; month: number; posts: PostLite[]; onStep: (delta: -1 | 1) => void;
  onOpen: (id: string) => void; onNew: (date: Date) => void; onMove: (id: string, to: Date) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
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
      <button key={p.id} draggable={movable} onDragStart={e => e.dataTransfer.setData('text/plain', p.id)} onClick={() => onOpen(p.id)}
        title={`${STATUS_LABEL[p.status]}${p.error ? ' · ' + p.error : ''}`}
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
      {undated.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-bold text-gray-600 mb-1">טיוטות ללא מועד</div>
          <div className="grid sm:grid-cols-2 gap-1">{undated.map(chip)}</div>
        </div>
      )}
    </div>
  );
}
