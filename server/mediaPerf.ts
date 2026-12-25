// 🖼️ Leads per picture / video, and a past winner into today's ad (Haim, 2026-12-13 — "analysis of how
// many leads each media brought; and when I want to attach a winning media from the past to today's ad,
// show the media that ran in the analyst's period").
//
// GET  /api/analyst/media?since&until&campaignId — every picture / video that ran in the account's ads in
//      that range, with Meta's results for it: a flexible ad's numbers come per picture / video from Meta's
//      `image_asset` / `video_asset` breakdowns; a single-picture / single-video ad's numbers belong to its
//      media; a carousel's can't be split (listed with `shared`, not counted). Leads are Meta's (the CRM
//      counts by ad name only). 15-minute cache per range.
// POST /api/analyst/media/attach { media: {type, hash|id}, adId, mode: in_ad | new_ad } — the media into an
//      ad running today, through the shared applyMediaToAd (logged in mk_changes, undoable in "שינויים"):
//      a flexible ad without placement rules gets it added (Meta picks); otherwise a new PAUSED ad.
import express from 'express';
import { currentTenant } from './tenant.js';
import { adsCredsForCurrentBusiness, readEdge } from './metaAdsSnapshot.js';
import { gget, metrics, ilsPerUnit, israelToday, shiftDay } from './campaignOptimizer.js';
import { creativeParts } from './analyst.js';
import { applyMediaToAd } from './adMedia.js';
import { aspectOf } from './gallery.js';
import { db, ensureTables } from './db.js';

// ---- saved between requests (Haim, 2026-12-13 — Meta answered "#17 Ad Account Has Too Many API Calls"
// after the media reads were added to the opening page): every result is kept in mk_stats_cache, and a
// throttled account is not called again until the throttle passes ----
let cacheTable: Promise<void> | null = null;
async function kv(): Promise<any | null> {
  if (!db()) return null;
  const p = await ensureTables();
  if (!cacheTable) cacheTable = p.query(`CREATE TABLE IF NOT EXISTS mk_stats_cache (
    tenant_id TEXT NOT NULL, key TEXT NOT NULL, data JSONB NOT NULL, computed_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, key))`).then(() => undefined).catch((e: any) => { cacheTable = null; throw e; });
  await cacheTable;
  return p;
}
export async function kvGet(key: string): Promise<{ data: any; at: number } | null> {
  try {
    const p = await kv(); if (!p) return null;
    const r = await p.query(`SELECT data, computed_at FROM mk_stats_cache WHERE tenant_id = $1 AND key = $2`, [currentTenant(), key]);
    return r.rows[0] ? { data: r.rows[0].data, at: new Date(r.rows[0].computed_at).getTime() } : null;
  } catch { return null; }
}
export async function kvSet(key: string, data: any) {
  try {
    const p = await kv(); if (!p) return;
    await p.query(`INSERT INTO mk_stats_cache (tenant_id, key, data, computed_at) VALUES ($1, $2, $3::jsonb, now())
      ON CONFLICT (tenant_id, key) DO UPDATE SET data = EXCLUDED.data, computed_at = now()`, [currentTenant(), key, JSON.stringify(data)]);
  } catch (e: any) { console.warn('[mediaPerf] cache write failed:', e?.message); }
}

const THROTTLE_CODES = new Set([4, 17, 32, 613, 80000, 80004]);
export const isThrottled = (r: { ok: boolean; data: any }) => !r.ok && THROTTLE_CODES.has(Number(r.data?.error?.code));
export const THROTTLE_HE = 'מטא מגבילה כרגע את מספר הקריאות מחשבון המודעות (יותר מדי פניות בזמן קצר). זה עובר לבד - נסו שוב בעוד כמה דקות.';
const throttledUntil = new Map<string, number>();
export const markThrottled = () => throttledUntil.set(currentTenant(), Date.now() + 5 * 60000);
export const stillThrottled = () => (throttledUntil.get(currentTenant()) || 0) > Date.now();


