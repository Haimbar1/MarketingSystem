// 🩺 The daily self-test of the campaigns (Haim, 2026-12-14; server/healthCheck.ts): every morning the
// system checks the lead form (SMS verification, higher intent, questions), the audience (custom audiences /
// lookalikes as a requirement instead of an addition, size, radius, Audience Network), delivery and budget,
// the leads against the targets (leads a day, cost per lead), that Meta's leads reached the CRM, the ads,
// the account / payment / token and the connections. Here: the last run, "בדוק עכשיו", the targets, every
// check with what was found, why it matters, and a one-tap fix where one exists (logged and undoable in "שינויים").
import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw, ChevronDown, ChevronLeft } from 'lucide-react';

const post = (url: string, body?: any, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
const ICON: Record<string, string> = { fail: '🔴', warn: '🟡', ok: '🟢', info: 'ℹ️', skip: '⚪' };
const BOX: Record<string, string> = { fail: 'border-red-200 bg-red-50', warn: 'border-amber-200 bg-amber-50', ok: 'border-gray-200 bg-white', info: 'border-gray-200 bg-white', skip: 'border-gray-100 bg-gray-50' };
const LABEL: Record<string, string> = { fail: 'תקלה', warn: 'לבדוק', ok: 'תקין', info: 'מידע', skip: 'לא רלוונטי' };
const when = (s?: string) => (s ? new Date(s).toLocaleString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }) : '');
const TRIGGER: Record<string, string> = { daily: 'בדיקת בוקר אוטומטית', manual: 'בדיקה ידנית', whatsapp: 'מהוואטסאפ' };

export function useHealthCount() {
  const [n, setN] = useState(0);
  useEffect(() => { fetch('/api/health-check/latest').then(r => r.json()).then(d => setN(d?.latest?.summary?.fail || 0)).catch(() => {}); }, []);
  return n;
}

