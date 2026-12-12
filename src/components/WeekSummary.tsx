// 🔍 the good-week check at a glance (Haim, 2026-12-12 — "too much text — a short, nice visual summary"):
// the week's numbers next to the latest week, how many of the settings that mattered are back as then
// (a bar), each setting then → now with ✅ / ⚠️, and the changes done / left. The full text stays behind
// "פרטים מלאים". Data: output.week (server/weekReview.ts — compare, numbers).
import React, { useState } from 'react';

const d = (s?: string) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '');
const ils = (v: any) => (v == null ? '—' : `₪${Math.round(Number(v)).toLocaleString('he-IL')}`);

function Tile({ label, then, now, fmt, lowerIsBetter }: { label: string; then: any; now: any; fmt: (v: any) => string; lowerIsBetter?: boolean }) {
  const has = then != null && now != null;
  const better = has && (lowerIsBetter ? now < then : now > then);
  const same = has && Math.round(now) === Math.round(then);
  return (
    <div className="rounded-xl bg-white border border-gray-200 p-2 text-center">
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="text-lg font-bold text-gray-900">{fmt(then)}</div>
      <div className={`text-xs font-bold ${!has || same ? 'text-gray-500' : better ? 'text-green-700' : 'text-red-600'}`}>
        היום {fmt(now)} {has && !same ? (now > then ? '▲' : '▼') : ''}
      </div>
    </div>
  );
}

export default function WeekSummary({ week, changes }: { week: any; changes: any[] }) {
  const [open, setOpen] = useState(false);
  const cmp: any[] = week.compare || [];
  const same = cmp.filter(c => c.state === 'same').length, diff = cmp.filter(c => c.state === 'different').length;
  const pct = cmp.length ? Math.round((same / cmp.length) * 100) : 0;
  const exec = changes.filter(c => c.action !== 'manual');
  const done = exec.filter(c => c.status === 'done').length;
  const n = week.numbers;
  const hasVisual = cmp.length > 0 || n;

  return (
    <div className="rounded-xl border border-amber-200 bg-gradient-to-b from-amber-50 to-white p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <b>🔍 השבוע <span dir="ltr">{d(week.since)}–{d(week.until)}</span> מול היום</b>
        {week.recheck && <span className="text-[11px] bg-green-100 text-green-800 rounded-full px-2 py-0.5 font-bold">🔁 בדיקה חוזרת</span>}
      </div>

      {n && (
        <div className="space-y-1">
          <div className="text-[11px] text-gray-500">השבוע הטוב (גדול) מול השבוע האחרון <span dir="ltr">{d(n.now.from)}–{d(n.now.to)}</span>{n.now.maturity === 'early' ? ' (מוקדם - עוד מבשיל)' : ''}</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Tile label="לידים בשבוע" then={n.then.leads} now={n.now.leads} fmt={v => (v == null ? '—' : String(v))} />
            <Tile label="עלות לליד" then={n.then.cplIls} now={n.now.cplIls} fmt={ils} lowerIsBetter />
            <Tile label="תורים בשבוע" then={n.then.booked} now={n.now.booked} fmt={v => (v == null ? '—' : String(v))} />
            <Tile label="עלות לתור" then={n.then.cpbIls} now={n.now.cpbIls} fmt={ils} lowerIsBetter />
          </div>
        </div>
      )}

      {cmp.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-end justify-between gap-2">
            <div><span className="text-2xl font-bold text-green-700">{same}</span><span className="text-gray-600"> מתוך {cmp.length} הגדרות כמו אז</span></div>
            {diff > 0 ? <span className="text-xs text-amber-800 font-bold">⚠️ {diff} עדיין שונות</span> : <span className="text-xs text-green-700 font-bold">✅ הכל חזר</span>}
          </div>
          <div className="h-2.5 rounded-full bg-amber-100 overflow-hidden"><div className="h-full bg-green-500 rounded-full transition-all" style={{ width: `${pct}%` }} /></div>
          <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
            {cmp.map((c, i) => (
              <div key={i} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                <span className="text-base">{c.state === 'same' ? '✅' : c.state === 'different' ? '⚠️' : '❔'}</span>
                <span className="bg-gray-100 text-gray-700 rounded px-1.5 py-0.5 whitespace-nowrap">{c.area || 'הגדרה'}</span>
                <span className="flex-1 truncate text-gray-800" title={c.item}>{c.item}</span>
                <span className="whitespace-nowrap"><span className="text-gray-500">אז</span> <b>{c.then || '—'}</b> <span className="text-gray-400">←</span> <span className="text-gray-500">היום</span> <b className={c.state === 'different' ? 'text-amber-800' : c.state === 'same' ? 'text-green-700' : ''}>{c.now || '—'}</b></span>
              </div>
            ))}
          </div>
        </div>
      )}

      {exec.length > 0 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold">שינויים לחזרה:</span>
          <span className="bg-green-100 text-green-800 rounded-full px-2 py-0.5">✔️ בוצעו {done}</span>
          {exec.length - done > 0 && <span className="bg-amber-100 text-amber-900 rounded-full px-2 py-0.5">⏳ מחכים {exec.length - done}</span>}
          <span className="text-gray-500">- הרשימה למטה</span>
        </div>
      )}

      {(!hasVisual || open) ? (
        <div className="space-y-2 text-sm border-t border-amber-100 pt-2">
          {week.then?.length > 0 && <div><div className="text-xs font-bold text-gray-700">מה רץ אז</div>{week.then.map((t: string, i: number) => <p key={i} className="text-xs">• {t}</p>)}</div>}
          {week.sinceThen?.length > 0 && <div><div className="text-xs font-bold text-gray-700">מה השתנה מאז</div>{week.sinceThen.map((t: string, i: number) => <p key={i} className="text-xs">• {t}</p>)}</div>}
          {week.why?.length > 0 && <div><div className="text-xs font-bold text-gray-700">למה הוא היה טוב</div>{week.why.map((w: any, i: number) => <p key={i} className="text-xs">• {w.cause} <span className="text-gray-500">({w.confidence === 'high' ? 'ביטחון גבוה' : w.confidence === 'low' ? 'ביטחון נמוך' : 'ביטחון בינוני'})</span></p>)}</div>}
          {week.caveats?.length > 0 && <div className="text-xs text-amber-900">⚠️ {week.caveats.join(' · ')}</div>}
          <p className="text-[11px] text-gray-500">{week.logError ? `יומן הפעילות של מטא לא נקרא (${week.logError}) - ההשוואה רק לפי התוצאות.` : `נקראו ${week.logEvents} שינויים מיומן הפעילות של החשבון.`}</p>
          {week.skippedNoop?.length > 0 && <p className="text-[11px] text-gray-500">הוסרו {week.skippedNoop.length} הצעות שלא משנות כלום: {week.skippedNoop.join(' · ')}</p>}
          {hasVisual && <button onClick={() => setOpen(false)} className="text-xs text-blue-700 hover:underline">הסתר פרטים</button>}
        </div>
      ) : (
        <button onClick={() => setOpen(true)} className="text-xs text-blue-700 hover:underline">📄 פרטים מלאים - מה רץ אז, מה השתנה ולמה</button>
      )}
    </div>
  );
}