type AdUse = { id: string; name: string; campaignId: string; campaignName: string; status: string; kind: string; spendIls: number; leads: number; shared?: boolean; unmatched?: boolean };
type Item = {
  key: string; type: 'image' | 'video'; hash?: string; id?: string; thumb: string | null; url: string | null;
  aspect: string; width: number | null; height: number | null; lengthSec: number | null; name: string; created?: string | null;
  spendIls: number; leads: number; cplIls: number | null; impressions: number; clicks: number; ctr: number | null;
  ads: AdUse[]; activeAds: number; onlyShared: boolean; winner?: boolean;
};

const cache = new Map<string, { at: number; data: any }>();
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const r0 = (n: number) => Math.round(n);

function mediaOf(creative: any) {
  const p = creativeParts(creative);
  return { kind: p.kind, hashes: p.imageHashes, videos: p.videoIds, placementRules: p.placementRules };
}

// a video's still picture from the ad's own creative (works even when the video node itself can't be read)
export function creativeVideoThumbs(c: any): Map<string, string> {
  const m = new Map<string, string>();
  const afs = c?.asset_feed_spec, oss = c?.object_story_spec || {}, vd = oss.video_data || {}, ld = oss.link_data || {};
  (afs?.videos || []).forEach((x: any) => { if (x?.video_id && x?.thumbnail_url) m.set(String(x.video_id), String(x.thumbnail_url)); });
  if (vd.video_id && (vd.image_url || c?.thumbnail_url)) m.set(String(vd.video_id), String(vd.image_url || c.thumbnail_url));
  (ld.child_attachments || []).forEach((x: any) => { if (x?.video_id && x?.picture) m.set(String(x.video_id), String(x.picture)); });
  if (c?.video_id && c?.thumbnail_url && !m.has(String(c.video_id))) m.set(String(c.video_id), String(c.thumbnail_url));
  return m;
}

const fbLink = (p: any) => (p ? (String(p).startsWith('http') ? String(p) : `https://www.facebook.com${p}`) : null);

// title / length / picture / link / size of each video. One request for many ids fails WHOLE when one video
// can't be read (a Page's video the ads token can't see) — then each id is read on its own.
const DAY_MS = 24 * 3600000;
export async function videoDetails(token: string, idsIn: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  // kept a day per video (a video's title / length / picture don't change); one that couldn't be read is
  // kept as null so it isn't asked again every time
  const saved = (await kvGet('media:videos2'))?.data || {};
  const now = Date.now();
  const ids: string[] = [];
  for (const id of [...new Set(idsIn)]) {
    const c = saved[id];
    if (c && now - Number(c.at || 0) < DAY_MS) { if (c.v) out.set(id, c.v); } else ids.push(id);
  }
  if (!ids.length || stillThrottled()) return out;
  const fresh: Record<string, any> = {};
  const FULL = 'title,length,picture,permalink_url,format,created_time', MIN = 'title,length,picture,created_time';
  const take = (vid: string, v: any) => {
    if (!v || v.error) return;
    // the largest format = the real size (the first one is often a 130×231 embed)
    const f = (v.format || []).filter((x: any) => x?.width && x?.height).sort((a: any, b: any) => b.width * b.height - a.width * a.height)[0] || {};
    fresh[vid] = { thumb: v.picture || null, url: fbLink(v.permalink_url), lengthSec: v.length ? Math.round(Number(v.length) * 10) / 10 : null, name: v.title || '', created: v.created_time || null, width: Number(f.width) || null, height: Number(f.height) || null, aspect: aspectOf(Number(f.width), Number(f.height)) };
  };
  let oneByOne = 8; // at most 8 single reads per call when a batch fails
  let throttled = false;
  for (let i = 0; i < ids.length && !throttled; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const r = await gget('', token, { ids: chunk.join(','), fields: FULL });
    if (r.ok) { for (const [vid, v] of Object.entries<any>(r.data || {})) take(vid, v); continue; }
    if (isThrottled(r)) { throttled = true; break; }
    for (const vid of chunk) {
      if (oneByOne-- <= 0) break;
      let one = await gget(vid, token, { fields: FULL });
      if (isThrottled(one)) { throttled = true; break; }
      if (!one.ok) one = await gget(vid, token, { fields: MIN });
      if (one.ok) take(vid, one.data); else fresh[vid] = null;
    }
  }
  if (throttled) markThrottled();
  for (const [vid, v] of Object.entries(fresh)) { saved[vid] = { at: now, v }; if (v) out.set(vid, v); }
  if (Object.keys(fresh).length) {
    for (const k of Object.keys(saved)) if (now - Number(saved[k]?.at || 0) > 7 * DAY_MS) delete saved[k];
    await kvSet('media:videos2', saved);
  }
  return out;
}

