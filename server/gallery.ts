// 🖼️ The gallery (Haim, 2026-12-12 — "pictures we create should go into a gallery even if we don't use
// them, and the suggestions should be able to use gallery pictures — suggest the ones that fit, and by
// their past results"). mk_gallery = every picture the creative agent made or resized (all already in the
// ad account's image library, so any of them can go into an ad by its hash). The gallery shown / given to
// the agent = those + every picture that ran in the account's ads in the last 90 days, each with its Meta
// results: a single-picture ad's numbers belong to its picture; a flexible ad's come per picture from
// Meta's `image_asset` breakdown. Leads are Meta's (the CRM counts by ad name only). 30-minute cache.
import express from 'express';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { adsCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { readEdge } from './metaAdsSnapshot.js';
import { gget, metrics, ilsPerUnit } from './campaignOptimizer.js';

let ready = false;
export async function ensureGallery() {
  const p = await ensureTables();
  if (ready) return p;
  await p.query(`
    CREATE TABLE IF NOT EXISTS mk_gallery (
      id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, hash TEXT NOT NULL, url TEXT, aspect TEXT, width INT, height INT,
      source TEXT NOT NULL DEFAULT 'ai', title TEXT, prompt TEXT, job_id BIGINT, created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, hash)
    );`);
  ready = true;
  return p;
}

export const aspectOf = (w: number, h: number) => {
  if (!w || !h) return '';
  const r = w / h;
  return Math.abs(r - 1) < 0.05 ? '1:1' : Math.abs(r - 0.8) < 0.05 ? '4:5' : Math.abs(r - 0.5625) < 0.05 ? '9:16' : r > 1.7 ? '1.91:1' : `${w}×${h}`;
};

export async function addToGallery(g: { hash: string; url?: string | null; aspect?: string; width?: number; height?: number; source: 'ai' | 'resize' | 'upload'; title?: string; prompt?: string; jobId?: number }) {
  if (!db() || !g.hash) return;
  try {
    const p = await ensureGallery();
    await p.query(
      `INSERT INTO mk_gallery (tenant_id, hash, url, aspect, width, height, source, title, prompt, job_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (tenant_id, hash) DO UPDATE SET url = COALESCE(EXCLUDED.url, mk_gallery.url)`,
      [currentTenant(), g.hash, g.url || null, g.aspect || null, g.width || null, g.height || null, g.source, (g.title || '').slice(0, 120), (g.prompt || '').slice(0, 1500), g.jobId || null, currentUser()?.email || 'מערכת'],
    );
    cache.delete(currentTenant());
  } catch (e: any) { console.warn('[gallery] add failed:', e?.message); }
}

type Perf = { spendIls: number; leads: number; cplIls: number | null; ads: string[]; active: number };
const cache = new Map<string, { at: number; list: any[] }>();
const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>(r => setTimeout(() => r(fallback), ms))]);

function hashesOf(creative: any): { hashes: string[]; flexible: boolean } {
  const afs = creative?.asset_feed_spec, ld = creative?.object_story_spec?.link_data || {};
  const set = new Set<string>();
  (afs?.images || []).forEach((x: any) => x?.hash && set.add(String(x.hash)));
  if (ld.image_hash) set.add(String(ld.image_hash));
  (ld.child_attachments || []).forEach((x: any) => x?.image_hash && set.add(String(x.image_hash)));
  return { hashes: [...set], flexible: (afs?.images || []).length > 1 || (ld.child_attachments || []).length > 1 };
}

