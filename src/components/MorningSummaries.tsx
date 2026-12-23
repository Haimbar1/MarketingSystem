// "📨 סיכומי בוקר אוטומטיים" (Haim, 2026-12-23 - "stop the summaries, there are 2; let me turn them back on
// when I want and choose who gets them"): each of the two on / off + who, from the approvers list.
// GET/PUT /api/meta-ads/wa-approval/summaries (server/campaignChat.ts). Off until turned on.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Setting = { on: boolean; to: string[] };
type Kind = 'campaigns' | 'analyst';
const KINDS: { id: Kind; title: string; what: string }[] = [
  { id: 'campaigns', title: '🩺 סיכום הקמפיינים ובדיקת התקינות', what: 'בסביבות 06:45: אתמול, השבוע, החודש והתקלות' },
  { id: 'analyst', title: '🧠 סיכום האנליסט', what: 'בסביבות 07:15: מצב החשבון וההצעות לשיפור' },
];
const last9 = (p: string) => p.replace(/\D/g, '').slice(-9);

export default function MorningSummaries({ approvers }: { approvers: { name: string; phone: string }[] }) {
  const [data, setData] = useState<Record<Kind, Setting> | null>(null);
  const [busy, setBusy] = useState<Kind | ''>('');
  const [msg, setMsg] = useState<{ kind?: Kind; text: string; ok?: boolean }>({ text: '' });
  const phones = approvers.map(a => last9(a.phone));

  useEffect(() => {
    fetch('/api/meta-ads/wa-approval/summaries').then(r => r.json())
      .then(d => { if (d?.success) setData(d.summaries); else setMsg({ text: d?.error || 'לא הצלחנו לקרוא את ההגדרה' }); })
      .catch(() => setMsg({ text: 'שגיאת רשת' }));
  }, []);

  const save = async (kind: Kind, next: Setting) => {
    setBusy(kind); setMsg({ text: '' });
    const d = await fetch('/api/meta-ads/wa-approval/summaries', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ...next }) }).then(r => r.json()).catch(() => null);
    setBusy('');
    if (d?.success) { setData(d.summaries); setMsg({ kind, text: '✓ נשמר', ok: true }); } else setMsg({ kind, text: d?.error || 'השמירה נכשלה' });
  };

  return (
    <div className="border-t border-green-200 pt-2 space-y-2">
      <div className="font-bold text-gray-800">📨 סיכומי בוקר אוטומטיים בוואטסאפ</div>
      {!data ? (msg.text ? <p className="text-xs text-red-700">{msg.text}</p> : <Loader2 className="w-4 h-4 animate-spin" />) : KINDS.map(k => {
        const s = { on: data[k.id].on, to: data[k.id].to.filter(p => phones.includes(p)) };
        const active = s.on && s.to.length > 0;
        return (
          <div key={k.id} className="bg-white border border-gray-200 rounded-lg p-2 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div><b>{k.title}</b><div className="text-[11px] text-gray-500">{k.what}</div></div>
              <button role="switch" aria-checked={active} aria-label={k.title} disabled={!!busy}
                onClick={() => save(k.id, active ? { on: false, to: s.to } : { on: true, to: s.to.length ? s.to : phones })}
                className={`shrink-0 rounded-full px-3 py-1 font-bold border disabled:opacity-50 ${active ? 'bg-green-600 border-green-600 text-white' : 'bg-gray-100 border-gray-300 text-gray-600'}`}>
                {active ? 'פעיל' : 'כבוי'}
              </button>
            </div>
            {active && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-gray-500">למי לשלוח:</span>
                {approvers.map(a => {
                  const p = last9(a.phone), checked = s.to.includes(p);
                  return (
                    <label key={p} className="flex items-center gap-1">
                      <input type="checkbox" checked={checked} disabled={!!busy || (checked && s.to.length === 1)}
                        onChange={() => save(k.id, { on: true, to: checked ? s.to.filter(x => x !== p) : [...s.to, p] })} />
                      {a.name || <span dir="ltr">0{p}</span>}
                    </label>
                  );
                })}
              </div>
            )}
            {msg.kind === k.id && msg.text && <div className={msg.ok ? 'text-green-700' : 'text-red-700'}>{msg.text}</div>}
          </div>
        );
      })}
      <p className="text-[11px] text-gray-500">אפשר לשלוח רק למי שברשימת המורשים. גם כשהשליחה כבויה, הניתוח והבדיקה ממשיכים לרוץ ומופיעים במסך.</p>
    </div>
  );
}
