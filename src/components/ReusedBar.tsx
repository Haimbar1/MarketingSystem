// Opening a recommendation again shows what was already made (the server returns the job with `reused`);
// "🔄 מחדש" makes a new one (Haim, 2026-12-12 — "I planned 5 minutes ago").
import React from 'react';

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דקות`;
  const h = Math.round(m / 60);
  if (h < 24) return `לפני ${h === 1 ? 'שעה' : `${h} שעות`}`;
  return new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function ReusedBar({ job, what, again, onFresh, busy }: { job: any; what: string; again: string; onFresh: () => void; busy?: boolean }) {
  if (!job?.reused) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg p-2">
      <span>📋 {what} {ago(job.createdAt)}{job.createdBy ? ` (${job.createdBy})` : ''} - מוצגת כפי שנשמרה.</span>
      {job.status === 'draft' && (
        <button disabled={busy} onClick={() => { if (window.confirm(`${again}? מה שהוכן עכשיו יוחלף.`)) onFresh(); }} className="bg-white border border-blue-300 rounded px-2 py-1 disabled:opacity-50">🔄 {again}</button>
      )}
    </div>
  );
}
