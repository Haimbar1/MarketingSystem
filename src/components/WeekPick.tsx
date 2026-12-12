// "🔍 שבוע טוב? לבדוק מה גרם לו" (Haim, 2026-12-12) — under the weekly trend chart: every week as a chip
// (leads, cost per booked exam); the best matured week is starred. A tap starts the week check
// (POST /api/analyst/week-review, shown in the planner screen): what ran then, what changed since (Meta's
// activity log), why, and changes that bring the campaign back to that week's settings — each on a tap.
import React from 'react';
import type { Week } from './WeeklyTrend';

const dd = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const per = (s: number | null, n: number) => (s != null && n > 0 ? s / n : null);

export default function WeekPick({ weeks, onPick }: { weeks: Week[]; onPick: (w: Week) => void }) {
  if (!weeks?.length) return null;
  // the best = lowest cost per booked exam among weeks with enough bookings, not the last (too early)
  const cands = weeks.slice(0, -1).filter(w => w.booked >= 3 && per(w.spendIls, w.booked) != null);
  const best = cands.sort((a, b) => per(a.spendIls, a.booked)! - per(b.spendIls, b.booked)!)[0]?.key;
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50 p-2 space-y-1.5">
      <div className="text-xs font-bold text-sky-900">🔍 שבוע טוב? בוחרים אותו — נבדוק מה גרם לו ונציע איך לחזור להגדרות של אז</div>
      <div className="flex flex-wrap gap-1.5">
        {weeks.map(w => {
          const cb = per(w.spendIls, w.booked);
          return (
            <button key={w.key} onClick={() => { if (window.confirm(`לבדוק את השבוע ${dd(w.since)}–${dd(w.until)}?\nנקרא מה רץ אז במטא, מה השתנה מאז, ונכין שינויים לחזרה (כל שינוי מבוצע רק אחרי אישור). לוקח כחצי דקה.`)) onPick(w); }}
              className={`text-[11px] rounded-lg border px-2 py-1 text-right bg-white hover:bg-sky-100 ${w.key === best ? 'border-amber-400 ring-1 ring-amber-300' : 'border-gray-200'}`}>
              <div className="font-bold">{w.key === best ? '⭐ ' : ''}<span dir="ltr">{dd(w.since)}–{dd(w.until)}</span></div>
              <div className="text-gray-600">{w.leads} לידים · {cb != null ? `₪${Math.round(cb)} לתור` : '—'}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
