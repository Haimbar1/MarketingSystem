// The year as a wheel: 12 months around, a dot per post coloured by its state; click a month to open it.
import React from 'react';
import { MONTHS, PostLite, STATUS_COLOR } from './organicTypes';

const C = 190, R_OUT = 175, R_IN = 78;
const pt = (r: number, deg: number) => { const a = ((deg - 90) * Math.PI) / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
const arc = (a0: number, a1: number) => {
  const [x0, y0] = pt(R_OUT, a0), [x1, y1] = pt(R_OUT, a1), [x2, y2] = pt(R_IN, a1), [x3, y3] = pt(R_IN, a0);
  return `M${x0},${y0} A${R_OUT},${R_OUT} 0 0 1 ${x1},${y1} L${x2},${y2} A${R_IN},${R_IN} 0 0 0 ${x3},${y3} Z`;
};

export default function YearWheel({ year, posts, month, onMonth }: { year: number; posts: PostLite[]; month: number; onMonth: (m: number) => void }) {
  const byMonth: PostLite[][] = Array.from({ length: 12 }, () => []);
  for (const p of posts) { if (!p.scheduledAt) continue; const d = new Date(p.scheduledAt); if (d.getFullYear() === year) byMonth[d.getMonth()].push(p); }
  const now = new Date();
  return (
    <svg viewBox={`0 0 ${C * 2} ${C * 2}`} className="w-full max-w-md mx-auto" role="img" aria-label={`גלגל שנת ${year}`}>
      {byMonth.map((list, m) => {
        const a0 = m * 30 + 1, a1 = m * 30 + 29, mid = m * 30 + 15, sel = m === month;
        const [lx, ly] = pt(R_OUT - 22, mid);
        return (
          <g key={m} onClick={() => onMonth(m)} className="cursor-pointer">
            <path d={arc(a0, a1)} fill={sel ? '#075E54' : list.length ? '#E6F2EF' : '#F3F4F6'} stroke={now.getFullYear() === year && now.getMonth() === m ? '#F5A623' : '#fff'} strokeWidth={now.getFullYear() === year && now.getMonth() === m ? 3 : 1.5} />
            <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" fontSize="14" fontWeight="700" fill={sel ? '#fff' : '#374151'}>{MONTHS[m]}</text>
            {list.slice(0, 12).map((p, i) => {
              const [x, y] = pt(R_OUT - 50 - Math.floor(i / 4) * 16, mid - 9 + (i % 4) * 6);
              return <circle key={p.id} cx={x} cy={y} r={5} fill={STATUS_COLOR[p.status]} stroke={sel ? '#fff' : 'none'} strokeWidth="1" />;
            })}
            {list.length > 12 && (() => { const [x, y] = pt(R_IN + 12, mid); return <text x={x} y={y} textAnchor="middle" fontSize="10" fill={sel ? '#fff' : '#6B7280'}>+{list.length - 12}</text>; })()}
          </g>
        );
      })}
      <text x={C} y={C - 8} textAnchor="middle" fontSize="30" fontWeight="800" fill="#075E54">{year}</text>
      <text x={C} y={C + 18} textAnchor="middle" fontSize="13" fill="#6B7280">{posts.filter(p => p.scheduledAt && new Date(p.scheduledAt).getFullYear() === year).length} פוסטים</text>
    </svg>
  );
}