// pictures' url / size from the ad account's library, kept a day per picture
export async function imageDetails(token: string, accountId: string, hashesIn: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  const saved = (await kvGet('media:images'))?.data || {};
  const now = Date.now();
  const hashes: string[] = [];
  for (const h of [...new Set(hashesIn)]) {
    const c = saved[h];
    if (c && now - Number(c.at || 0) < DAY_MS) { if (c.v) out.set(h, c.v); } else hashes.push(h);
  }
  if (!hashes.length || stillThrottled()) return out;
  let changed = false;
  for (let i = 0; i < hashes.length; i += 50) {
    const q = { hashes: JSON.stringify(hashes.slice(i, i + 50)) };
    let r = await gget(`${accountId}/adimages`, token, { ...q, fields: 'hash,url,url_128,width,height,name' });
    if (isThrottled(r)) { markThrottled(); break; }
    if (!r.ok) r = await gget(`${accountId}/adimages`, token, { ...q, fields: 'hash,url,width,height,name' });
    if (!r.ok) continue;
    for (const x of r.data?.data || []) {
      const v = { url: x.url || null, thumb: x.url_128 || x.url || null, width: Number(x.width) || null, height: Number(x.height) || null, aspect: aspectOf(Number(x.width), Number(x.height)), name: x.name || '' };
      saved[String(x.hash)] = { at: now, v }; out.set(String(x.hash), v); changed = true;
    }
  }
  if (changed) {
    for (const k of Object.keys(saved)) if (now - Number(saved[k]?.at || 0) > 7 * DAY_MS) delete saved[k];
    await kvSet('media:images', saved);
  }
  return out;
}

export async function mediaPerformance(since: string, until: string, campaignId?: string, force = false) {
  const key = `${currentTenant()}|${since}|${until}|${campaignId || ''}`;
  const dbKey = `media:perf2:${since}|${until}|${campaignId || ''}`;
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < 15 * 60000) return hit.data;
  const saved = await kvGet(dbKey);
  // the numbers of a 30-day range hardly move within a few hours: kept 3 hours ("רענן" reads again)
  if (!force && saved && Date.now() - saved.at < 3 * 3600000) { cache.set(key, { at: Date.now(), data: saved.data }); return { ...saved.data, savedAt: new Date(saved.at).toISOString() }; }
  if (stillThrottled()) {
    if (saved) return { ...saved.data, savedAt: new Date(saved.at).toISOString(), throttled: THROTTLE_HE };
    throw new Error(THROTTLE_HE);
  }
  try {
    const data = await readPerformance(since, until, campaignId);
    cache.set(key, { at: Date.now(), data });
    await kvSet(dbKey, data);
    return data;
  } catch (e: any) {
    if (String(e?.message) === THROTTLE_HE && saved) return { ...saved.data, savedAt: new Date(saved.at).toISOString(), throttled: THROTTLE_HE };
    throw e;
  }
}

