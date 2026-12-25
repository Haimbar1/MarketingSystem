// Where each custom / lookalike audience is used, and whether it narrows the ad set (Haim, 2026-12-25 — "I'm not
// sure the lookalike doesn't narrow it to the lookalike only; if it does, it has to go; I don't want to exclude my
// buyers"). Included with Advantage+ audience on = a suggestion; off = only people inside it (unless Meta's
// expansion is on for that kind). An excluded audience is always a hard block. "🗑️ הסר מהסט" takes it out of that
// ad set's targeting only (POST …/edit-adsets { removeAudienceId }; logged, undoable) - the audience itself stays.
import React, { useState } from 'react';

type Use = { set: any; how: 'excluded' | 'narrows' | 'suggestion' };
const has = (arr: any, id: string) => (Array.isArray(arr) ? arr : []).some((x: any) => String(x?.id) === id);

export function audienceUses(a: any, adsets: any[]): Use[] {
  const id = String(a.id);
  return adsets.flatMap((set): Use[] => {
    const t = set.targeting || {};
    const out: Use[] = [];
    if (has(t.excluded_custom_audiences, id)) out.push({ set, how: 'excluded' });
    if (has(t.custom_audiences, id)) {
      const relax = t.targeting_relaxation_types || {};
      const expands = Number(t.targeting_automation?.advantage_audience) === 1 || Number(a.subtype === 'LOOKALIKE' ? relax.lookalike : relax.custom_audience) === 1;
      out.push({ set, how: expands ? 'suggestion' : 'narrows' });
    }
    return out;
  });
}

const HOW: Record<Use['how'], [string, string]> = {
  narrows: ['⚠️ מצמצם - המודעות מוצגות רק למי שנמצא בקהל הזה', 'bg-red-50 border-red-200 text-red-800'],
  excluded: ['🚫 מוחרג - מי שנמצא בקהל הזה לא רואה את המודעות', 'bg-amber-50 border-amber-200 text-amber-900'],
  suggestion: ['✅ לא מצמצם - רק הצעה למטא, היא מציגה גם לאחרים', 'bg-green-50 border-green-200 text-green-800'],
};

export default function AudienceUse({ audience, adsets, campaigns, known, onChanged }: {
  audience: any; adsets: any[]; campaigns: any[]; known: boolean; onChanged: () => void;
}) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!known) return <p className="text-xs text-gray-500 mt-2">לא ידוע אם הקהל בשימוש - סטי המודעות לא נקראו ממטא.</p>;
  const uses = audienceUses(audience, adsets);

  const remove = async (u: Use) => {
    const effect = u.how === 'excluded' ? 'מי שנמצא בקהל יוכל שוב לראות את המודעות.' : u.how === 'narrows' ? 'המודעות יוצגו לכל מי שמתאים למיקום, לגיל ולשאר ההגדרות של הסט.' : 'מטא תפסיק לקבל את הקהל כהצעה.';
    if (!window.confirm(`להסיר את הקהל "${audience.name}" מהסט "${u.set.name}"?\n\n${effect}\nהקהל עצמו לא נמחק. הסט עשוי לחזור לתקופת למידה.`)) return;
    setBusy(String(u.set.id)); setMsg(null);
    const d = await fetch(`/api/meta-ads/campaigns/${u.set.campaign_id}/edit-adsets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adsetIds: [String(u.set.id)], removeAudienceId: String(audience.id) }),
    }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setBusy('');
    if (d?.success) { setMsg({ ok: true, text: `✓ הוסר מהסט "${u.set.name}". אפשר לבטל ב"🧠 האנליסט" ← "שינויים".` }); onChanged(); }
    else setMsg({ ok: false, text: d?.results?.[0]?.error || d?.error || 'ההסרה נכשלה' });
  };

  return (
    <div className="mt-2 space-y-1.5 text-xs">
      {!uses.length && <p className="text-gray-600 bg-gray-50 rounded p-2">⚪ לא בשימוש באף סט - לא משפיע על המודעות, אין מה להסיר.</p>}
      {uses.map(u => {
        const camp = campaigns.find(c => String(c.id) === String(u.set.campaign_id));
        const live = u.set.effective_status === 'ACTIVE';
        return (
          <div key={`${u.set.id}-${u.how}`} className={`border rounded p-2 flex flex-wrap items-center gap-2 ${HOW[u.how][1]}`}>
            <div className="flex-1 min-w-[200px]">
              <b>{HOW[u.how][0]}</b>
              <div className="text-gray-700">{live ? 'סט פעיל' : 'סט לא פעיל כרגע'}: {u.set.name}{camp ? ` · קמפיין: ${camp.name}` : ''}</div>
            </div>
            <button disabled={!!busy} onClick={() => remove(u)} className="bg-white border border-gray-300 text-gray-800 font-bold rounded px-3 py-1.5 disabled:opacity-50">{busy === String(u.set.id) ? 'מסיר…' : '🗑️ הסר מהסט'}</button>
          </div>
        );
      })}
      {msg && <p className={msg.ok ? 'text-green-700' : 'text-red-700'}>{msg.text}</p>}
    </div>
  );
}
