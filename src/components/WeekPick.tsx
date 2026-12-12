// "🔍 שבוע טוב? לבדוק מה גרם לו" (Haim, 2026-12-12) — the weekly trend chart with the week check under it.
// The week boxes are in the chart's order (oldest on the left, like the columns — Haim: "the boxes and the
// columns in the same order"); picking a box — or a column — highlights that week in all three charts
// (Haim: "highlight the relevant column so I understand what I picked"), then "🔍 לבדוק את השבוע הזה" starts
// the check (POST /api/analyst/week-review, shown in the planner screen): what ran then, what changed since
// (Meta's activity log), why, and changes back to that week's settings — each carried out on a tap.
import React, { useState } from 'react';
import WeeklyTrend, { type Week } from './WeeklyTrend';

const dd = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const per = (s: number | null, n: number) => (s != null && n > 0 ? s / n : null);

export default function TrendWithWeekPick({ weeks, onPick }: { weeks: Week[]; onPick: (w: Week) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  if (!weeks?.length) return null;
  // the best = lowest cost per booked exam among weeks with enough bookings, not the last (too early)
  const best = weeks.slice(0, -1).filter(w => w.booked >= 3 && per(w.spendIls, w.booked) != null)
    .sort((a, b) => per(a.spendIls, a.booked)! - per(b.spendIls, b.booked)!)[0]?.key;
  const sel = weeks.find(w => w.key === selected);
  return (
    <div className="space-y-2">
      <WeeklyTrend weeks={weeks} selectedKey={selected} onSelectWeek={w => setSelected(w.key)} />
      <div className="rounded-lg border border-sky-200 bg-sky-50 p-2 space-y-2">
        <div className="text-xs font-bold text-sky-900">🔍 שבוע טוב? בוחרים אותו (כאן או בגרף) — נבדוק מה גרם לו ונציע איך לחזור להגדרות של אז</div>
        <div dir="ltr" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
          {weeks.map(w => {
            const cb = per(w.spendIls, w.booked), on = w.key === selected;
            return (
              <button key={w.key} onClick={() => setSelected(on ? null : w.key)} dir="rtl"
                title={`לבחור את השבוע ${dd(w.since)}`}
                className={`text-[10px] leading-tight rounded-lg border px-1 py-1 text-center cursor-pointer transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 ${on ? 'bg-amber-100 border-amber-500 ring-2 ring-amber-400' : w.key === best ? 'bg-white border-amber-300 hover:bg-amber-50 hover:border-amber-500' : 'bg-white border-gray-200 hover:bg-sky-100 hover:border-sky-400'}`}>
                <div className="font-bold">{w.key === best ? '⭐' : ''}<span dir="ltr">{dd(w.since)}</span></div>
                <div className="text-gray-600">{w.leads} לידים</div>
                <div className="text-gray-600">{cb != null ? `₪${Math.round(cb)} לתור` : '—'}</div>
              </button>
            );
          })}
        </div>
        {sel ? (
          <button onClick={() => onPick(sel)} className="w-full bg-sky-600 hover:bg-sky-700 hover:shadow-md cursor-pointer transition-all text-white font-bold rounded-lg py-2 text-sm">
            🔍 לבדוק את השבוע <span dir="ltr">{dd(sel.since)}–{dd(sel.until)}</span> — מה רץ אז ואיך לחזור אליו
          </button>
        ) : <p className="text-[11px] text-gray-500">⭐ = השבוע עם התור הזול ביותר. לוחצים על שבוע כדי לסמן אותו בגרף.</p>}
      </div>
    </div>
  );
}
