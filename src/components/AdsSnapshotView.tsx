// "📣 ממומן — צילום מצב" (Haim, 2026-11-19; moved here from WhastAppSystem): paid campaigns, step 1 - a READ-ONLY look at the
// business's Meta ad account, so the coming campaign builder starts from how campaigns are set up
// today (audience, placements, bids and budgets, value rules, lookalikes, lead forms).
// Data: GET /api/meta-ads/snapshot (server/metaAdsSnapshot.ts). Changes only by a confirmed tap (AudienceUse, AdMediaPanel, delete).
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Download, ChevronDown, ChevronLeft } from 'lucide-react';
import CampaignOptimizer from './CampaignOptimizer';
import NewCampaignBuilder from './NewCampaignBuilder';
import WaApprovers from './WaApprovers';
import MyVideos from './MyVideos';
import { useHealthCount } from './HealthCheckPanel';
import AnalystView from './AnalystView';
import { VideoWatch } from './MediaPerformance';
import LeadFormsPanel from './LeadFormsPanel';
import AdClicks from './AdClicks';
import AdMediaPanel from './AdMediaPanel';
import AudienceUse from './AudienceUse';
import AdsetPlacements from './AdsetPlacements';

type Part = { ok: boolean; data: any[]; error?: string; droppedFields?: string[] };
type Snapshot = {
  takenAt: string; accountId: string;
  account: { ok: boolean; data: any; error?: string };
  token: { permissions: string[]; canManageAds: boolean };
  campaigns: Part; adsets: Part; ads: Part; customAudiences: Part; savedAudiences: Part;
  valueRuleSets: Part; pixels: Part; leadForms: Part; insights: Part;
  counts: Record<string, number>;
};

type Tab = 'structure' | 'audiences' | 'rules' | 'forms' | 'account';

const STATUS_HE: Record<string, [string, string]> = {
  ACTIVE: ['פעיל', 'bg-green-100 text-green-800'],
  PAUSED: ['מושהה', 'bg-gray-100 text-gray-700'],
  CAMPAIGN_PAUSED: ['הקמפיין מושהה', 'bg-gray-100 text-gray-700'],
  ADSET_PAUSED: ['הסט מושהה', 'bg-gray-100 text-gray-700'],
  ARCHIVED: ['בארכיון', 'bg-gray-100 text-gray-500'],
  DELETED: ['נמחק', 'bg-red-50 text-red-600'],
  IN_PROCESS: ['בעיבוד', 'bg-sky-100 text-sky-800'],
  WITH_ISSUES: ['עם בעיות', 'bg-red-100 text-red-700'],
  DISAPPROVED: ['נדחה', 'bg-red-100 text-red-700'],
  PENDING_REVIEW: ['בבדיקה', 'bg-amber-100 text-amber-800'],
};
const OBJECTIVE_HE: Record<string, string> = {
  OUTCOME_LEADS: 'לידים', OUTCOME_SALES: 'מכירות', OUTCOME_TRAFFIC: 'תנועה', OUTCOME_ENGAGEMENT: 'מעורבות',
  OUTCOME_AWARENESS: 'מודעות', OUTCOME_APP_PROMOTION: 'אפליקציה', LEAD_GENERATION: 'לידים (ישן)', MESSAGES: 'הודעות (ישן)',
  CONVERSIONS: 'המרות (ישן)', LINK_CLICKS: 'קליקים (ישן)',
};
const GOAL_HE: Record<string, string> = {
  LEAD_GENERATION: 'לידים (טופס)', QUALITY_LEAD: 'לידים איכותיים', OFFSITE_CONVERSIONS: 'המרות באתר', CONVERSATIONS: 'שיחות',
  LINK_CLICKS: 'קליקים', LANDING_PAGE_VIEWS: 'צפיות בדף נחיתה', REACH: 'טווח הגעה', IMPRESSIONS: 'חשיפות', THRUPLAY: 'צפיות בסרטון',
  POST_ENGAGEMENT: 'מעורבות', VALUE: 'ערך', QUALITY_CALL: 'שיחות איכותיות', MESSAGING_PURCHASE_CONVERSION: 'רכישה בהודעות',
};
const BID_HE: Record<string, string> = {
  LOWEST_COST_WITHOUT_CAP: 'העלות הנמוכה ביותר (בלי תקרה)', LOWEST_COST_WITH_BID_CAP: 'תקרת הצעה (Bid cap)',
  COST_CAP: 'תקרת עלות (Cost cap)', LOWEST_COST_WITH_MIN_ROAS: 'ROAS מינימלי',
};
const POSITION_HE: Record<string, string> = {
  feed: 'פיד', story: 'סטורי', reels: 'רילס', facebook_reels: 'רילס', instream_video: 'וידאו בתוך תוכן', video_feeds: 'פיד וידאו',
  marketplace: 'מרקטפלייס', right_hand_column: 'עמודה ימנית', search: 'חיפוש', explore: 'אקספלור', explore_home: 'אקספלור (בית)',
  profile_feed: 'פיד פרופיל', profile_reels: 'רילס בפרופיל', ig_search: 'חיפוש', facebook_reels_overlay: 'שכבת רילס', notification: 'התראות',
};

function StatusChip({ s }: { s?: string }) {
  if (!s) return null;
  const [label, cls] = STATUS_HE[s] || [s, 'bg-gray-100 text-gray-700'];
  return <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${cls}`}>{label}</span>;
}

// What really runs (Haim, 2026-12-25 — "it says active, but it's paused"): Meta's effective_status of a campaign / ad set
// stays ACTIVE when every ad in it is paused, and an ad's IN_PROCESS / PENDING_REVIEW hides that it's switched off.
// So the switch (`status`) comes first, and a parent is "active" only when an ad in it really runs.
type State = { label: string; cls: string; live?: boolean; waiting?: boolean };
const GREY = 'bg-gray-200 text-gray-800', AMBER = 'bg-amber-100 text-amber-800', GREEN = 'bg-green-100 text-green-800';
const WAITING = ['IN_PROCESS', 'PENDING_REVIEW', 'PREAPPROVED'];
const isOff = (o: any) => o?.status === 'PAUSED';
const ended = (s: any) => !!s?.end_time && Date.parse(s.end_time) > 0 && Date.parse(s.end_time) < Date.now();
function adState(ad: any, set: any, camp: any): State {
  const e = String(ad.effective_status || '');
  const [label, cls] = STATUS_HE[e] || [e, 'bg-gray-100 text-gray-700'];
  if (['ARCHIVED', 'DELETED'].includes(e)) return { label, cls };
  if (e === 'DISAPPROVED') return { label: 'נדחתה על ידי מטא', cls };
  if (isOff(ad)) return { label: WAITING.includes(e) ? 'מושהית (מטא עוד מעבדת את השינוי)' : 'מושהית', cls: GREY };
  if (isOff(camp)) return { label: 'לא רצה - הקמפיין מושהה', cls: GREY };
  if (isOff(set)) return { label: 'לא רצה - הסט מושהה', cls: GREY };
  if (ended(set)) return { label: 'לא רצה - הסט הסתיים', cls: GREY };
  if (WAITING.includes(e)) return { label: 'מופעלת, מחכה לבדיקה של מטא', cls: AMBER, waiting: true };
  if (e === 'ACTIVE') return { label: 'פעילה', cls: GREEN, live: true };
  return { label, cls };
}
function groupState(o: any, ads: State[]): State {
  const e = String(o.effective_status || '');
  const [label, cls] = STATUS_HE[e] || [e, 'bg-gray-100 text-gray-700'];
  if (isOff(o)) return { label: 'מושהה', cls: GREY };
  if (e !== 'ACTIVE' || !ads.length || ads.some(a => a.live)) return { label, cls };
  if (ads.some(a => a.waiting)) return { label: 'מופעל, עוד לא רץ - מחכה לבדיקה של מטא', cls: AMBER };
  return { label: ads.every(a => a.label.startsWith('מושהית')) ? 'לא רץ - כל המודעות בו מושהות' : 'לא רץ - אין בו מודעה פעילה', cls: 'bg-red-100 text-red-700' };
}
const adsHe = (n: number) => (n === 1 ? 'מודעה אחת' : `${n} מודעות`);
function Chip({ s }: { s: State }) {
  return s.label ? <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${s.cls}`}>{s.label}</span> : null;
}