async function performance(token: string, accountId: string, rate: number): Promise<Map<string, Perf>> {
  const out = new Map<string, Perf>();
  const [ads, byAd, byImage] = await Promise.all([
    readEdge(`${accountId}/ads`, token, ['id', 'effective_status', 'creative{asset_feed_spec,object_story_spec}'], { limit: '200' }),
    readEdge(`${accountId}/insights`, token, ['ad_id', 'spend', 'actions'], { level: 'ad', date_preset: 'last_90d', limit: '500' }),
    readEdge(`${accountId}/insights`, token, ['ad_id', 'spend', 'actions'], { level: 'ad', date_preset: 'last_90d', breakdowns: 'image_asset', limit: '500' }),
  ]);
  const add = (hash: string, adId: string, row: any, active: boolean) => {
    const m = metrics(row); if (!m) return;
    const p = out.get(hash) || { spendIls: 0, leads: 0, cplIls: null, ads: [], active: 0 };
    p.spendIls += m.spend * rate; p.leads += m.leads;
    if (!p.ads.includes(adId)) { p.ads.push(adId); if (active) p.active++; }
    out.set(hash, p);
  };
  const adRow = new Map<string, any>((byAd.data || []).map((r: any) => [String(r.ad_id), r]));
  const imgRows = new Map<string, any[]>();
  for (const r of byImage.data || []) { const k = String(r.ad_id); imgRows.set(k, [...(imgRows.get(k) || []), r]); }
  for (const ad of ads.data || []) {
    const id = String(ad.id), active = ad.effective_status === 'ACTIVE';
    const { hashes, flexible } = hashesOf(ad.creative);
    if (!hashes.length) continue;
    if (flexible && imgRows.has(id)) { for (const r of imgRows.get(id)!) { const h = String(r.image_asset?.hash || ''); if (hashes.includes(h)) add(h, id, r, active); } }
    else if (hashes.length === 1 && adRow.has(id)) add(hashes[0], id, adRow.get(id), active);
    else for (const h of hashes) { const p = out.get(h) || { spendIls: 0, leads: 0, cplIls: null, ads: [], active: 0 }; if (!p.ads.includes(id)) { p.ads.push(id); if (active) p.active++; } out.set(h, p); }
  }
  for (const p of out.values()) { p.spendIls = Math.round(p.spendIls); p.cplIls = p.leads ? Math.round(p.spendIls / p.leads) : null; }
  return out;
}

// the gallery with results, best first: pictures that brought leads (cheapest lead first), then the rest, newest first
export async function galleryList(force = false): Promise<any[]> {
  const hit = cache.get(currentTenant());
  if (!force && hit && Date.now() - hit.at < 30 * 60000) return hit.list;
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const own = db() ? (await (await ensureGallery()).query(`SELECT * FROM mk_gallery WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 300`, [currentTenant()])).rows : [];
  const acct = await gget(creds.accountId, creds.token, { fields: 'currency' });
  const rate = (await ilsPerUnit(String(acct.data?.currency || 'ILS'))) || 1;
  const perf = await within(performance(creds.token, creds.accountId, rate), 25000, new Map<string, Perf>());
  const items = new Map<string, any>();
  for (const g of own) items.set(g.hash, { hash: g.hash, url: g.url, aspect: g.aspect, width: g.width, height: g.height, source: g.source, title: g.title, prompt: g.prompt, createdAt: g.created_at });
  // pictures that ran but aren't ours yet: their url / size from the library (the 60 with most spend)
  const ran = [...perf.entries()].filter(([h, p]) => !items.has(h) && p.spendIls > 0).sort((a, b) => b[1].spendIls - a[1].spendIls).slice(0, 60).map(([h]) => h);
  if (ran.length) {
    const im = await gget(`${creds.accountId}/adimages`, creds.token, { hashes: JSON.stringify(ran), fields: 'hash,url,width,height,name,created_time' });
    for (const x of im.data?.data || []) items.set(String(x.hash), { hash: String(x.hash), url: x.url, aspect: aspectOf(Number(x.width), Number(x.height)), width: Number(x.width), height: Number(x.height), source: 'meta', title: x.name || '', createdAt: x.created_time });
  }
  const list = [...items.values()].map(i => ({ ...i, perf: perf.get(i.hash) || null }));
  list.sort((a, b) => {
    const la = a.perf?.leads || 0, lb = b.perf?.leads || 0;
    if (!!la !== !!lb) return lb ? 1 : -1;
    if (la && lb) return (a.perf.cplIls || 1e9) - (b.perf.cplIls || 1e9);
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  cache.set(currentTenant(), { at: Date.now(), list });
  return list;
}

// a short version for the AI
export const galleryForAi = (list: any[]) => list.slice(0, 24).map(g => ({
  hash: g.hash, aspect: g.aspect, source: g.source, about: (g.title || g.prompt || '').slice(0, 160),
  spendIls: g.perf?.spendIls ?? 0, leads: g.perf?.leads ?? 0, cplIls: g.perf?.cplIls ?? null, inAds: g.perf?.ads?.slice(0, 6) || [], activeAds: g.perf?.active || 0,
}));

export function registerGalleryRoutes(app: express.Express) {
  app.get('/api/gallery', async (req, res) => {
    try { res.json({ success: true, items: await galleryList(req.query.fresh === '1') }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
