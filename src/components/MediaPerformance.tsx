// 🖼️ Leads per picture / video in the analyst's period, and a past winner into today's ad
// (Haim, 2026-12-13). Data: GET /api/analyst/media (server/mediaPerf.ts); attach: POST /api/analyst/media/attach.
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

const ils = (n: any) => (n == null ? '—' : `₪${Number(n).toLocaleString('he-IL')}`);
const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const heDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const STATUS_HE: Record<string, string> = { ACTIVE: 'פעילה', PAUSED: 'מושהית', CAMPAIGN_PAUSED: 'קמפיין מושהה', ADSET_PAUSED: 'סט מושהה', ARCHIVED: 'בארכיון', WITH_ISSUES: 'בעיה', DISAPPROVED: 'נדחתה', PENDING_REVIEW: 'בבדיקה', IN_PROCESS: 'בעיבוד' };

export type MediaPerfData = { accountId?: string; since: string; until: string; avgCplIls: number | null; totalLeads: number; items: any[]; breakdownMissing?: boolean };

export const fbVideoLink = (it: any) => it.url || (it.id ? `https://www.facebook.com/${it.id}` : null);
export const adsManagerLink = (accountId: string | undefined, adId: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/ads?${accountId ? `act=${accountId}&` : ''}selected_ad_ids=${adId}`;

// ▶️ watch a video in place: Meta's playable file, else the ad's own preview; links always shown
export function VideoWatch({ video, adIds, accountId, onClose }: { video: any; adIds: string[]; accountId?: string; onClose: () => void }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    fetch(`/api/analyst/video/${video.id}?adIds=${adIds.slice(0, 5).join(',')}`).then(r => r.json()).then(setD).catch(() => setD({ success: false, error: 'החיבור נקטע' }));
  }, [video.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const link = d?.url || fbVideoLink(video);
  const title = d?.title || video.name || video.title;
  const created = d?.created || video.created;
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3" onClick={onClose}>
      <div dir="rtl" className="bg-white rounded-xl p-3 w-full max-w-md space-y-2 text-sm" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-start gap-2">
          <div className="min-w-0">
            <b className="block truncate">🎬 {title || `סרטון ${video.id}`}</b>
            <span className="text-xs text-gray-500">{[d?.lengthSec || video.lengthSec ? `${d?.lengthSec || video.lengthSec} שניות` : '', created ? `הועלה ב-${new Date(created).toLocaleDateString('he-IL')}` : '', `מזהה ${video.id}`].filter(Boolean).join(' · ')}</span>
          </div>
          <button onClick={onClose} className="text-gray-500 text-lg leading-none">✕</button>
        </div>
        {!d && <p className="text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען את הסרטון ממטא…</p>}
        {d?.source && <video src={d.source} poster={d.poster || video.thumb || undefined} controls autoPlay playsInline className="w-full max-h-[70vh] rounded bg-black" />}
        {d && !d.source && d.previewSrc && (
          <>
            <p className="text-xs text-gray-500">מטא לא נותנת את קובץ הסרטון - זו תצוגה מקדימה של המודעה עם הסרטון:</p>
            <iframe src={d.previewSrc} className="w-full h-[70vh] rounded border" scrolling="yes" />
          </>
        )}
        {d && !d.source && !d.previewSrc && <p className="text-xs text-amber-700">אי אפשר לנגן כאן ({d.error || 'מטא לא נתנה'}). אפשר לפתוח בקישורים:</p>}
        <div className="flex flex-wrap gap-3 text-xs">
          {link && <a href={link} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">🔗 הסרטון בפייסבוק</a>}
          {adIds.slice(0, 3).map((a, i) => <a key={a} href={adsManagerLink(accountId, a)} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">📊 המודעה במנהל המודעות{adIds.length > 1 ? ` ${i + 1}` : ''}</a>)}
        </div>
      </div>
    </div>
  );
}

export function useMediaPerf(day: string | undefined, campaignId?: string, enabled = true) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<MediaPerfData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const until = day || new Date().toISOString().slice(0, 10);
  const since = shift(until, -(days - 1));
  const load = async (fresh = false) => {
    setLoading(true); setError('');
    const q = new URLSearchParams({ since, until, ...(campaignId ? { campaignId } : {}), ...(fresh ? { fresh: '1' } : {}) });
    const d = await fetch(`/api/analyst/media?${q}`).then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
    setLoading(false);
    if (d?.success) setData(d); else setError(d?.error || 'שגיאה');
  };
  useEffect(() => { if (enabled) load(); }, [since, until, campaignId, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  // per ad + media: the numbers of that media inside that ad (for the ad cards in "פרטים")
  const byAd = useMemo(() => {
    const m = new Map<string, any>();
    for (const it of data?.items || []) for (const a of it.ads) m.set(`${a.id}|${it.key}`, { ...a, cplIls: a.leads ? Math.round(a.spendIls / a.leads) : null, winner: it.winner });
    return m;
  }, [data]);
  return { days, setDays, data, loading, error, load, byAd, since, until };
}

export default function MediaPerformance({ perf, todaysAds, onChanged }: {
  perf: ReturnType<typeof useMediaPerf>;
  todaysAds: { id: string; name: string; campaignName: string; kind: string; media: any[] }[];
  onChanged?: () => void;
}) {
  const { days, setDays, data, loading, error, load, since, until } = perf;
  const [filter, setFilter] = useState<'all' | 'today' | 'winners' | 'past'>('all');
  const [attachFor, setAttachFor] = useState<string | null>(null);
  const [adId, setAdId] = useState('');
  const [mode, setMode] = useState<string>('');
  const [replaceId, setReplaceId] = useState('');
  // what can be done in the chosen ad (add / replace / drop the placement rules / new ad) — asked from the server
  const [opts, setOpts] = useState<any>(null);
  const attachItem = (data?.items || []).find((x: any) => x.key === attachFor);
  useEffect(() => {
    setOpts(null); setMode(''); setReplaceId('');
    if (!attachFor || !adId || !attachItem) return;
    fetch(`/api/analyst/media/attach-options?adId=${adId}&type=${attachItem.type}`).then(r => r.json()).then(d => {
      setOpts(d);
      if (d?.success) { setMode(d.options?.[0]?.id || ''); setReplaceId(d.current?.[0]?.id || d.current?.[0]?.hash || ''); }
    }).catch(() => setOpts({ success: false, error: 'החיבור נקטע' }));
  }, [attachFor, adId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [watch, setWatch] = useState<any>(null);

  const items = (data?.items || []).filter(it => filter === 'all' ? true : filter === 'today' ? it.activeAds > 0 : filter === 'winners' ? it.winner : it.activeAds === 0);
  const hasMedia = (ad: any, it: any) => (ad.media || []).some((m: any) => (it.type === 'image' ? m.hash === it.hash : m.id === it.id));

  const attach = async (it: any) => {
    const ad = todaysAds.find(a => a.id === adId);
    if (!ad) return;
    const opt = opts?.options?.find((o: any) => o.id === mode);
    if (!opt) return;
    if (!window.confirm(`לצרף את ה${it.type === 'video' ? 'סרטון' : 'תמונה'} למודעה "${ad.name}"?\n${opt.label}\n${opt.why || ''}`)) return;
    setBusy(true);
    const d = await fetch('/api/analyst/media/attach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adId, mode, replaceId: mode === 'replace' ? replaceId : undefined, media: { type: it.type, hash: it.hash, id: it.id } }) }).then(r => r.json()).catch(() => ({ success: false, error: 'החיבור נקטע' }));
    setBusy(false);
    const DONE: Record<string, string> = {
      add: `✅ נוסף למודעה "${d.adName}" - מטא תבחר מתי להציג.`,
      replace: `✅ הוחלף במודעה "${d.adName}".`,
      drop_rules: `✅ נוסף למודעה "${d.adName}" וההתאמה לפי מיקום בוטלה - מטא בוחרת מה להציג.`,
      new_ad: `✅ נוצרה מודעה חדשה מושהית ליד "${d.adName}". מפעילים אותה ב"סטים ומודעות".`,
    };
    setResults(r => ({ ...r, [it.key]: d.success
      ? { ok: true, text: `${DONE[d.how] || '✅ בוצע.'} המודעה חוזרת לבדיקה של מטא לזמן קצר. אפשר לבטל ב"שינויים".` }
      : { ok: false, text: `❌ ${d.error || 'לא בוצע'}` } }));
    if (d.success) { setAttachFor(null); onChanged?.(); }
  };

  return (
    <div className="space-y-3 text-sm">
      {watch && <VideoWatch video={watch} adIds={watch.ads.map((a: any) => a.id)} accountId={data?.accountId} onClose={() => setWatch(null)} />}
      <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2">
        <p className="text-xs text-gray-600">כמה לידים הביאה כל תמונה וכל סרטון, לפי מטא. במודעה גמישה מטא מפרקת את התוצאות לכל מדיה; במודעה של תמונה / סרטון יחיד התוצאות שלה הן של המדיה; בקרוסלה אי אפשר לפרק.</p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-gray-500">תקופה:</span>
          {[7, 30, 60, 90].map(n => (
            <button key={n} onClick={() => setDays(n)} className={`rounded-full px-2.5 py-1 border ${days === n ? 'bg-[#075E54] text-white border-[#075E54]' : 'bg-white border-gray-200'}`}>{n} יום{n === 30 ? ' (תקופת הניתוח)' : ''}</button>
          ))}
          <span className="text-gray-400">{heDay(since)}–{heDay(until)}</span>
          <button onClick={() => load(true)} disabled={loading} className="mr-auto text-blue-700 flex items-center gap-1 disabled:opacity-50"><RefreshCw className="w-3.5 h-3.5" /> רענן</button>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {([['all', 'הכל'], ['today', '📌 במודעות של היום'], ['winners', '🏆 מנצחות'], ['past', '🕰️ לא רצות היום']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-2.5 py-1 border ${filter === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white border-gray-200'}`}>{l}</button>
          ))}
        </div>
      </div>

      {loading && <p className="text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> קורא ממטא את התוצאות לכל מדיה…</p>}
      {error && <p className="text-red-700 text-xs">{error}</p>}
      {(data as any)?.throttled && <p className="text-amber-700 text-xs">{(data as any).throttled} מוצגים הנתונים השמורים מ-{new Date((data as any).savedAt).toLocaleString('he-IL')}.</p>}
      {(data as any)?.savedAt && !(data as any)?.throttled && <p className="text-gray-400 text-[11px]">נכון ל-{new Date((data as any).savedAt).toLocaleString('he-IL')} (נשמר עד 3 שעות - "רענן" קורא שוב ממטא)</p>}
      {data && !loading && (
        <p className="text-xs text-gray-600">
          {data.items.length} תמונות וסרטונים רצו בתקופה · {data.totalLeads} לידים שאפשר לשייך למדיה · ממוצע {ils(data.avgCplIls)} לליד.
          {' '}🏆 = לפחות 3 לידים ועלות לליד לא יקרה מהממוצע.
          {data.breakdownMissing && <span className="text-amber-700"> מטא לא החזירה פירוק לפי מדיה בחלק מהמודעות הגמישות.</span>}
          {(data as any).unmatchedSamples?.length > 0 && (
            <details className="text-amber-700 mt-1"><summary>חלק מהפירוק של מטא לא הותאם לתמונה / סרטון ("לא ידוע") - פרטים לבדיקה</summary>
              <pre dir="ltr" className="text-[10px] whitespace-pre-wrap bg-amber-50 p-1 rounded">{JSON.stringify((data as any).unmatchedSamples, null, 1)}</pre></details>
          )}
        </p>
      )}
      {data && !loading && !items.length && <p className="text-gray-500 text-xs">אין מדיה שמתאימה לסינון.</p>}

      <div className="space-y-2">
        {items.map(it => {
          const targets = todaysAds.filter(a => a.kind !== 'carousel' && !hasMedia(a, it));
          return (
            <div key={it.key} className={`border rounded-lg p-2 ${it.winner ? 'border-amber-300 bg-amber-50/40' : 'border-gray-200'}`}>
              <div className="flex gap-3">
                <a href={it.type === 'video' ? undefined : (it.url || undefined)} target="_blank" rel="noreferrer" onClick={it.type === 'video' ? (e => { e.preventDefault(); setWatch(it); }) : undefined} className="relative shrink-0 w-20 h-20 rounded overflow-hidden bg-gray-100 border border-gray-200 cursor-pointer" title={it.type === 'video' ? 'לצפות בסרטון' : 'לפתוח בגודל מלא'}>
                  {it.thumb ? <img src={it.thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-2xl">{it.type === 'video' ? '🎬' : '🖼️'}</div>}
                  <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 text-[10px]">{it.type === 'video' ? `🎬${it.lengthSec ? ` ${it.lengthSec}ש׳` : ''}` : '🖼️'}</span>
                  {it.type === 'video' && <span className="absolute inset-0 flex items-center justify-center"><span className="bg-black/50 text-white rounded-full w-8 h-8 flex items-center justify-center">▶</span></span>}
                  {it.aspect && <span className={`absolute bottom-1 left-1 rounded px-1 text-[10px] ${it.aspect === '9:16' ? 'bg-green-600 text-white' : 'bg-white/80 text-gray-800'}`}>{it.aspect}</span>}
                </a>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-3 flex-wrap">
                    {it.onlyShared
                      ? <span className="text-gray-500 text-xs">{it.ads.some((a: any) => a.unmatched) ? 'לידים: לא ידוע - מטא פיצלה את התוצאות לפי מדיה בלי מזהה שאפשר להתאים לקובץ הזה (זה לא אפס)' : 'רק בקרוסלה - אין פירוק לפי מדיה'}</span>
                      : <>
                          <span className="text-lg font-bold">{it.leads} <span className="text-xs font-normal text-gray-500">לידים</span></span>
                          <span className="font-bold">{ils(it.cplIls)} <span className="text-xs font-normal text-gray-500">לליד</span></span>
                          <span className="text-xs text-gray-500">הוצאה {ils(it.spendIls)}{it.ctr != null ? ` · CTR ${it.ctr}%` : ''}</span>
                        </>}
                    {it.winner && <span className="text-xs bg-amber-400 text-white rounded-full px-2">🏆 מנצחת</span>}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate" title={it.name}>{it.type === 'video' ? 'סרטון' : 'תמונה'}{it.lengthSec ? ` · ${it.lengthSec} שניות` : ''}{it.width ? ` · ${it.width}×${it.height}` : ''}{it.name ? ` · ${it.name}` : ''}{it.created ? ` · הועלה ${new Date(it.created).toLocaleDateString('he-IL')}` : ''}</div>
                  <div className="text-[11px] flex flex-wrap gap-x-3">
                    {it.type === 'video' && <button onClick={() => setWatch(it)} className="text-blue-700 hover:underline">▶️ צפה</button>}
                    {it.type === 'video' && fbVideoLink(it) && <a href={fbVideoLink(it)} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">🔗 בפייסבוק</a>}
                    {it.type === 'image' && it.url && <a href={it.url} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">🔗 התמונה</a>}
                    {it.ads[0] && <a href={adsManagerLink(data?.accountId, it.ads[0].id)} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">📊 במנהל המודעות</a>}
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {it.ads.slice(0, 4).map((a: any) => (
                      <div key={a.id} className="text-[11px] text-gray-600 truncate">
                        <span className={`inline-block rounded px-1 ml-1 ${a.status === 'ACTIVE' ? 'bg-green-100 text-green-800' : 'bg-gray-100'}`}>{STATUS_HE[a.status] || a.status}</span>
                        <a href={adsManagerLink(data?.accountId, a.id)} target="_blank" rel="noreferrer" className="hover:underline">{a.name}</a>{a.campaignName ? ` · ${a.campaignName}` : ''}{!a.shared && (a.leads || a.spendIls) ? ` — ${a.leads} לידים, ${ils(a.spendIls)}` : ''}
                      </div>
                    ))}
                    {it.ads.length > 4 && <div className="text-[11px] text-gray-400">ועוד {it.ads.length - 4} מודעות</div>}
                  </div>
                </div>
              </div>

              {results[it.key] && <p className={`mt-2 text-xs ${results[it.key].ok ? 'text-green-800' : 'text-red-700'}`}>{results[it.key].text}</p>}
              {attachFor !== it.key
                ? <button onClick={() => { setAttachFor(it.key); setAdId(targets[0]?.id || ''); }} className="mt-2 text-xs font-bold text-[#075E54] hover:underline">➕ צרף למודעה של היום</button>
                : (
                  <div className="mt-2 bg-white border border-gray-200 rounded-lg p-2 space-y-2 text-xs">
                    {!targets.length
                      ? <p className="text-gray-500">אין מודעה פעילה שאפשר לצרף אליה (קרוסלות לא נכללות, וגם מודעות שהמדיה כבר בהן).</p>
                      : <>
                          <label className="block">לאיזו מודעה שרצה היום?
                            <select value={adId} onChange={e => setAdId(e.target.value)} className="mt-1 w-full border border-gray-300 rounded p-1.5">
                              {targets.map(a => <option key={a.id} value={a.id}>{a.name} · {a.campaignName} ({a.kind === 'flexible' ? 'גמישה' : a.kind === 'video' ? 'סרטון יחיד' : 'תמונה יחידה'})</option>)}
                            </select>
                          </label>
                          {!opts && <p className="text-gray-500 flex items-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> בודק מה אפשר לעשות במודעה הזו…</p>}
                          {opts && !opts.success && <p className="text-red-700">{opts.error}</p>}
                          {opts?.success && (
                            <div className="space-y-1.5">
                              {opts.note && <p className="text-amber-700">{opts.note}</p>}
                              {opts.blocked && <p className="text-red-700">{opts.blocked}</p>}
                              {(opts.options || []).map((o: any) => (
                                <label key={o.id} className="flex items-start gap-1.5"><input type="radio" checked={mode === o.id} onChange={() => setMode(o.id)} className="mt-0.5" /> <span><b>{o.label}</b>{o.why ? ` - ${o.why}` : ''}</span></label>
                              ))}
                              {mode === 'replace' && opts.kind === 'flexible' && opts.current?.length > 0 && (
                                <div>
                                  <p className="text-gray-600 mb-1">איזה {it.type === 'video' ? 'סרטון' : 'תמונה'} להוציא מהמודעה?</p>
                                  <div className="flex flex-wrap gap-2">
                                    {opts.current.map((c: any) => {
                                      const cid = c.id || c.hash;
                                      const p = perf.byAd.get(`${adId}|${c.type === 'video' ? `vid:${c.id}` : `img:${c.hash}`}`);
                                      return (
                                        <button key={cid} type="button" onClick={() => setReplaceId(cid)} className={`w-16 text-center rounded border-2 p-0.5 ${replaceId === cid ? 'border-red-500' : 'border-transparent'}`}>
                                          <div className="w-full aspect-square rounded overflow-hidden bg-gray-100">{c.thumb ? <img src={c.thumb} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center">{c.type === 'video' ? '🎬' : '🖼️'}</div>}</div>
                                          <div className="text-[10px] text-gray-600">{p && !p.shared ? `${p.leads} לידים` : c.lengthSec ? `${c.lengthSec}ש׳` : ''}</div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex gap-2">
                            <button onClick={() => attach(it)} disabled={busy || !adId || !opts?.success || !mode} className="bg-[#075E54] text-white font-bold rounded px-3 py-1.5 disabled:opacity-50 flex items-center gap-1">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} ✅ צרף</button>
                            <button onClick={() => setAttachFor(null)} className="text-gray-600">ביטול</button>
                          </div>
                        </>}
                  </div>
                )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