// Amounts in shekels (Haim, 2026-11-19 - "USD" in a Hebrew line read badly); the account's own
// currency in Hebrew words next to it. RATE = today's ILS per unit, set when the snapshot loads.
const CUR_HE: Record<string, string> = { USD: 'דולר', EUR: 'יורו', GBP: 'ליש"ט', ILS: 'ש"ח' };
let RATE: number | null = null;
const amount = (v: number, cur: string) => {
  const own = `${v.toLocaleString('he-IL', { maximumFractionDigits: 2 })} ${CUR_HE[cur] || cur}`;
  if (cur === 'ILS') return `₪${Math.round(v).toLocaleString('he-IL')}`;
  return RATE ? `₪${Math.round(v * RATE).toLocaleString('he-IL')} (${own})` : own;
};
const money = (minor: any, cur: string) => (minor == null || minor === '' ? '' : amount(Number(minor) / 100, cur));
const DEST_HE: Record<string, string> = {
  ON_AD: 'טופס לידים בתוך פייסבוק / אינסטגרם', WEBSITE: 'אתר', WHATSAPP: 'וואטסאפ', MESSENGER: "מסנג'ר",
  INSTAGRAM_DIRECT: 'הודעה באינסטגרם', PHONE_CALL: 'שיחת טלפון', ON_POST: 'הפוסט', ON_PAGE: 'הדף', UNDEFINED: '',
};
const PROMOTED_HE: Record<string, string> = { page_id: 'דף', pixel_id: 'פיקסל', custom_event_type: 'אירוע', lead_gen_form_id: 'טופס', application_id: 'אפליקציה', whatsapp_phone_number: 'מספר וואטסאפ' };
const promotedText = (o: any) =>
  Object.entries(o || {}).filter(([k]) => k in PROMOTED_HE).map(([k, v]) => `${PROMOTED_HE[k]}: ${v}`).join(' · ');