export default function HealthCheckPanel({ onFailCount }: { onFailCount?: (n: number) => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [why, setWhy] = useState<Record<string, boolean>>({});
  const [editT, setEditT] = useState<any>(null);
  const [fixMsg, setFixMsg] = useState<Record<string, string>>({});
  const [fixing, setFixing] = useState('');
  const [preview, setPreview] = useState('');
  const [repMsg, setRepMsg] = useState('');
  const [repBusy, setRepBusy] = useState('');

  const apply = (d: any) => {
    if (!d?.success) { setErr(d?.error || 'שגיאה'); return; }
    setErr('');
    setData((old: any) => ({ ...old, ...d, targets: d.targets || d.latest?.targets || old?.targets, report: d.report || old?.report }));
    onFailCount?.(d.latest?.summary?.fail || 0);
  };
  useEffect(() => { fetch('/api/health-check/latest').then(r => r.json()).then(apply).catch(() => setErr('שגיאת רשת')).finally(() => setLoading(false)); }, []);

  const run = async () => { setBusy(true); apply(await post('/api/health-check/run')); setBusy(false); };
  const saveTargets = async () => {
    const d = await post('/api/health-check/targets', editT, 'PUT');
    if (!d.success) { setErr(d.error || 'שגיאה'); return; }
    setData((o: any) => ({ ...o, targets: d.targets }));
    setEditT(null);
  };
  const saveReport = async (r: any) => {
    setData((o: any) => ({ ...o, report: r }));
    setPreview(''); setRepMsg('');
    const d = await post('/api/health-check/report', r, 'PUT');
    setRepMsg(d.success ? '✔️ נשמר' : `❌ ${d.error || 'שגיאה'}`);
  };
  const showPreview = async () => { setRepBusy('preview'); const d = await post('/api/health-check/report/preview', data?.report); setRepBusy(''); setPreview(d.success ? d.text : `❌ ${d.error}`); };
  const sendNow = async () => {
    if (!confirm('לשלוח עכשיו את הודעת הסיכום בוואטסאפ לכל המורשים?')) return;
    setRepBusy('send'); const d = await post('/api/health-check/report/send'); setRepBusy('');
    setRepMsg(d.success ? `✔️ נשלח ל-${d.results.filter((x: any) => x.ok).map((x: any) => x.name).join(', ')}${d.error ? ` · לא נשלח: ${d.error}` : ''}` : `❌ ${d.error || 'לא נשלח'}`);
  };
  const fix = async (checkId: string, index: number, f: any) => {
    if (!confirm(`לבצע במטא: ${f.what}?\n\nהשינוי נרשם ב"שינויים" ואפשר לבטל אותו משם.`)) return;
    const key = `${checkId}:${index}`;
    setFixing(key);
    const d = await post(`/api/health-check/${data.latest.id}/fix`, { checkId, index });
    setFixing('');
    setFixMsg(m => ({ ...m, [key]: d.success ? `✔️ בוצע${d.note ? ` · ${d.note}` : ''} - יופיע תקין בבדיקה הבאה` : `❌ ${d.error || 'לא בוצע'}` }));
    if (d.fixes) setData((o: any) => ({ ...o, latest: { ...o.latest, fixes: d.fixes } }));
  };

  if (loading) return <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען…</p>;
  const h = data?.latest;
  const checks: any[] = data?.checks || [];
  const areas: Record<string, string> = data?.areas || {};
  const t = data?.targets || h?.targets;
  const sym = (t?.currency || h?.numbers?.targetCurrency) === 'ILS' ? '₪' : '$';
  const m = (v: any) => (v == null ? '—' : `${sym}${Math.round(Number(v) * 100) / 100}`);
  const resultOf = (id: string) => h?.checks?.find((c: any) => c.id === id);
  const n = h?.numbers;

  const Tile = ({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: 'good' | 'bad' | 'mid' }) => (
    <div className={`rounded-xl border p-2.5 text-center ${tone === 'bad' ? 'border-red-200 bg-red-50' : tone === 'mid' ? 'border-amber-200 bg-amber-50' : tone === 'good' ? 'border-green-200 bg-green-50' : 'border-gray-200'}`}>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="text-xl font-bold text-gray-800">{value}</div>
      {sub && <div className="text-[11px] text-gray-500">{sub}</div>}
    </div>
  );
  const leadTone = (v: number) => (!t ? undefined : v >= t.leadsPerDay * 0.8 ? 'good' : v >= t.leadsPerDay * 0.5 ? 'mid' : 'bad');
  const cplTone = (v: number | null) => (v == null || !t ? undefined : v <= t.cplMax ? 'good' : v <= t.cplMax * 1.3 ? 'mid' : 'bad');

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <b className="text-gray-800">🩺 בדיקת תקינות יומית</b>
          <p className="text-xs text-gray-500">{h ? <>נבדק {when(h.createdAt || h.at)} · {TRIGGER[h.trigger] || h.trigger}</> : 'עוד לא רצה בדיקה'} · כל בוקר ב-~06:45 אוטומטית, והסיכום נשלח בוואטסאפ למורשים.</p>
        </div>
        <button onClick={run} disabled={busy} className="bg-[#075E54] hover:bg-[#064d45] text-white text-xs font-bold rounded-lg px-3 py-2 flex items-center gap-1 disabled:opacity-50 whitespace-nowrap">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} בדוק עכשיו
        </button>
      </div>
      {busy && <p className="text-xs text-gray-600 bg-gray-50 rounded-lg p-2">בודק את חשבון המודעות, הטפסים, הקהלים וה-CRM… עד חצי דקה.</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{err}</p>}

      {/* the targets */}
      <div className="rounded-xl border border-gray-200 p-3 text-sm">
        {!editT ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>🎯 <b>היעד:</b> {t?.leadsPerDay ?? 10} לידים ביום · {m(t?.cplMin ?? 3)}-{m(t?.cplMax ?? 5)} לליד</span>
            <button onClick={() => setEditT({ ...(t || { leadsPerDay: 10, cplMin: 3, cplMax: 5, currency: 'USD' }) })} className="text-xs text-blue-700 hover:underline">✏️ לשנות</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">לידים ביום<input type="number" min={1} value={editT.leadsPerDay} onChange={e => setEditT({ ...editT, leadsPerDay: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
            <label className="text-xs">מחיר לליד מ-<input type="number" step="0.5" min={0} value={editT.cplMin} onChange={e => setEditT({ ...editT, cplMin: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
            <label className="text-xs">עד<input type="number" step="0.5" min={0} value={editT.cplMax} onChange={e => setEditT({ ...editT, cplMax: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
            <label className="text-xs">מטבע<select value={editT.currency} onChange={e => setEditT({ ...editT, currency: e.target.value })} className="block border rounded px-2 py-1"><option value="USD">$ דולר</option><option value="ILS">₪ שקל</option></select></label>
            <button onClick={saveTargets} className="bg-[#075E54] text-white text-xs font-bold rounded px-3 py-1.5">שמור</button>
            <button onClick={() => setEditT(null)} className="text-xs text-gray-600">ביטול</button>
          </div>
        )}
      </div>

      {/* the morning WhatsApp message */}
      {(() => {
        const r = data?.report || { summary: true, health: 'always' };
        return (
          <div className="rounded-xl border border-gray-200 p-3 text-sm space-y-2">
            <b>📨 הודעת וואטסאפ כל בוקר (~06:45) למורשים</b>
            <label className="flex items-center gap-2"><input type="checkbox" checked={r.summary} onChange={e => saveReport({ ...r, summary: e.target.checked })} /> 📅 סיכום: אתמול, השבוע עד כה והחודש עד כה (הוצאה, לידים, תורים, רכישות ועלויות)</label>
            <div className="flex flex-wrap items-center gap-2">
              <span>🩺 בדיקת התקינות:</span>
              {[['always', 'תמיד'], ['problems', 'רק כשיש בעיה'], ['never', 'לא לשלוח']].map(([v, l]) => (
                <button key={v} onClick={() => saveReport({ ...r, health: v })} className={`text-xs rounded-full px-2.5 py-1 border ${r.health === v ? 'bg-[#075E54] text-white border-[#075E54]' : 'bg-white border-gray-300'}`}>{l}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button onClick={showPreview} disabled={!!repBusy} className="text-blue-700 hover:underline">{repBusy === 'preview' ? 'מכין…' : '👁️ איך ההודעה תיראה'}</button>
              <button onClick={sendNow} disabled={!!repBusy} className="text-blue-700 hover:underline">{repBusy === 'send' ? 'שולח…' : '📲 לשלוח עכשיו'}</button>
              {repMsg && <span>{repMsg}</span>}
            </div>
            {preview && <pre dir="rtl" className="whitespace-pre-wrap text-xs bg-[#e7ffdb] rounded-lg p-3 font-sans">{preview}</pre>}
            <p className="text-[11px] text-gray-500">אפשר גם לשאול בוואטסאפ בכל רגע: "סיכום", "תקינות", "כמה לידים אתמול" - או לבחור מהתפריט של נועם.</p>
          </div>
        );
      })()}

      {h && (
        <>
          {n && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Tile label="לידים אתמול" value={n.yesterday.leads} sub={`יעד ${t?.leadsPerDay ?? ''}${n.yesterday.crmLeads != null ? ` · מטא ${n.yesterday.metaLeads}` : ''}`} tone={leadTone(n.yesterday.leads)} />
              <Tile label="עלות לליד אתמול" value={m(n.yesterday.cpl)} sub={`הוצאה ${m(n.yesterday.spend)}`} tone={cplTone(n.yesterday.cpl)} />
              <Tile label="לידים היום עד עכשיו" value={n.today.leads} sub={`הוצאה ${m(n.today.spend)}`} />
              <Tile label="ממוצע 7 ימים" value={`${n.week.perDay}/יום`} sub={`${m(n.week.cpl)} לליד`} tone={leadTone(n.week.perDay)} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-bold">{h.summary.fail ? `🔴 ${h.summary.fail} תקלות` : h.summary.warn ? '🟡 אין תקלות, יש מה לבדוק' : '🟢 הכל תקין'}</span>
            <span className="text-xs text-gray-500">{h.summary.warn} לבדוק · {h.summary.ok} תקין · {h.summary.skip} לא רלוונטי</span>
            <label className="mr-auto text-xs flex items-center gap-1 text-gray-600"><input type="checkbox" checked={onlyProblems} onChange={e => setOnlyProblems(e.target.checked)} /> רק מה שדורש תשומת לב</label>
          </div>

          {Object.entries(areas).map(([area, areaTitle]) => {
            const list = checks.filter(c => c.area === area).map(c => ({ ...c, r: resultOf(c.id) || { status: 'skip', findings: [] } }))
              .filter(c => !onlyProblems || ['fail', 'warn'].includes(c.r.status));
            if (!list.length) return null;
            return (
              <div key={area} className="space-y-1.5">
                <div className="text-xs font-bold text-gray-500">{areaTitle}</div>
                {list.map(c => {
                  const isOpen = open[c.id] ?? ['fail', 'warn'].includes(c.r.status);
                  const shown = onlyProblems ? c.r.findings.map((f: any, i: number) => ({ f, i })).filter((x: any) => ['fail', 'warn'].includes(x.f.status)) : c.r.findings.map((f: any, i: number) => ({ f, i }));
                  return (
                    <div key={c.id} className={`rounded-xl border ${BOX[c.r.status]}`}>
                      <button onClick={() => setOpen(o => ({ ...o, [c.id]: !isOpen }))} className="w-full flex items-center gap-2 p-2.5 text-right">
                        <span>{ICON[c.r.status]}</span>
                        <span className="flex-1 text-sm font-bold text-gray-800">{c.title}</span>
                        <span className="text-[11px] text-gray-500">{LABEL[c.r.status]}{c.r.findings.length > 1 ? ` · ${c.r.findings.length}` : ''}</span>
                        {isOpen ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronLeft className="w-4 h-4 text-gray-400" />}
                      </button>
                      {isOpen && (
                        <div className="px-3 pb-3 space-y-1.5">
                          {shown.map(({ f, i }: any) => {
                            const key = `${c.id}:${i}`;
                            const st = h.fixes?.[key];
                            return (
                              <div key={i} className="text-sm bg-white/70 rounded-lg p-2 border border-gray-100">
                                <div>{ICON[f.status]} {f.target?.name && <b>{f.target.name}: </b>}{f.text}</div>
                                {f.fix && (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                    {st?.state === 'done' ? <span className="text-xs text-green-700">✔️ בוצע ({st.by})</span> : (
                                      <button onClick={() => fix(c.id, i, f.fix)} disabled={fixing === key} className="text-xs font-bold bg-[#075E54] text-white rounded px-2.5 py-1 disabled:opacity-50">
                                        {fixing === key ? 'מבצע…' : f.fix.label}
                                      </button>
                                    )}
                                    {st?.state === 'failed' && !fixMsg[key] && <span className="text-xs text-red-700">❌ {st.error}</span>}
                                    {fixMsg[key] && <span className="text-xs">{fixMsg[key]}</span>}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {!shown.length && <p className="text-xs text-gray-500">{c.r.status === 'skip' ? 'לא נבדק / לא רלוונטי.' : 'תקין.'}</p>}
                          <button onClick={() => setWhy(w => ({ ...w, [c.id]: !w[c.id] }))} className="text-xs text-blue-700 hover:underline">{why[c.id] ? 'הסתר' : '❓ מה זה ולמה זה חשוב'}</button>
                          {why[c.id] && <p className="text-xs text-gray-600 bg-white rounded p-2">{c.why}</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {onlyProblems && !h.summary.fail && !h.summary.warn && <p className="text-sm text-gray-600">אין מה לטפל. לראות את כל {checks.length} הבדיקות - לבטל את הסימון "רק מה שדורש תשומת לב".</p>}
        </>
      )}
      {!h && !busy && <p className="text-sm text-gray-600">עוד לא רצה בדיקה. לוחצים "בדוק עכשיו" - מחר בבוקר היא תרוץ לבד.</p>}
    </div>
  );
}
