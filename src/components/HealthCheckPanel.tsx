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
  const [onlyProblems, setOnlyProblems] = useState(true); // true = the ✔ list folded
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
  const run = async () => { setBusy(true); apply(await post('/api/health-check/run')); setBusy(false); };
  // a run stored by the older version has no "now" values (every row showed "—") → check again once, by itself
  useEffect(() => {
    fetch('/api/health-check/latest').then(r => r.json())
      .then(d => { apply(d); if (d?.latest && (d.latest.v || 0) < 3) run(); })
      .catch(() => setErr('שגיאת רשת')).finally(() => setLoading(false));
  }, []);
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
    if (!confirm('לשלוח עכשיו את הודעת הסיכום בוואטסאפ? היא תישלח למי שנבחר לקבל אותה, ואם לא נבחר אף אחד - לכל המורשים.')) return;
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

  if (loading) return <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען את בדיקת התקינות…</p>;
  const h = data?.latest;
  const checks: any[] = data?.checks || [];
  const t = data?.targets || h?.targets;
  const sym = (t?.currency || h?.numbers?.targetCurrency) === 'ILS' ? '₪' : '$';
  const m = (v: any) => (v == null ? '—' : `${sym}${Math.round(Number(v) * 100) / 100}`);
  const n = h?.numbers;
  const rows = checks.map(c => ({ ...c, r: h?.checks?.find((x: any) => x.id === c.id) || { status: 'skip', findings: [] } }));
  const order: Record<string, number> = { fail: 0, warn: 1, info: 2, ok: 3, skip: 4 };
  const problems = rows.filter(c => c.r.status === 'fail' || c.r.status === 'warn').sort((a, b) => order[a.r.status] - order[b.r.status]);
  const good = rows.filter(c => c.r.status === 'ok' || c.r.status === 'info');
  const ago = (s?: string) => { if (!s) return ''; const min = Math.round((Date.now() - new Date(s).getTime()) / 60000); return min < 60 ? `לפני ${min} דק׳` : min < 1440 ? `לפני ${Math.round(min / 60)} שע׳` : when(s); };
  const leadTone = (v: number) => (!t ? '' : v >= t.leadsPerDay * 0.8 ? 'text-green-700' : v >= t.leadsPerDay * 0.5 ? 'text-amber-700' : 'text-red-700');
  const cplTone = (v: number | null) => (v == null || !t ? '' : v <= t.cplMax ? 'text-green-700' : v <= t.cplMax * 1.3 ? 'text-amber-700' : 'text-red-700');
  const Num = ({ label, v, cls, sub }: { label: string; v: React.ReactNode; cls?: string; sub?: string }) => (
    <div className="text-center"><div className={`text-2xl font-black ${cls || 'text-gray-800'}`}>{v}</div><div className="text-[11px] text-gray-500 leading-tight">{label}{sub ? <><br />{sub}</> : null}</div></div>
  );

  return (
    <div className="rounded-xl border-2 border-gray-200 overflow-hidden">
      {/* the verdict */}
      <div className={`flex items-center gap-3 p-3 ${!h ? 'bg-gray-50' : h.summary.fail ? 'bg-red-600 text-white' : h.summary.warn ? 'bg-amber-400 text-gray-900' : 'bg-green-600 text-white'}`}>
        <span className="text-2xl">{!h ? '🩺' : h.summary.fail ? '✖' : h.summary.warn ? '!' : '✔'}</span>
        <div className="flex-1">
          <div className="font-black text-lg leading-tight">{!h ? 'בדיקת תקינות' : h.summary.fail ? `${h.summary.fail} תקלות בקמפיין` : h.summary.warn ? `תקין · ${h.summary.warn} לבדוק` : 'הקמפיין תקין'}</div>
          <div className="text-xs opacity-80">{h ? `נבדק ${ago(h.createdAt || h.at)} · ${good.length} מתוך ${good.length + problems.length} בדיקות תקינות` : 'עוד לא רצה בדיקה'}</div>
        </div>
        <button onClick={run} disabled={busy} className="bg-white/90 text-gray-800 text-xs font-bold rounded-lg px-3 py-2 flex items-center gap-1 disabled:opacity-50 whitespace-nowrap">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} בדוק עכשיו
        </button>
      </div>
      <div className="p-3 space-y-3">
        {busy && <p className="text-xs text-gray-600">בודק את החשבון, הטפסים, הקהלים וה-CRM… עד חצי דקה.</p>}
        {err && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-2">{err}</p>}

        {n && (
          <div className="grid grid-cols-4 gap-1 border-b border-gray-100 pb-3">
            <Num label="לידים אתמול" v={n.yesterday.leads} cls={leadTone(n.yesterday.leads)} sub={`יעד ${t?.leadsPerDay}`} />
            <Num label="לליד אתמול" v={m(n.yesterday.cpl)} cls={cplTone(n.yesterday.cpl)} sub={`יעד ${m(t?.cplMin)}-${m(t?.cplMax)}`} />
            <Num label="היום עד עכשיו" v={n.today.leads} sub="לידים" />
            <Num label="ממוצע שבוע" v={n.week.perDay} cls={leadTone(n.week.perDay)} sub={`${m(n.week.cpl)} לליד`} />
          </div>
        )}

        {/* what needs attention: now → wanted → do it / how */}
        {problems.map(c => (
          <div key={c.id} className={`rounded-lg border-r-4 ${c.r.status === 'fail' ? 'border-red-600 bg-red-50' : 'border-amber-400 bg-amber-50'} p-2.5`}>
            <div className="flex items-center gap-2">
              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-sm font-black text-white ${c.r.status === 'fail' ? 'bg-red-600' : 'bg-amber-500'}`}>{c.r.status === 'fail' ? '✖' : '!'}</span>
              <b className="flex-1 text-sm text-gray-900">{c.title}</b>
              <button onClick={() => setWhy(w => ({ ...w, [c.id]: !w[c.id] }))} className="text-[11px] text-gray-500 hover:underline">❓</button>
            </div>
            {why[c.id] && <p className="text-xs text-gray-600 mt-1 mr-8">{c.why}</p>}
            <div className="mt-1.5 mr-8 space-y-1.5">
              {c.r.findings.map((f: any, i: number) => ({ f, i })).filter((x: any) => x.f.status === 'fail' || x.f.status === 'warn').map(({ f, i }: any) => {
                const key = `${c.id}:${i}`;
                const st = h.fixes?.[key];
                return (
                  <div key={i} className="text-sm">
                    {f.target?.name && <div className="text-[11px] text-gray-500">{f.target.name}</div>}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-gray-500">עכשיו</span>
                      <span className="font-bold bg-white border border-gray-300 rounded px-1.5">{f.now || (f.text ? String(f.text).slice(0, 80) : '—')}</span>
                      <span className="text-gray-400">←</span>
                      <span className="text-[11px] text-gray-500">רצוי</span>
                      <span className="font-bold bg-white border border-green-400 text-green-800 rounded px-1.5">{c.want}</span>
                    </div>
                    {f.recovered && <div className="mt-1 text-xs font-bold text-green-800 bg-green-100 border border-green-300 rounded px-2 py-0.5 inline-block">✔ {f.recovered}</div>}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {f.fix ? (st?.state === 'done' ? <span className="text-xs text-green-700 font-bold">✔ בוצע</span> : (
                        <button onClick={() => fix(c.id, i, f.fix)} disabled={fixing === key} className="text-xs font-bold bg-gray-900 text-white rounded px-2.5 py-1 disabled:opacity-50">{fixing === key ? 'מבצע…' : `בצע: ${f.fix.label.replace(/^✅\s*/, '')}`}</button>
                      )) : null}
                      <button onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))} className="text-xs text-gray-700 underline">{f.fix ? 'או לבד' : '🛠️ איך לתקן'}</button>
                      {(f.links || []).slice(0, 2).map((l: any) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-700 bg-white border border-blue-300 rounded px-2 py-0.5 hover:bg-blue-50">↗ {l.label}</a>)}
                      {st?.state === 'failed' && !fixMsg[key] && <span className="text-xs text-red-700">✖ {st.error}</span>}
                      {fixMsg[key] && <span className="text-xs">{fixMsg[key]}</span>}
                    </div>
                    {open[key] && <div className="mt-1 text-xs bg-white rounded p-2 border border-gray-200 space-y-1"><div>🛠️ {c.howTo}</div>{(f.links || []).length > 0 && <div className="flex flex-wrap gap-2">{f.links.map((l: any) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="text-blue-700 font-bold hover:underline">↗ {l.label}</a>)}</div>}<div className="text-gray-500">{f.text}</div></div>}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* the rest: one line of ✔ chips */}
        {h && good.length > 0 && (
          <div>
            <button onClick={() => setOnlyProblems(v => !v)} className="text-xs text-gray-600 flex items-center gap-1">{onlyProblems ? <ChevronLeft className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} ✔ {good.length} בדיקות תקינות</button>
            {!onlyProblems && (
              <div className="mt-1.5 grid sm:grid-cols-2 gap-1">
                {good.map(c => {
                  const f = c.r.findings.find((x: any) => x.now) || c.r.findings[0];
                  return (
                    <div key={c.id} title={c.why} className="flex items-center gap-1.5 text-xs bg-gray-50 rounded px-2 py-1">
                      <span className="text-green-700 font-black">✔</span><span className="flex-1 truncate">{c.title}</span>
                      {f?.now && <span className="text-gray-500 truncate max-w-[40%]">{f.now}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* settings: targets + the morning message */}
        <div className="border-t border-gray-100 pt-2">
          <button onClick={() => setOpen(o => ({ ...o, _settings: !o._settings }))} className="text-xs text-gray-600 flex items-center gap-1">{open._settings ? <ChevronDown className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />} ⚙️ יעדים והודעת הבוקר בוואטסאפ</button>
          {open._settings && (
            <div className="mt-2 space-y-3 text-sm">
              {!editT ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span>🎯 {t?.leadsPerDay ?? 10} לידים ביום · {m(t?.cplMin ?? 3)}-{m(t?.cplMax ?? 5)} לליד</span>
                  <button onClick={() => setEditT({ ...(t || { leadsPerDay: 10, cplMin: 3, cplMax: 5, currency: 'USD' }) })} className="text-xs text-blue-700 hover:underline">לשנות</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs">לידים ביום<input type="number" min={1} value={editT.leadsPerDay} onChange={e => setEditT({ ...editT, leadsPerDay: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
                  <label className="text-xs">לליד מ-<input type="number" step="0.5" min={0} value={editT.cplMin} onChange={e => setEditT({ ...editT, cplMin: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
                  <label className="text-xs">עד<input type="number" step="0.5" min={0} value={editT.cplMax} onChange={e => setEditT({ ...editT, cplMax: e.target.value })} className="block w-20 border rounded px-2 py-1" /></label>
                  <label className="text-xs">מטבע<select value={editT.currency} onChange={e => setEditT({ ...editT, currency: e.target.value })} className="block border rounded px-2 py-1"><option value="USD">$</option><option value="ILS">₪</option></select></label>
                  <button onClick={saveTargets} className="bg-gray-900 text-white text-xs font-bold rounded px-3 py-1.5">שמור</button>
                  <button onClick={() => setEditT(null)} className="text-xs text-gray-600">ביטול</button>
                </div>
              )}
              {(() => {
                const r = data?.report || { summary: true, health: 'always' };
                return (
                  <div className="space-y-2">
                    <div className={`text-xs rounded-lg p-2 ${data?.autoSend?.on && data.autoSend.to.length ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
                      {data?.autoSend?.on && data.autoSend.to.length ? `📨 השליחה האוטומטית פעילה: כל בוקר ~06:45 ל-${data.autoSend.to.length} אנשים.` : '🔕 השליחה האוטומטית כבויה.'} הפעלה, כיבוי ולמי לשלוח: ⚙️ בראש "📣 ממומן".
                    </div>
                    <div className="text-xs text-gray-500">מה כולל הסיכום:</div>
                    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={r.summary} onChange={e => saveReport({ ...r, summary: e.target.checked })} /> 📅 סיכום אתמול · השבוע עד כה · החודש עד כה</label>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span>🩺 התקינות:</span>
                      {[['always', 'תמיד'], ['problems', 'רק כשיש בעיה'], ['never', 'לא']].map(([v, l]) => (
                        <button key={v} onClick={() => saveReport({ ...r, health: v })} className={`rounded-full px-2.5 py-0.5 border ${r.health === v ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300'}`}>{l}</button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <button onClick={showPreview} disabled={!!repBusy} className="text-blue-700 hover:underline">{repBusy === 'preview' ? 'מכין…' : '👁️ תצוגה מקדימה'}</button>
                      <button onClick={sendNow} disabled={!!repBusy} className="text-blue-700 hover:underline">{repBusy === 'send' ? 'שולח…' : '📲 שלח עכשיו'}</button>
                      {repMsg && <span>{repMsg}</span>}
                    </div>
                    {preview && <pre dir="rtl" className="whitespace-pre-wrap text-xs bg-[#e7ffdb] rounded-lg p-3 font-sans">{preview}</pre>}
                    <p className="text-[11px] text-gray-500">בוואטסאפ אפשר גם לכתוב בכל רגע: "סיכום", "תקינות", "כמה לידים אתמול".</p>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