const fmtDate = (s?: string) => (s ? new Date(s).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');

function budgetOf(o: any, cur: string): string {
  if (o?.daily_budget) return `${money(o.daily_budget, cur)} ליום`;
  if (o?.lifetime_budget) return `${money(o.lifetime_budget, cur)} לכל התקופה`;
  return '';
}

// The ad set's audience, in words.
function describeTargeting(t: any): [string, string][] {
  if (!t) return [];
  const rows: [string, string][] = [];
  const age = t.age_min || t.age_max ? `${t.age_min || 18}–${t.age_max || '65+'}` : '';
  const genders = Array.isArray(t.genders) && t.genders.length ? t.genders.map((g: number) => (g === 1 ? 'גברים' : g === 2 ? 'נשים' : g)).join(', ') : 'כולם';
  rows.push(['גיל ומגדר', `${age || 'כל הגילאים'} · ${genders}`]);
  const geo = t.geo_locations || {};
  const places: string[] = [];
  (geo.countries || []).forEach((c: string) => places.push(c === 'IL' ? 'ישראל' : c));
  (geo.regions || []).forEach((r: any) => places.push(r.name || r.key));
  (geo.cities || []).forEach((c: any) => places.push(`${c.name || c.key}${c.radius ? ` +${c.radius} ${c.distance_unit === 'mile' ? 'מייל' : 'ק"מ'}` : ''}`));
  (geo.custom_locations || []).forEach((c: any) => places.push(`${c.name || c.address_string || `${c.latitude},${c.longitude}`} ברדיוס ${c.radius} ${c.distance_unit === 'mile' ? 'מייל' : 'ק"מ'}`));
  (geo.zips || []).forEach((z: any) => places.push(z.name || z.key));
  if (places.length) rows.push(['מיקום', places.join(' · ') + (geo.location_types ? ` (${geo.location_types.map((x: string) => (x === 'home' ? 'גרים' : x === 'recent' ? 'נמצאים לאחרונה' : x)).join(' / ')})` : '')]);
  const ex = t.excluded_geo_locations;
  if (ex) rows.push(['מיקום מוחרג', [...(ex.cities || []).map((c: any) => c.name), ...(ex.regions || []).map((r: any) => r.name), ...(ex.custom_locations || []).map((c: any) => c.name || c.address_string)].filter(Boolean).join(' · ') || 'כן']);
  const ca = (t.custom_audiences || []).map((a: any) => a.name || a.id);
  if (ca.length) rows.push(['קהלים מותאמים / דומים', ca.join(' · ')]);
  const xca = (t.excluded_custom_audiences || []).map((a: any) => a.name || a.id);
  if (xca.length) rows.push(['קהלים מוחרגים', xca.join(' · ')]);
  const interests: string[] = [];
  (t.flexible_spec || []).forEach((spec: any) => Object.values(spec || {}).forEach((arr: any) => Array.isArray(arr) && arr.forEach((x: any) => interests.push(x?.name || x?.id))));
  if (interests.length) rows.push(['תחומי עניין / התנהגויות', interests.join(' · ')]);
  const exInt: string[] = [];
  Object.values(t.exclusions || {}).forEach((arr: any) => Array.isArray(arr) && arr.forEach((x: any) => exInt.push(x?.name || x?.id)));
  if (exInt.length) rows.push(['החרגות', exInt.join(' · ')]);
  const adv = t.targeting_automation?.advantage_audience;
  if (adv != null) rows.push(['Advantage+ קהל', adv === 1 ? 'פעיל (מטא יכולה להרחיב מעבר לקהל)' : 'כבוי']);
  if (Array.isArray(t.locales) && t.locales.length) rows.push(['שפות', t.locales.join(', ')]);
  // placements
  if (!t.publisher_platforms) rows.push(['מיקומי מודעה', 'Advantage+ (אוטומטי - כל המיקומים)']);
  else {
    const parts: string[] = [];
    const pos = (arr?: string[]) => (arr && arr.length ? `: ${arr.map(p => POSITION_HE[p] || p).join(', ')}` : '');
    t.publisher_platforms.forEach((p: string) => {
      if (p === 'facebook') parts.push(`פייסבוק${pos(t.facebook_positions)}`);
      else if (p === 'instagram') parts.push(`אינסטגרם${pos(t.instagram_positions)}`);
      else if (p === 'messenger') parts.push(`מסנג'ר${pos(t.messenger_positions)}`);
      else if (p === 'audience_network') parts.push(`Audience Network${pos(t.audience_network_positions)}`);
      else parts.push(p);
    });
    rows.push(['מיקומי מודעה (ידני)', parts.join(' · ')]);
  }
  if (Array.isArray(t.device_platforms) && t.device_platforms.length) rows.push(['מכשירים', t.device_platforms.map((d: string) => (d === 'mobile' ? 'נייד' : d === 'desktop' ? 'מחשב' : d)).join(', ')]);
  return rows;
}

function leadsOf(ins: any): number {
  const a = (ins?.actions || []).find((x: any) => ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped', 'offsite_conversion.fb_pixel_lead'].includes(x.action_type));
  return a ? Number(a.value) : 0;
}

// every picture / video an ad holds, from its creative (thumbnails / links come from /api/meta-ads/media-info)
function adMediaRefs(c: any): { type: 'image' | 'video'; hash?: string; id?: string; thumb?: string }[] {
  if (!c) return [];
  const out: any[] = [], seen = new Set<string>();
  const add = (m: any) => { const k = m.type === 'image' ? `i:${m.hash}` : `v:${m.id}`; if (!seen.has(k)) { seen.add(k); out.push(m); } };
  const afs = c.asset_feed_spec, oss = c.object_story_spec || {}, ld = oss.link_data || {}, vd = oss.video_data || {};
  (afs?.images || []).forEach((x: any) => x?.hash && add({ type: 'image', hash: String(x.hash) }));
  (afs?.videos || []).forEach((x: any) => x?.video_id && add({ type: 'video', id: String(x.video_id), thumb: x.thumbnail_url }));
  if (ld.image_hash) add({ type: 'image', hash: String(ld.image_hash) });
  (ld.child_attachments || []).forEach((x: any) => { if (x?.image_hash) add({ type: 'image', hash: String(x.image_hash) }); if (x?.video_id) add({ type: 'video', id: String(x.video_id), thumb: x.picture }); });
  if (vd.video_id) add({ type: 'video', id: String(vd.video_id), thumb: vd.image_url || c.thumbnail_url });
  if (c.video_id) add({ type: 'video', id: String(c.video_id), thumb: c.thumbnail_url });
  return out;
}

// In a flexible ad with placement customisation each group shows one video / picture — which groups does this one serve?
// (Two "identical" 9:16 videos = one for the feeds, one for stories / reels.)
const POS_HE: Record<string, string> = { feed: 'פיד', stream: 'פיד', video_feeds: 'פיד', marketplace: 'פיד', profile_feed: 'פיד', explore: 'אקספלור', explore_home: 'אקספלור', story: 'סטוריז', facebook_reels: 'רילס', reels: 'רילס', status: 'סטטוס', instream_video: 'בתוך סרטונים', search: 'חיפוש', ig_search: 'חיפוש', right_hand_column: 'עמודה ימנית' };
// The rule without positions = "everything else" - but only what the AD SET allows (Haim, 2026-12-25 read "שאר
// המיקומים" as "all placements"): with placements chosen by hand, the ones no other rule covers are named.
function restOf(rules: any[], t: any): string[] {
  if (!Array.isArray(t?.publisher_platforms) || !t.publisher_platforms.length) return ['שאר המיקומים'];
  const out = new Set<string>();
  for (const p of t.publisher_platforms) {
    const list = t[`${p}_positions`];
    if (!Array.isArray(list) || !list.length) { out.add('שאר המיקומים'); continue; }
    for (const x of list) if (!rules.some(r => (r.customization_spec?.[`${p}_positions`] || []).includes(x))) out.add(POS_HE[x] || x);
  }
  return out.size ? [...out] : ['לא מוצג - המיקומים שלו לא בסט'];
}
export function placementsOf(afs: any, type: 'image' | 'video', key: string, targeting?: any): string[] {
  const rules: any[] = afs?.asset_customization_rules || [];
  if (!rules.length) return [];
  const asset = (type === 'video' ? afs.videos : afs.images || [])?.find((a: any) => String(type === 'video' ? a.video_id : a.hash) === key);
  const hit = (lbl: any) => !!lbl && (asset?.adlabels || []).some((l: any) => (lbl.name && l?.name === lbl.name) || (lbl.id && String(l?.id) === String(lbl.id)));
  const names = new Set<string>();
  for (const r of rules) {
    if (!hit(type === 'video' ? r.video_label : r.image_label)) continue;
    const sp = r.customization_spec || {};
    const pos = [...(sp.facebook_positions || []), ...(sp.instagram_positions || []), ...(sp.messenger_positions || []), ...(sp.whatsapp_positions || []), ...(sp.audience_network_positions || [])];
    if (!pos.length) restOf(rules, targeting).forEach(x => names.add(x));
    pos.forEach((x: string) => names.add(POS_HE[x] || x));
  }
  if (names.size > 1) names.delete('לא מוצג - המיקומים שלו לא בסט');
  return [...names];
}

function AdMediaStrip({ creative, info, adId, onWatch, perf, targeting, onRemove, removing }: { onRemove?: (m: { type: 'image' | 'video'; id: string }, where: string[]) => void; removing?: string; targeting?: any; creative: any; info: any; adId: string; onWatch: (v: any, adId: string) => void; perf?: Map<string, any> | null }) {
  const refs = adMediaRefs(creative);
  if (!refs.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {refs.map((r, i) => {
        const d = r.type === 'image' ? info?.images?.[r.hash!] : info?.videos?.[r.id!];
        const thumb = d?.thumb || r.thumb;
        const tile = (
          <div className="relative w-20 h-20 rounded overflow-hidden bg-gray-100 border border-gray-200">
            {thumb ? <img src={thumb} alt="" loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center">{r.type === 'video' ? '🎬' : '🖼️'}</div>}
            {r.type === 'video' && <span className="absolute inset-0 flex items-center justify-center"><span className="bg-black/50 text-white rounded-full w-6 h-6 text-[10px] flex items-center justify-center">▶</span></span>}
            {(d?.aspect || d?.lengthSec) && <span className="absolute bottom-0 left-0 right-0 bg-black/55 text-white text-[9px] text-center leading-tight">{[d?.aspect, d?.lengthSec ? `${d.lengthSec}ש׳` : ''].filter(Boolean).join(' · ')}</span>}
          </div>
        );
        const title = d?.name || (r.type === 'video' ? 'סרטון' : 'תמונה');
        const where = creative?.asset_feed_spec ? placementsOf(creative.asset_feed_spec, r.type, String(r.type === 'video' ? r.id : r.hash), targeting) : [];
        const key = r.type === 'video' ? `vid:${r.id}` : `img:${r.hash}`;
        const p = perf?.get(`${adId}|${key}`), all = perf?.get(`all|${key}`);
        // the media's own record (all ads, 30 days) first; what it brought in THIS ad underneath
        const stat = !perf ? null : (
          <div className="text-[10px] leading-tight">
            {all && !all.onlyShared
              ? <div className={`font-bold ${all.winner ? 'text-amber-700' : 'text-gray-700'}`} title="סה״כ בכל המודעות, 30 יום">{all.winner ? '🏆' : ''}סה״כ {all.leads} לידים{all.cplIls ? <span className="font-normal text-gray-500"> · ₪{all.cplIls}</span> : null}</div>
              : <div className="text-gray-400" title={p?.unmatched ? 'מטא החזירה את תוצאות המודעה מפוצלות לפי סרטון/תמונה, אבל בלי מזהה שאפשר להתאים לקובץ - לכן לא ידוע כמה לידים הביא הקובץ הזה במודעה (זה לא אפס)' : undefined}>{!all ? 'לא רץ ב-30 יום' : p?.unmatched ? 'לידים: לא ידוע ⓘ' : 'ללא פירוק'}</div>}
            <div className="text-gray-500" title={p?.unmatched ? 'מטא החזירה את תוצאות המודעה מפוצלות לפי סרטון/תמונה, אבל בלי מזהה שאפשר להתאים לקובץ - לכן לא ידוע כמה לידים הביא הקובץ הזה במודעה (זה לא אפס)' : undefined}>במודעה: {!p ? '0' : p.unmatched ? 'לא ידוע ⓘ' : p.shared ? 'ללא פירוק' : p.leads}</div>
          </div>
        );
        // which one it is: size, length, name (two versions of the same clip look alike)
        const dims = (
          <div className="text-[9px] text-gray-500 leading-tight" title={d?.name || ''}>
            {d?.width && d?.height ? `${d.width}×${d.height}` : ''}{r.type === 'video' && d?.lengthSec ? `${d?.width ? ' · ' : ''}${d.lengthSec} שנ׳` : ''}
            {d?.name ? <div className="truncate">{d.name}</div> : null}
          </div>
        );
        return (
          <div key={i} className="w-14 text-center">
            {r.type === 'video'
              ? <button type="button" title={`${title} - לצפות`} onClick={() => onWatch({ ...r, ...d, thumb }, adId)}>{tile}</button>
              : <a href={d?.url || undefined} target="_blank" rel="noreferrer" title={`${title} - לפתוח בגודל מלא`}>{tile}</a>}
            {where.length > 0 && <div className="text-[9px] font-bold text-indigo-700 leading-tight" title="קבוצת המיקומים שבה הוא רץ">📍 {where.join(', ')}</div>}
            {dims}
            {stat}
            {onRemove && creative?.asset_feed_spec && refs.length > 1 && (
              <button type="button" disabled={!!removing} onClick={() => onRemove({ type: r.type, id: String(r.type === 'video' ? r.id : r.hash) }, where)}
                className="mt-0.5 text-[10px] font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded px-1.5 py-0.5 disabled:opacity-50">{removing === key ? 'מסיר…' : '🗑️ הסר'}</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function creativeSummary(c: any): string {
  if (!c) return '';
  const afs = c.asset_feed_spec;
  if (afs) {
    const bits = [
      afs.images?.length ? `${afs.images.length} תמונות` : '',
      afs.videos?.length ? `${afs.videos.length} סרטונים` : '',
      afs.bodies?.length ? `${afs.bodies.length} טקסטים` : '',
      afs.titles?.length ? `${afs.titles.length} כותרות` : '',
      afs.ad_formats?.length ? `פורמטים: ${afs.ad_formats.join(', ')}` : '',
    ].filter(Boolean);
    return `מודעה גמישה (כמה נכסים) · ${bits.join(' · ')}`;
  }
  const oss = c.object_story_spec || {};
  if (oss.link_data?.child_attachments) return `קרוסלה · ${oss.link_data.child_attachments.length} כרטיסים`;
  if (oss.video_data || c.video_id) return 'סרטון';
  if (oss.link_data || c.image_url) return 'תמונה';
  if (c.effective_object_story_id || c.object_story_id) return 'פוסט קיים מהדף';
  return c.object_type || '';
}

function Kv({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <div className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.filter(([, v]) => v !== '' && v != null).map(([k, v]) => (
        <React.Fragment key={k}><span className="text-gray-500">{k}</span><span className="text-gray-800 break-words">{v}</span></React.Fragment>
      ))}
    </div>
  );
}

function PartError({ part, what }: { part?: Part; what: string }) {
  if (!part) return null;
  return (
    <>
      {!part.ok && <p className="text-xs text-red-600 bg-red-50 rounded p-2">לא הצלחנו לקרוא {what}: {part.error}{/#(4|17|32|613)\b|too many|request limit/i.test(String(part.error || '')) ? <><br /><b>מה זה אומר:</b> מטא מגבילה זמנית את מספר הקריאות מחשבון המודעות (יותר מדי פניות בזמן קצר). זה עובר לבד - חכו כמה דקות ולחצו רענן.</> : null}</p>}
      {part.droppedFields?.length ? <p className="text-[11px] text-gray-400">שדות שמטא לא מכירה (דילגנו): {part.droppedFields.join(', ')}</p> : null}
    </>
  );
}

export default function AdsSnapshotView() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [mediaInfo, setMediaInfo] = useState<any>(null);
  const [watch, setWatch] = useState<{ video: any; adId: string } | null>(null);
  // leads per picture / video in each ad, last 30 days (the same numbers as the analyst's "🖼️ מדיה")
  const [mediaPerf, setMediaPerf] = useState<Map<string, any> | null>(null);
  useEffect(() => {
    if (!(snap as any)?.ads?.data?.length) return;
    // the account is being throttled by Meta (#17): don't add more calls on top
    if ([(snap as any)?.adsets, (snap as any)?.ads, (snap as any)?.campaigns].some((p: any) => p && !p.ok && /#(4|17|32|613)\b|too many|request limit/i.test(String(p.error || '')))) return;
    fetch('/api/analyst/media').then(r => r.json()).then(d => {
      if (!d?.success) return;
      const m = new Map<string, any>();
      for (const it of d.items || []) {
        m.set(`all|${it.key}`, { leads: it.leads, spendIls: it.spendIls, cplIls: it.cplIls, winner: it.winner, onlyShared: it.onlyShared, adsCount: it.ads.length });
        for (const a of it.ads || []) m.set(`${a.id}|${it.key}`, { ...a, winner: it.winner });
      }
      setMediaPerf(m);
    }).catch(() => {});
  }, [snap]);
  // thumbnails for every picture / video in the ads, read once per snapshot
  useEffect(() => {
    const ads: any[] = (snap as any)?.ads?.data || [];
    if (!ads.length) return;
    // the account is being throttled by Meta (#17): don't add more calls on top
    if ([(snap as any)?.adsets, (snap as any)?.ads, (snap as any)?.campaigns].some((p: any) => p && !p.ok && /#(4|17|32|613)\b|too many|request limit/i.test(String(p.error || '')))) return;
    const refs = ads.flatMap(a => adMediaRefs(a.creative));
    const hashes = refs.filter(r => r.type === 'image').map(r => r.hash), videoIds = refs.filter(r => r.type === 'video').map(r => r.id);
    if (!hashes.length && !videoIds.length) return;
    fetch('/api/meta-ads/media-info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes, videoIds }) })
      .then(r => r.json()).then(d => d?.success && setMediaInfo(d)).catch(() => {});
  }, [snap]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('structure');
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [optimizeFor, setOptimizeFor] = useState<{ id: string; name: string } | null>(null);
  const [building, setBuilding] = useState<boolean | number>(false);
  const healthFails = useHealthCount();
  const [analyst, setAnalyst] = useState<false | { tab?: 'recs' | 'changes' | 'campaign' | 'status'; focus?: { id: string; name: string }; video?: { jobId: number; videoId: string } }>(false);
  const [mediaFor, setMediaFor] = useState('');
  const [mediaDone, setMediaDone] = useState<{ adId: string; text: string; newAdId?: string } | null>(null);
  const [activating, setActivating] = useState(false);
  const [placeFor, setPlaceFor] = useState(''); // ad set / ad whose "📍 מיקומים" is open
  const [videosOpen, setVideosOpen] = useState(false);
  const [approversOpen, setApproversOpen] = useState(false);
  const [formsOpen, setFormsOpen] = useState(false);
  const [ownCampaigns, setOwnCampaigns] = useState<string[]>([]);
  useEffect(() => { fetch('/api/meta-ads/deletable').then(r => r.json()).then(d => { if (d?.success) setOwnCampaigns(d.campaigns || []); }).catch(() => {}); }, [snap]);
  // "🗑️" only on campaigns this system created (Haim, 2026-11-20) - final in Meta
  const deleteCampaign = async (c: any) => {
    if (!window.confirm(`למחוק את הקמפיין "${c.name}" כולל כל הסטים והמודעות שבו?\n\nהמחיקה במטא סופית - אי אפשר לשחזר.`)) return;
    const d = await fetch('/api/meta-ads/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'campaign', id: String(c.id) }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (d?.success) load(); else window.alert(`המחיקה נכשלה: ${d?.error || 'שגיאה'}`);
  };

  // a paused ad, whoever made it (Haim, 2026-12-25) - the confirm says what it brought, and that it's final
  const deleteAd = async (ad: any) => {
    const leads = Array.from(mediaPerf?.entries() || []).reduce((n, [k, r]) => (k.startsWith(`${ad.id}|`) ? n + (Number(r?.leads) || 0) : n), 0); // 0 = not known by media (a carousel): not mentioned
    if (!window.confirm(`למחוק את המודעה "${ad.name}"?${leads ? `\n\nשימו לב: היא הביאה ${leads} לידים ב-30 הימים האחרונים.` : ''}\n\nרק המודעה הזו נמחקת. המחיקה במטא סופית - אי אפשר לשחזר. אם יש ספק, אפשר להשאיר אותה מושהית - היא לא מוציאה כסף.`)) return;
    const id = String(ad.id);
    setSwitching(id); setSwitchNote(null);
    const d = await fetch('/api/meta-ads/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'ad', id }) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (d?.success) await load(); else setSwitchNote({ id, ok: false, text: `המחיקה נכשלה: ${d?.error || 'שגיאה'}` });
    setSwitching('');
  };

  // 🗑️ one picture / video out of an ad, from its tile (Haim, 2026-12-25 - a picture no placement of the set shows)
  const [removing, setRemoving] = useState<{ adId: string; key: string } | null>(null);
  const removeMedia = async (ad: any, m: { type: 'image' | 'video'; id: string }, where: string[]) => {
    const noun = m.type === 'video' ? 'הסרטון' : 'התמונה', id = String(ad.id);
    const shown = where.filter(w => !w.startsWith('לא מוצג'));
    const effect = shown.length ? `\n\nהיום ${m.type === 'video' ? 'הוא מוצג' : 'היא מוצגת'} ב: ${shown.join(', ')}. שם תוצג במקום זה המדיה שנשארת במודעה.` : where.length ? '\n\nממילא אף אחד לא רואה אותה היום, כי המיקומים שלה לא בסט.' : '';
    if (!window.confirm(`להסיר את ${noun} מהמודעה "${ad.name}"?${effect}\n\nשאר המודעה נשאר כמו שהוא. המודעה חוזרת לבדיקה קצרה של מטא, ואפשר לבטל ב"שינויים".`)) return;
    setRemoving({ adId: id, key: `${m.type === 'video' ? 'vid' : 'img'}:${m.id}` }); setSwitchNote(null);
    const d = await fetch(`/api/meta-ads/ads/${id}/remove-media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) }).then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (d?.success) await load();
    setSwitchNote({ id, ok: !!d?.success, text: d?.success ? `✓ ${noun} ${m.type === 'video' ? 'הוסר' : 'הוסרה'} מהמודעה` : `לא בוצע: ${d?.error || 'שגיאה'}` });
    setRemoving(null);
  };

  // ▶️ / ⏸️ of a campaign, an ad set or an ad right here (the same checked, logged and undoable manual change)
  const [switching, setSwitching] = useState('');
  const [switchNote, setSwitchNote] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const setLive = async (campaignId: string, type: 'campaign' | 'adset' | 'ad', o: any, on: boolean) => {
    const what = `${{ campaign: 'הקמפיין', adset: 'הסט', ad: 'המודעה' }[type]} "${o.name}"`;
    if (!window.confirm(on ? `להפעיל את ${what}? זה מתחיל להוציא כסף מהתקציב הקיים, אחרי בדיקה של מטא אם צריך.` : `להשהות את ${what}?`)) return;
    const id = String(o.id);
    setSwitching(id); setSwitchNote(null);
    const d = await fetch(`/api/meta-ads/campaigns/${campaignId}/manual-change`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: `${on ? 'activate' : 'pause'}_${type}`, targetId: id, params: {}, title: `${on ? 'הפעלה' : 'השהיה'}: ${o.name}` }) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    if (d?.success) await load();
    setSwitchNote({ id, ok: !!d?.success, text: d?.success ? (on ? '✓ הופעל במטא' : '✓ הושהה במטא') : `לא בוצע: ${d?.error || 'שגיאה'}` });
    setSwitching('');
  };
  const switchFor = (campaignId: string, type: 'campaign' | 'adset' | 'ad', o: any) => (
    <>
      {['ACTIVE', 'PAUSED'].includes(String(o.status)) && (
        <button disabled={!!switching} onClick={() => setLive(campaignId, type, o, isOff(o))}
          className={`text-xs font-bold rounded-lg px-3 py-1.5 disabled:opacity-50 ${isOff(o) ? 'bg-green-600 hover:bg-green-700 text-white' : 'bg-white hover:bg-gray-50 border border-gray-300 text-gray-700'}`}>
          {switching === String(o.id) ? 'רגע…' : `${isOff(o) ? '▶️ הפעל' : '⏸️ השהה'} את ${{ campaign: 'הקמפיין', adset: 'הסט', ad: 'המודעה' }[type]}`}
        </button>
      )}
      {switchNote?.id === String(o.id) && <span className={`text-xs font-bold ${switchNote.ok ? 'text-green-700' : 'text-red-700'}`}>{switchNote.text}</span>}
    </>
  );

  // the ad just made from "🎬 הוסף סרטון / תמונה" (created paused) goes live from the same place
  const activateNew = async (campaignId: string, adId: string) => {
    if (!window.confirm('להפעיל את המודעה החדשה? היא תתחיל לרוץ אחרי בדיקה של מטא, מתוך התקציב הקיים.')) return;
    setActivating(true);
    const d = await fetch(`/api/meta-ads/campaigns/${campaignId}/manual-change`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'activate_ad', targetId: adId, params: {}, title: 'הפעלת מודעה' }) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'שגיאת רשת' }));
    setActivating(false);
    if (d?.success) { setMediaDone(m => m && { adId: m.adId, text: '✓ המודעה החדשה הופעלה - מטא בודקת אותה לפני שהיא מתחילה לרוץ' }); load(); }
    else window.alert(`ההפעלה נכשלה: ${d?.error || 'שגיאה'}`);
  };

  const load = async () => {
    setLoading(true); setError('');
    try {
      const d = await fetch('/api/meta-ads/snapshot').then(r => r.json());
      if (!d?.success) setError(d?.error || 'לא הצלחנו לקרוא את חשבון המודעות');
      else { RATE = d.snapshot?.ilsRate || null; setSnap(d.snapshot); }
    } catch (e: any) {
      setError(e?.message || 'שגיאת רשת');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const cur = snap?.account?.data?.currency || '';
  const insightsByAdset = useMemo(() => {
    const m = new Map<string, any>();
    (snap?.insights.data || []).forEach(i => m.set(String(i.adset_id), i));
    return m;
  }, [snap]);
  const ruleSetName = useMemo(() => {
    const m = new Map<string, string>();
    (snap?.valueRuleSets.data || []).forEach(r => m.set(String(r.id), r.name || r.id));
    return m;
  }, [snap]);

  const campaigns = useMemo(() => {
    const list = snap?.campaigns.data || [];
    // made here = listed first; paused ones (made here too) only with the checkbox (Haim, 2026-12-12 — "don't
    // show a paused campaign unless the box is ticked"; a new one uploaded paused is in "📂 שמורות")
    const mine = (c: any) => ownCampaigns.includes(String(c.id)) && !['DELETED', 'ARCHIVED'].includes(String(c.effective_status));
    const shown = showAll ? list : list.filter(c => ['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES'].includes(String(c.effective_status)));
    return [...shown].sort((a, b) => Number(mine(b)) - Number(mine(a)) || String(b.updated_time || '').localeCompare(String(a.updated_time || '')));
  }, [snap, showAll, ownCampaigns]);

  const download = () => {
    if (!snap) return;
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `meta-ads-snapshot-${snap.accountId}-${snap.takenAt.slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const toggle = (id: string) => setOpen(o => ({ ...o, [id]: !o[id] }));

  // the campaign's analysis opens in the page, in place of the list (Haim, 2026-11-19 - not a pop-up)
  if (optimizeFor) return <CampaignOptimizer campaign={optimizeFor} onBack={() => setOptimizeFor(null)} onOpenAnalyst={tab => { const c = optimizeFor; setOptimizeFor(null); setAnalyst({ tab, focus: c }); }} />;
  if (analyst) return <AnalystView allCampaigns={(snap?.campaigns?.data || []).map((c: any) => ({ id: String(c.id), name: c.name, status: String(c.effective_status || '') }))} initialTab={analyst.tab} focusCampaign={analyst.focus || null} openVideo={analyst.video || null} onBack={() => setAnalyst(false)} onOpenCampaign={c => setAnalyst({ tab: 'campaign', focus: c })} onOpenDraft={id => { setAnalyst(false); setBuilding(id); }} />;
  if (building) return <NewCampaignBuilder openDraftId={typeof building === 'number' ? building : null} onBack={() => { setBuilding(false); load(); }} />;

  return (
    <div dir="rtl">
      {watch && <VideoWatch video={watch.video} adIds={[watch.adId]} accountId={mediaInfo?.accountId} onClose={() => setWatch(null)} />}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 w-full flex flex-col">
        <div className="p-3 border-b border-gray-100 space-y-2">
          <div className="min-w-0">
            <h3 className="font-bold text-gray-800 text-sm">📣 ממומן — צילום מצב של חשבון המודעות</h3>
            <p className="text-[11px] text-gray-500 truncate">
              שום דבר לא משתנה במטא בלי אישור שלכם.
              {snap && <> · {snap.account?.data?.name || snap.accountId} · נקרא {new Date(snap.takenAt).toLocaleString('he-IL')}</>}
            </p>
          </div>
          {/* one row of small buttons (Haim, 2026-12-12 — "smaller, in one row; approvers behind a ⚙️") */}
          <div className="flex flex-nowrap items-center gap-1 overflow-x-auto">
            <button onClick={() => setAnalyst({})} className="bg-[#075E54] hover:bg-[#064d45] text-white text-[11px] font-bold rounded-md px-2 py-1 whitespace-nowrap">🧠 האנליסט</button>
            <button onClick={() => setAnalyst({ tab: 'status' })} title="בדיקת תקינות יומית של הקמפיינים" className={`text-[11px] font-bold rounded-md px-2 py-1 whitespace-nowrap border ${healthFails ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white border-gray-300 text-gray-700'}`}>🩺 תקינות{healthFails ? ` (${healthFails})` : ''}</button>
            <button onClick={() => setBuilding(true)} className="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold rounded-md px-2 py-1 whitespace-nowrap">✨ קמפיין חדש</button>
            <button onClick={() => setVideosOpen(o => !o)} className={`text-[11px] font-bold rounded-md px-2 py-1 whitespace-nowrap ${videosOpen ? 'bg-purple-700 text-white' : 'bg-purple-600 hover:bg-purple-700 text-white'}`}>🎬 סרטונים</button>
            <button onClick={() => setFormsOpen(o => !o)} title="טפסי הלידים של הדף: רשימה, העתקה מעסק אחר, ארכיון" className={`text-[11px] font-bold rounded-md px-2 py-1 whitespace-nowrap border ${formsOpen ? 'bg-gray-200 border-gray-400' : 'bg-white border-gray-300 text-gray-700'}`}>📋 טפסים</button>
            <span className="flex-1" />
            <button onClick={() => setApproversOpen(o => !o)} title="הגדרות: מורשים בוואטסאפ וסיכומי הבוקר" className={`p-1.5 rounded-md text-base leading-none ${approversOpen ? 'bg-gray-200' : 'hover:bg-gray-100'}`}>⚙️</button>
            <button onClick={load} disabled={loading} title="קרא שוב" className="p-1.5 rounded-md hover:bg-gray-100 text-gray-600 disabled:opacity-50">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </button>
            {snap && <button onClick={download} title="הורד את כל הנתונים (JSON)" className="p-1.5 rounded-md hover:bg-gray-100 text-gray-600"><Download className="w-4 h-4" /></button>}
          </div>
        </div>

        {snap && (
          <div className="flex gap-1 px-4 pt-3 overflow-x-auto text-sm">
            {([
              ['structure', `קמפיינים (${snap.counts.activeCampaigns} פעילים מתוך ${snap.counts.campaigns})`],
              ['audiences', `קהלים (${snap.counts.customAudiences})`],
              ['rules', `כללי ערך למיקום (${snap.counts.valueRuleSets})`],
              ['forms', `טפסי לידים (${snap.counts.leadForms})`],
              ['account', 'חשבון והרשאות'],
            ] as [Tab, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)}
                className={`whitespace-nowrap px-3 py-1.5 rounded-lg font-bold ${tab === id ? 'bg-[#075E54] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>{label}</button>
            ))}
          </div>
        )}

        <div className="p-4 space-y-3">
          {approversOpen && <WaApprovers onClose={() => setApproversOpen(false)} />}
          {formsOpen && <LeadFormsPanel onClose={() => setFormsOpen(false)} />}
          {videosOpen && <MyVideos onOpen={(jobId, videoId) => { setVideosOpen(false); setAnalyst({ video: { jobId, videoId } }); }} />}
          {loading && !snap && <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> קורא את כל הקמפיינים מחשבון המודעות…</p>}
          {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}

          {snap && tab === 'structure' && (
            <>
              <PartError part={snap.campaigns} what="את הקמפיינים" />
              <PartError part={snap.adsets} what="את סטי המודעות" />
              <PartError part={snap.ads} what="את המודעות" />
              <label className="flex items-center gap-2 text-xs text-gray-600">
                <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} /> להציג גם קמפיינים מושהים / ישנים
              </label>
              {campaigns.length === 0 && <p className="text-sm text-gray-500">אין קמפיינים {showAll ? '' : 'פעילים '}בחשבון.</p>}
              {campaigns.map((c, ci) => {
                const sets = snap.adsets.data.filter(a => String(a.campaign_id) === String(c.id));
                const states = (set: any) => snap.ads.data.filter(a => String(a.adset_id) === String(set.id)).map(a => adState(a, set, c));
                const isOpen = open[c.id] ?? campaigns.length <= 3;
                return (
                  <div key={c.id} className="border-2 border-gray-300 rounded-xl">
                    <button onClick={() => toggle(c.id)} className="w-full text-right p-3 flex items-start gap-2 hover:bg-gray-50 rounded-xl">
                      {isOpen ? <ChevronDown className="w-4 h-4 mt-0.5 shrink-0" /> : <ChevronLeft className="w-4 h-4 mt-0.5 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold bg-gray-800 text-white rounded px-1.5 py-0.5">📣 קמפיין {ci + 1} מתוך {campaigns.length}</span>
                          <span className="font-bold text-gray-800">{c.name}</span>
                          <Chip s={groupState(c, sets.flatMap(states))} />
                          <span className="text-[11px] text-gray-500">{OBJECTIVE_HE[c.objective] || c.objective}</span>
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          {[budgetOf(c, cur) && `תקציב קמפיין (CBO): ${budgetOf(c, cur)}`, c.bid_strategy && (BID_HE[c.bid_strategy] || c.bid_strategy),
                            sets.length === 1 ? 'סט אחד' : `${sets.length} סטים`, adsHe(snap.ads.data.filter(a => String(a.campaign_id) === String(c.id)).length), c.start_time && `מ-${fmtDate(c.start_time)}`].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </button>
                    {(
                      <div className="px-3 pb-2 -mt-1 flex flex-wrap items-center gap-2">
                        {switchFor(String(c.id), 'campaign', c)}
                        {ownCampaigns.includes(String(c.id)) && <button onClick={() => deleteCampaign(c)} className="text-xs text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg px-3 py-1.5">🗑️ מחק</button>}
                      </div>
                    )}
                    {isOpen && (
                      <div className="px-3 pb-3 space-y-2">
                        {sets.map(s => {
                          const ins = insightsByAdset.get(String(s.id));
                          const leads = leadsOf(ins);
                          const ads = snap.ads.data.filter(a => String(a.adset_id) === String(s.id));
                          return (
                            <div key={s.id} className="bg-gray-50 rounded-lg p-3 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-sm text-gray-800">סט: {s.name}</span>
                                <Chip s={groupState(s, states(s))} />
                                {switchFor(String(c.id), 'adset', s)}
                                <button onClick={() => setPlaceFor(placeFor === String(s.id) ? '' : String(s.id))} className="text-xs font-bold rounded-lg px-3 py-1.5 bg-white hover:bg-gray-50 border border-gray-300 text-gray-700">📍 שנה מיקומי מודעה</button>
                                {s.learning_stage_info?.status && <span className="text-[10px] text-gray-500">למידה: {s.learning_stage_info.status}</span>}
                              </div>
                              {placeFor === String(s.id) && <AdsetPlacements key={s.id} set={s} adsCount={ads.length} onClose={() => setPlaceFor('')} onDone={load} />}
                              {ins && (
                                <p className="text-[11px] text-indigo-800 bg-indigo-50 rounded px-2 py-1">
                                  30 ימים אחרונים: הוצאה {amount(Number(ins.spend || 0), cur)} · {Number(ins.impressions || 0).toLocaleString('he-IL')} חשיפות · {leads} לידים
                                  {leads ? ` · ${amount(Number(ins.spend) / leads, cur)} לליד` : ''}
                                </p>
                              )}
                              <Kv rows={[
                                ['מטרת אופטימיזציה', GOAL_HE[s.optimization_goal] || s.optimization_goal],
                                ['תקציב', budgetOf(s, cur) || (budgetOf(c, cur) ? 'לפי הקמפיין (CBO)' : '')],
                                ['אסטרטגיית הצעה', s.bid_strategy ? `${BID_HE[s.bid_strategy] || s.bid_strategy}${s.bid_amount ? ` · ${money(s.bid_amount, cur)}` : ''}` : ''],
                                ['כללי ערך למיקום', s.value_rule_set_id ? `${ruleSetName.get(String(s.value_rule_set_id)) || s.value_rule_set_id}${s.value_rules_applied === false ? ' (לא מופעל)' : ''}` : ''],
                                ['יעד', s.destination_type ? (DEST_HE[s.destination_type] ?? s.destination_type) : ''],
                                ['אירוע / טופס', promotedText(s.promoted_object)],
                                ['שיוך', (s.attribution_spec || []).map((a: any) => `${a.event_type === 'CLICK_THROUGH' ? 'קליק' : a.event_type === 'VIEW_THROUGH' ? 'צפייה' : a.event_type} ${a.window_days} ימים`).join(' · ')],
                                ['תדירות', (s.frequency_control_specs || []).map((f: any) => `${f.max_frequency} פעמים ב-${f.interval_days} ימים`).join(' · ')],
                                ...describeTargeting(s.targeting),
                              ]} />
                              {ads.length > 0 && (
                                <div className="space-y-1.5 pt-1 mr-2 pr-3 border-r-4 border-sky-200">
                                  <p className="text-[11px] font-bold text-sky-800">{ads.length === 1 ? 'המודעה' : `${ads.length} המודעות`} שבתוך הסט הזה (חלק מהקמפיין "{c.name}"):</p>
                                  {ads.map((ad, ai) => (
                                    <div key={ad.id} className="flex gap-2 items-start bg-white rounded-lg border border-gray-100 p-2">
                                      {(ad.creative?.thumbnail_url || ad.creative?.image_url) && (
                                        <img src={ad.creative.thumbnail_url || ad.creative.image_url} alt="" className="w-12 h-12 rounded object-cover shrink-0" loading="lazy" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-[10px] font-bold bg-sky-100 text-sky-800 rounded px-1.5 py-0.5">מודעה{ads.length > 1 ? ` ${ai + 1}` : ''}</span>
                                          <span className="text-xs font-bold text-gray-800">{ad.name}</span>
                                          <Chip s={adState(ad, s, c)} />
                                        </div>
                                        <p className="text-[11px] text-gray-500">{creativeSummary(ad.creative)}{ad.creative?.call_to_action_type ? ` · כפתור: ${ad.creative.call_to_action_type}` : ''}</p>
                                        {(ad.creative?.body || ad.creative?.asset_feed_spec?.bodies?.[0]?.text) && (
                                          <p className="text-[11px] text-gray-700 line-clamp-2">{ad.creative.body || ad.creative.asset_feed_spec.bodies[0].text}</p>
                                        )}
                                        <AdMediaStrip targeting={s.targeting} creative={ad.creative} info={mediaInfo} perf={mediaPerf} adId={String(ad.id)} onWatch={(video, adId) => setWatch({ video, adId })}
                                          removing={removing?.adId === String(ad.id) ? removing.key : ''} onRemove={(m, where) => removeMedia(ad, m, where)} />
                                        {ad.preview_shareable_link && <a href={ad.preview_shareable_link} target="_blank" rel="noreferrer" className="text-[11px] text-sky-700 underline">תצוגה מקדימה</a>}
                                        <div className="pt-1 flex flex-wrap items-center gap-2">
                                          {switchFor(String(c.id), 'ad', ad)}
                                          <button onClick={() => { setMediaDone(null); setMediaFor(mediaFor === String(ad.id) ? '' : String(ad.id)); }} className="text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-lg px-3 py-1.5">🎬 הוסף סרטון / תמונה</button>
                                          <button onClick={() => setPlaceFor(placeFor === String(ad.id) ? '' : String(ad.id))} className="text-xs font-bold rounded-lg px-3 py-1.5 bg-white hover:bg-gray-50 border border-gray-300 text-gray-700">📍 שנה מיקומים</button>
                                          {isOff(ad) && <button disabled={!!switching} onClick={() => deleteAd(ad)} className="text-xs text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg px-3 py-1.5 disabled:opacity-50">🗑️ מחק את המודעה</button>}
                                        </div>
                                        {placeFor === String(ad.id) && <div className="mt-2"><AdsetPlacements key={ad.id} set={s} adsCount={ads.length} onClose={() => setPlaceFor('')} onDone={load} /></div>}
                                        {mediaFor === String(ad.id) && (
                                          <AdMediaPanel ad={{ id: String(ad.id), name: ad.name }} rate={RATE} currency={cur} onClose={() => setMediaFor('')}
                                            onDone={(text, newAdId) => { setMediaFor(''); setMediaDone({ adId: String(ad.id), text: newAdId ? text.split(' - כדי להפעיל')[0] : text, newAdId }); load(); }} />
                                        )}
                                        {mediaDone?.adId === String(ad.id) && (
                                          <p className="text-xs text-green-800 bg-green-50 rounded p-2 mt-1">{mediaDone.text}{' '}
                                            {mediaDone.newAdId
                                              ? <button disabled={activating} className="bg-green-600 text-white font-bold rounded px-3 py-1 disabled:opacity-50" onClick={() => activateNew(String(c.id), mediaDone.newAdId!)}>{activating ? 'מפעיל…' : '▶️ להפעיל את המודעה החדשה'}</button>
                                              : null}</p>
                                        )}
                                        <AdClicks adId={String(ad.id)} />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {snap && tab === 'audiences' && (
            <>
              <PartError part={snap.customAudiences} what="את הקהלים המותאמים" />
              <div className="text-xs text-gray-700 bg-sky-50 border border-sky-200 rounded-lg p-3 space-y-1">
                <p><b>זו רשימת הקהלים ששמורים בחשבון.</b> קהל ברשימה לא משפיע על כלום עד שמחברים אותו לסט מודעות. מתחת לכל קהל כתוב אם הוא מחובר ומה הוא עושה שם.</p>
              </div>
              {snap.customAudiences.data.map(a => (
                <div key={a.id} className="border border-gray-200 rounded-lg p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm">{a.name}</span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-800">{a.subtype === 'LOOKALIKE' ? 'קהל דומה (Lookalike)' : a.subtype === 'CUSTOM' ? 'רשימת לקוחות' : a.subtype === 'WEBSITE' ? 'מבקרי אתר' : a.subtype === 'ENGAGEMENT' ? 'מעורבות' : a.subtype}</span>
                  </div>
                  <Kv rows={[
                    ['גודל משוער', Number(a.approximate_count_lower_bound) > 0 ? `${Number(a.approximate_count_lower_bound).toLocaleString('he-IL')}–${Number(a.approximate_count_upper_bound).toLocaleString('he-IL')}` : a.approximate_count_lower_bound ? 'מטא לא נותנת הערכה' : ''],
                    ['דומה ל', a.lookalike_spec ? `${(a.lookalike_spec.origin || []).map((o: any) => o.name || o.id).join(', ')} · ${a.lookalike_spec.country || ''} · ${a.lookalike_spec.ratio != null ? `${Math.round(a.lookalike_spec.ratio * 100)}%` : ''}` : ''],
                    ['מצב', (/ready for use/i.test(a.delivery_status?.description || '') ? 'מוכן לשימוש' : /too small/i.test(a.delivery_status?.description || '') ? 'קטן מדי - אי אפשר להשתמש בו בקמפיין' : a.delivery_status?.description) || a.operation_status?.description || ''],
                    ['נוצר', a.time_created ? new Date(Number(a.time_created) * 1000).toLocaleDateString('he-IL') : ''],
                    ['תיאור', a.description],
                  ]} />
                  <AudienceUse audience={a} adsets={snap.adsets.data} campaigns={snap.campaigns.data} known={snap.adsets.ok} onChanged={load} />
                </div>
              ))}
              {snap.savedAudiences.data.length > 0 && <h4 className="font-bold text-sm text-gray-700 pt-2">קהלים שמורים</h4>}
              {snap.savedAudiences.data.map(a => (
                <div key={a.id} className="border border-gray-200 rounded-lg p-3">
                  <span className="font-bold text-sm">{a.name}</span>
                  <Kv rows={describeTargeting(a.targeting)} />
                </div>
              ))}
            </>
          )}

          {snap && tab === 'rules' && (
            <>
              <PartError part={snap.valueRuleSets} what="את כללי הערך" />
              {snap.valueRuleSets.ok && snap.valueRuleSets.data.length === 0 && <p className="text-sm text-gray-500">אין כללי ערך בחשבון (או שמטא לא מחזירה אותם לטוקן הזה).</p>}
              {snap.valueRuleSets.data.map(r => {
                const usedBy = snap.adsets.data.filter(s => String(s.value_rule_set_id) === String(r.id));
                return (
                  <div key={r.id} className="border border-gray-200 rounded-lg p-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-sm">{r.name || r.id}</span><StatusChip s={r.status} /></div>
                    <p className="text-[11px] text-gray-500">בשימוש ב-{usedBy.length} סטים{usedBy.length ? `: ${usedBy.map(s => s.name).join(', ')}` : ''}</p>
                    <pre className="text-[11px] bg-gray-50 rounded p-2 overflow-x-auto" dir="ltr">{JSON.stringify(r.rules ?? r, null, 2)}</pre>
                  </div>
                );
              })}
            </>
          )}

          {snap && tab === 'forms' && (
            <>
              <PartError part={snap.leadForms} what="את טפסי הלידים" />
              {snap.leadForms.data.map(f => (
                <div key={f.id} className="border border-gray-200 rounded-lg p-3">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-bold text-sm">{f.name}</span><StatusChip s={f.status} /></div>
                  <Kv rows={[
                    ['שאלות', (f.questions || []).map((q: any) => q.label || q.key || q.type).join(' · ')],
                    ['לידים', f.leads_count != null ? String(f.leads_count) : ''],
                    ['מותאם לאיכות', f.is_optimized_for_quality ? 'כן (שלב אישור נוסף)' : ''],
                    ['נוצר', fmtDate(f.created_time)],
                  ]} />
                </div>
              ))}
            </>
          )}

          {snap && tab === 'account' && (
            <div className="space-y-3">
              {snap.account.ok ? (
                <Kv rows={[
                  ['חשבון', `${snap.account.data?.name || ''} (${snap.accountId})`],
                  ['עסק', snap.account.data?.business?.name || ''],
                  ['מטבע / אזור זמן', `${CUR_HE[cur] || cur}${cur !== 'ILS' && RATE ? ` (שער היום ${RATE.toFixed(2)} ₪)` : ''} · ${snap.account.data?.timezone_name || ''}`],
                  ['הוצאה מצטברת', snap.account.data?.amount_spent != null ? money(snap.account.data.amount_spent, cur) : ''],
                  ['תקרת הוצאה', snap.account.data?.spend_cap && snap.account.data.spend_cap !== '0' ? money(snap.account.data.spend_cap, cur) : 'אין'],
                ]} />
              ) : <p className="text-xs text-red-600">{snap.account.error}</p>}
              <div className={`rounded-lg p-3 text-xs ${snap.token.canManageAds ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
                {snap.token.canManageAds
                  ? '✓ לטוקן יש הרשאת ads_management - יהיה אפשר ליצור ולשנות קמפיינים בשלב הבא.'
                  : 'לטוקן אין הרשאת ads_management (רק קריאה). לשלב יצירת הקמפיינים צריך טוקן חדש עם ads_management, pages_manage_ads, leads_retrieval ו-business_management.'}
                <div className="mt-1 text-[11px] opacity-80" dir="ltr">{snap.token.permissions.join(', ') || '—'}</div>
              </div>
              <PartError part={snap.pixels} what="את הפיקסלים" />
              {snap.pixels.data.length > 0 && (
                <Kv rows={snap.pixels.data.map(p => [`פיקסל ${p.name || ''}`, `${p.id}${p.last_fired_time ? ` · אירוע אחרון ${new Date(p.last_fired_time).toLocaleString('he-IL')}` : ''}`] as [string, string])} />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