async function readPerformance(since: string, until: string, campaignId?: string) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const acct = await gget(creds.accountId, creds.token, { fields: 'currency' });
  const currency = String(acct.data?.currency || 'ILS');
  const rate = (await ilsPerUnit(currency)) || 1;
  const time_range = JSON.stringify({ since, until });
  const filtering = campaignId ? { filtering: JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: [campaignId] }]) } : {};
  const F = ['ad_id', 'ad_name', 'campaign_id', 'campaign_name', 'spend', 'impressions', 'clicks', 'actions'];
  const [ads, byAd, byImage, byVideo] = await Promise.all([
    readEdge(campaignId ? `${campaignId}/ads` : `${creds.accountId}/ads`, creds.token, ['id', 'name', 'campaign_id', 'effective_status', 'creative{asset_feed_spec,object_story_spec,video_id,thumbnail_url}'],
      { limit: '200', effective_status: JSON.stringify(['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'ARCHIVED', 'WITH_ISSUES', 'IN_PROCESS', 'PENDING_REVIEW', 'DISAPPROVED']) }),
    readEdge(`${creds.accountId}/insights`, creds.token, F, { level: 'ad', time_range, limit: '500', ...filtering }),
    readEdge(`${creds.accountId}/insights`, creds.token, F, { level: 'ad', time_range, breakdowns: 'image_asset', limit: '500', ...filtering }),
    readEdge(`${creds.accountId}/insights`, creds.token, F, { level: 'ad', time_range, breakdowns: 'video_asset', limit: '500', ...filtering }),
  ]);
  if ([ads, byAd, byImage, byVideo].some(x => !x.ok && /#(4|17|32|613|80000|80004)\b|too many|request limit|rate limit/i.test(String(x.error || '')))) { markThrottled(); throw new Error(THROTTLE_HE); }
  if (!byAd.ok) throw new Error(byAd.error || 'מטא לא החזירה תוצאות');

  const adRow = new Map<string, any>((byAd.data || []).map((r: any) => [String(r.ad_id), r]));
  const group = (rows: any[]) => { const m = new Map<string, any[]>(); for (const r of rows || []) { const k = String(r.ad_id); m.set(k, [...(m.get(k) || []), r]); } return m; };
  const imgRows = group(byImage.data), vidRows = group(byVideo.data);
  const items = new Map<string, Item>();
  const unmatchedSamples: any[] = [];
  const creativeThumbs = new Map<string, string>();
  const blank = (type: 'image' | 'video', idv: string): Item => ({
    key: `${type === 'image' ? 'img' : 'vid'}:${idv}`, type, ...(type === 'image' ? { hash: idv } : { id: idv }), thumb: null, url: null, aspect: '', width: null, height: null,
    lengthSec: null, name: '', spendIls: 0, leads: 0, cplIls: null, impressions: 0, clicks: 0, ctr: null, ads: [], activeAds: 0, onlyShared: true,
  });
  const use = (type: 'image' | 'video', idv: string, ad: any, row: any | null, shared: boolean, unmatched = false) => {
    const k = `${type === 'image' ? 'img' : 'vid'}:${idv}`;
    const it = items.get(k) || blank(type, idv);
    const m = row ? metrics(row) : null;
    const spendIls = m ? m.spend * rate : 0;
    if (m && !shared) { it.spendIls += spendIls; it.leads += m.leads; it.impressions += m.impressions; it.clicks += m.clicks; it.onlyShared = false; }
    const base = adRow.get(String(ad.id));
    const prev = it.ads.find(a => a.id === String(ad.id));
    if (prev) { if (m && !shared) { prev.spendIls += r0(spendIls); prev.leads += m.leads; } }
    else {
      it.ads.push({
        id: String(ad.id), name: ad.name || base?.ad_name || '', campaignId: String(ad.campaign_id || base?.campaign_id || ''), campaignName: base?.campaign_name || '',
        status: ad.effective_status || '', kind: ad.kind, spendIls: m && !shared ? r0(spendIls) : 0, leads: m && !shared ? m.leads : 0, ...(shared ? { shared: true } : {}), ...(unmatched ? { unmatched: true } : {}),
      });
      if (ad.effective_status === 'ACTIVE') it.activeAds++;
    }
    items.set(k, it);
  };

  for (const ad of ads.data || []) {
    const id = String(ad.id);
    const md = mediaOf(ad.creative);
    ad.kind = md.kind;
    for (const [v, t] of creativeVideoThumbs(ad.creative)) if (!creativeThumbs.has(v)) creativeThumbs.set(v, t);
    const ran = adRow.has(id);
    if (!ran) continue; // only media that ran (had delivery) in the range
    const total = md.hashes.length + md.videos.length;
    if (md.kind === 'flexible' && total > 1) {
      const ir = imgRows.get(id) || [], vr = vidRows.get(id) || [];
      // which picture / video a breakdown row is (Haim, 2026-12-13 — the ad's videos all showed 0 leads although
      // it brought the most: the row's id wasn't matched). By the video id / hash, else the same thumbnail as
      // in the creative, else — one video / picture of that kind in the ad — that one. A row matched to
      // nothing is NOT counted as 0: the media shows "לא שויך" and a sample of the row is sent back.
      const thumbs = creativeVideoThumbs(ad.creative);
      const vidOf = (va: any): string | null => {
        for (const k of [va?.video_id, va?.id, va?.video?.id]) if (k && md.videos.includes(String(k))) return String(k);
        if (va?.thumbnail_url) { for (const [v, t] of thumbs) if (t && t === va.thumbnail_url) return v; }
        return md.videos.length === 1 ? md.videos[0] : null;
      };
      const hashOf = (ia: any): string | null => {
        for (const k of [ia?.hash, ia?.image_hash, ia?.id]) if (k && md.hashes.includes(String(k))) return String(k);
        return md.hashes.length === 1 ? md.hashes[0] : null;
      };
      const vMatched = new Map<string, any[]>(), iMatched = new Map<string, any[]>();
      for (const r of vr) { const v = vidOf(r.video_asset); if (v) vMatched.set(v, [...(vMatched.get(v) || []), r]); else if (unmatchedSamples.length < 3) unmatchedSamples.push({ ad: id, video_asset: r.video_asset, videos: md.videos }); }
      for (const r of ir) { const h = hashOf(r.image_asset); if (h) iMatched.set(h, [...(iMatched.get(h) || []), r]); else if (unmatchedSamples.length < 3) unmatchedSamples.push({ ad: id, image_asset: r.image_asset, hashes: md.hashes }); }
      for (const h of md.hashes) { const rows = iMatched.get(h) || []; if (rows.length) rows.forEach(r => use('image', h, ad, r, false)); else use('image', h, ad, null, true, ir.length > 0); }
      for (const v of md.videos) { const rows = vMatched.get(v) || []; if (rows.length) rows.forEach(r => use('video', v, ad, r, false)); else use('video', v, ad, null, true, vr.length > 0); }
    } else if (total === 1 && md.kind !== 'carousel') {
      if (md.hashes[0]) use('image', md.hashes[0], ad, adRow.get(id), false);
      else use('video', md.videos[0], ad, adRow.get(id), false);
    } else {
      for (const h of md.hashes) use('image', h, ad, adRow.get(id), true);
      for (const v of md.videos) use('video', v, ad, adRow.get(id), true);
    }
  }

  // pictures' / videos' look: thumbnail, link, size, length
  const list = [...items.values()];
  const hashes = list.filter(i => i.type === 'image').map(i => i.hash!);
  const iinfo = await imageDetails(creds.token, creds.accountId, hashes);
  for (const h of hashes) { const v = iinfo.get(h); if (v) Object.assign(items.get(`img:${h}`)!, v); }
  const vids = list.filter(i => i.type === 'video').map(i => i.id!);
  const vinfo = await videoDetails(creds.token, vids);
  for (const vid of vids) {
    const it = items.get(`vid:${vid}`)!;
    const v = vinfo.get(vid);
    if (v) Object.assign(it, v, { thumb: v.thumb || creativeThumbs.get(vid) || null });
    else it.thumb = creativeThumbs.get(vid) || null;
  }

  for (const it of list) {
    it.spendIls = r0(it.spendIls);
    it.cplIls = it.leads ? r0(it.spendIls / it.leads) : null;
    it.ctr = it.impressions ? Math.round((it.clicks / it.impressions) * 10000) / 100 : null;
  }
  const counted = list.filter(i => !i.onlyShared);
  const totLeads = counted.reduce((s, i) => s + i.leads, 0), totSpend = counted.reduce((s, i) => s + i.spendIls, 0);
  const avgCpl = totLeads ? r0(totSpend / totLeads) : null;
  // a winner = at least 3 leads and a lead no dearer than the average
  for (const it of list) it.winner = !it.onlyShared && it.leads >= 3 && avgCpl != null && (it.cplIls || 1e9) <= avgCpl;
  list.sort((a, b) => {
    if (!!a.leads !== !!b.leads) return b.leads ? 1 : -1;
    if (a.leads && b.leads) return (a.cplIls || 1e9) - (b.cplIls || 1e9) || b.leads - a.leads;
    return b.spendIls - a.spendIls;
  });
  return { since, until, accountId: creds.accountId.replace(/\D/g, ''), currency, avgCplIls: avgCpl, totalLeads: totLeads, totalSpendIls: totSpend, items: list, breakdownMissing: !byImage.ok || !byVideo.ok, unmatchedSamples, breakdownErrors: [byImage, byVideo].filter(x => !x.ok).map(x => x.error) };
}

// What can be done with a picture / video in this ad (Haim, 2026-12-13 — attaching a winning video failed:
// "Cannot have more than one ad in given Dynamic Creative Ad Set" (#100/1885553). The ad had placement
// rules, so a new paused ad was made — and a Dynamic Creative ad set allows ONE ad). Options:
//   add        — a flexible ad without placement rules: one more asset, Meta picks
//   replace    — swap one asset of the same kind (keeps placement rules valid); a single-media ad: its media
//   drop_rules — a flexible ad with placement rules: add it and remove the per-placement customisation (Meta picks)
//   new_ad     — a new PAUSED ad in the same set — never in a Dynamic Creative ad set
async function readAdForAttach(adIdIn: string) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) return { error: 'חסר טוקן פרסום של פייסבוק בפורטל' } as const;
  const adId = String(adIdIn || '').replace(/\D/g, '');
  if (!adId) return { error: 'חסרה מודעה' } as const;
  let ad = await gget(adId, creds.token, { fields: 'id,name,account_id,effective_status,adset{id,is_dynamic_creative},creative{asset_feed_spec,object_story_spec,video_id,thumbnail_url}' });
  if (!ad.ok && !isThrottled(ad)) ad = await gget(adId, creds.token, { fields: 'id,name,account_id,effective_status,creative{asset_feed_spec,object_story_spec,video_id,thumbnail_url}' });
  if (!ad.ok) return { error: isThrottled(ad) ? THROTTLE_HE : (ad.data?.error?.message || 'המודעה לא נקראה ממטא') } as const;
  if (String(ad.data?.account_id || '') && `act_${ad.data.account_id}` !== creds.accountId) return { error: 'המודעה לא שייכת לחשבון המודעות של העסק' } as const;
  return { creds, adId, ad: ad.data, md: mediaOf(ad.data.creative), dynamic: !!ad.data?.adset?.is_dynamic_creative };
}

function optionsFor(md: ReturnType<typeof mediaOf>, dynamic: boolean, type: 'image' | 'video') {
  const opts: { id: string; label: string; why?: string }[] = [];
  const sameKind = type === 'video' ? md.videos : md.hashes;
  if (md.kind === 'carousel') return { opts, blocked: 'מודעת קרוסלה - כרטיס מוסיפים ידנית ב"🖼️ מדיה" של המודעה' };
  if (md.kind === 'flexible' && !md.placementRules) opts.push({ id: 'add', label: 'להוסיף בתוך המודעה (מומלץ)', why: 'עוד מדיה במודעה, מטא בוחרת מתי להציג. המודעה חוזרת לבדיקה של מטא לזמן קצר.' });
  if (md.kind === 'flexible' && sameKind.length) opts.push({ id: 'replace', label: `להחליף ${type === 'video' ? 'סרטון קיים' : 'תמונה קיימת'} במודעה`, why: md.placementRules ? 'במודעה יש התאמה לפי מיקום - מטא מרשה בה רק החלפה של אותו סוג. ההתאמה נשמרת.' : 'המדיה שתבחרו יוצאת מהמודעה והחדשה נכנסת במקומה.' });
  if (md.kind === 'flexible' && md.placementRules) opts.push({ id: 'drop_rules', label: 'להוסיף ולבטל את ההתאמה לפי מיקום', why: 'כל המדיה נשארת והחדשה מתווספת, ומטא בוחרת לבד מה להציג בכל מיקום (במקום מה שנקבע לכל מיקום).' });
  if (md.kind !== 'flexible') opts.push({ id: 'replace', label: `להחליף את ה${md.videos.length ? 'סרטון' : 'תמונה'} של המודעה`, why: 'מודעה של תמונה / סרטון יחיד - המדיה שלה מוחלפת בזו. הטקסט והכפתור נשארים.' });
  if (!dynamic) opts.push({ id: 'new_ad', label: 'מודעה חדשה מושהית באותו סט', why: 'כדי להשוות. המודעה הקיימת לא משתנה.' });
  return { opts, blocked: opts.length ? undefined : 'אין דרך לצרף למודעה הזו' };
}

export async function attachOptions(adIdIn: string, type: 'image' | 'video') {
  const r = await readAdForAttach(adIdIn);
  if ('error' in r) return { success: false, error: r.error };
  const { md, dynamic, creds, ad } = r;
  const { opts, blocked } = optionsFor(md, dynamic, type);
  // the ad's current pictures / videos of that kind, to choose which one to replace
  const thumbs = creativeVideoThumbs(ad.creative);
  let current: any[] = [];
  if (type === 'video') {
    const info = await videoDetails(creds.token, md.videos);
    current = md.videos.map(id => ({ type: 'video', id, thumb: info.get(id)?.thumb || thumbs.get(id) || null, name: info.get(id)?.name || '', lengthSec: info.get(id)?.lengthSec || null }));
  } else {
    const info = await imageDetails(creds.token, creds.accountId, md.hashes);
    current = md.hashes.map(hash => ({ type: 'image', hash, thumb: info.get(hash)?.thumb || null, name: info.get(hash)?.name || '' }));
  }
  return { success: true, kind: md.kind, placementRules: md.placementRules, dynamic, options: opts, blocked, current,
    note: dynamic ? 'הסט הוא "קריאייטיב דינמי" - מטא מרשה בו מודעה אחת בלבד, לכן אי אפשר ליצור מודעה חדשה.' : undefined };
}

export async function attachMedia(b: any) {
  const m = b?.media || {};
  const media = m.type === 'video' ? { type: 'video', id: String(m.id || '').replace(/\D/g, '') } : { type: 'image', hash: String(m.hash || '').replace(/[^\w]/g, '') };
  if (media.type === 'video' ? !media.id : !media.hash) return { success: false, error: 'חסרה מדיה' };
  const r = await readAdForAttach(b?.adId);
  if ('error' in r) return { success: false, error: r.error };
  const { adId, ad, md, dynamic } = r;
  if (media.type === 'image' ? md.hashes.includes(media.hash!) : md.videos.includes(media.id!)) return { success: false, error: 'המדיה הזאת כבר נמצאת במודעה' };
  const { opts, blocked } = optionsFor(md, dynamic, media.type as 'image' | 'video');
  if (blocked) return { success: false, error: blocked };
  // the old values: in_ad = the first in-ad option, new_ad = new_ad
  const want = b?.mode === 'in_ad' ? opts[0]?.id : b?.mode;
  const opt = opts.find(o => o.id === want);
  if (!opt) return { success: false, error: want === 'new_ad' && dynamic ? 'הסט הוא "קריאייטיב דינמי" - מטא מרשה בו מודעה אחת בלבד, לכן אי אפשר ליצור מודעה חדשה. בחרו להחליף או להוסיף בתוך המודעה.' : 'הדרך שנבחרה לא אפשרית במודעה הזו', options: opts };
  let target: any = {};
  let mode: 'replace' | 'new_ad' = 'replace';
  if (opt.id === 'add') target = { kind: 'feed', action: 'add' };
  else if (opt.id === 'drop_rules') target = { kind: 'feed', action: 'add', dropRules: true };
  else if (opt.id === 'replace') {
    if (md.kind === 'flexible') {
      const pool = media.type === 'video' ? md.videos : md.hashes;
      const rid = String(b?.replaceId || pool[0] || '');
      if (!pool.includes(rid)) return { success: false, error: 'המדיה להחלפה לא נמצאה במודעה' };
      target = { kind: 'feed', action: 'replace', replaceId: rid };
    } else target = {};
  } else { mode = 'new_ad'; target = md.kind === 'flexible' ? { kind: 'feed', action: 'add', ...(md.placementRules ? { dropRules: true } : {}) } : {}; }
  const label = media.type === 'video' ? '🎬 מדיה מנצחת' : '🖼️ מדיה מנצחת';
  const res = mode === 'replace'
    ? await applyMediaToAd(adId, { mode: 'replace', media, target })
    : await applyMediaToAd(adId, { mode: 'new_ad', media, target, newAdName: `${ad.name} · ${label}`.slice(0, 200) });
  for (const k of [...cache.keys()]) if (k.startsWith(`${currentTenant()}|`)) cache.delete(k);
  try { const p = await kv(); if (p) await p.query(`DELETE FROM mk_stats_cache WHERE tenant_id = $1 AND key LIKE 'media:perf2:%'`, [currentTenant()]); } catch { /* ignore */ }
  return res.success ? { success: true, how: opt.id, inAd: mode === 'replace', newAdId: mode === 'new_ad' ? res.adId : undefined, adName: ad.name } : { success: false, error: res.error };
}

export function registerMediaPerfRoutes(app: express.Express) {
  app.get('/api/analyst/media', async (req, res) => {
    try {
      const until = DAY_RE.test(String(req.query.until || '')) ? String(req.query.until) : israelToday();
      const since = DAY_RE.test(String(req.query.since || '')) ? String(req.query.since) : shiftDay(until, -29);
      if (since > until) return res.json({ success: false, error: 'טווח תאריכים לא תקין' });
      const campaignId = String(req.query.campaignId || '').replace(/\D/g, '') || undefined;
      res.json({ success: true, ...(await mediaPerformance(since, until, campaignId, req.query.fresh === '1')) });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  // ▶️ to watch a video: its playable file when Meta gives it, else the ad's own preview (the video inside the ad)
  app.get('/api/analyst/video/:id', async (req, res) => {
    try {
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const vid = String(req.params.id).replace(/\D/g, '');
      const adIds = String(req.query.adIds || req.query.adId || '').split(',').map(x => x.replace(/\D/g, '')).filter(Boolean).slice(0, 5);
      let v = await gget(vid, creds.token, { fields: 'source,picture,title,length,permalink_url,created_time' });
      if (!v.ok) v = await gget(vid, creds.token, { fields: 'source,picture' });
      const d = v.ok ? v.data : {};
      let previewSrc: string | null = null, previewError = '';
      if (!d.source) {
        for (const adId of adIds) {
          for (const fmt of ['MOBILE_FEED_STANDARD', 'INSTAGRAM_STANDARD', 'DESKTOP_FEED_STANDARD']) {
            const p = await gget(`${adId}/previews`, creds.token, { ad_format: fmt });
            const body = String(p.data?.data?.[0]?.body || '');
            const m = body.match(/src="([^"]+)"/);
            if (m) { previewSrc = m[1].replace(/&amp;/g, '&'); break; }
            if (!p.ok) previewError = p.data?.error?.message || previewError;
          }
          if (previewSrc) break;
        }
      }
      res.json({ success: !!(d.source || previewSrc), source: d.source || null, poster: d.picture || null, title: d.title || '', lengthSec: d.length ? Math.round(Number(d.length) * 10) / 10 : null, created: d.created_time || null, url: fbLink(d.permalink_url), previewSrc,
        error: d.source || previewSrc ? undefined : (v.data?.error?.message || previewError || 'מטא לא נתנה לצפות בסרטון') });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  // thumbnails / links / size for a list of pictures (hashes) and videos — the opening page's ad cards
  app.post('/api/meta-ads/media-info', async (req, res) => {
    try {
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const hashes = [...new Set<string>((req.body?.hashes || []).map((h: any) => String(h).replace(/[^\w]/g, '')).filter(Boolean))].slice(0, 200);
      const videoIds = [...new Set<string>((req.body?.videoIds || []).map((v: any) => String(v).replace(/\D/g, '')).filter(Boolean))].slice(0, 100);
      const images: Record<string, any> = {};
      for (const [h, v] of await imageDetails(creds.token, creds.accountId, hashes)) images[h] = v;
      const videos: Record<string, any> = {};
      for (const [vid, v] of await videoDetails(creds.token, videoIds)) videos[vid] = v;
      res.json({ success: true, accountId: creds.accountId.replace(/\D/g, ''), images, videos });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.get('/api/analyst/media/attach-options', async (req, res) => {
    try { res.json(await attachOptions(String(req.query.adId || ''), req.query.type === 'video' ? 'video' : 'image')); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.post('/api/analyst/media/attach', async (req, res) => {
    try { res.json(await attachMedia(req.body || {})); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
