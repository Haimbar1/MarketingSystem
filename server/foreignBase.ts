// A base campaign from ANOTHER ad account (Haim, 2026-12-20 — the Pardes Hanna branch has no campaigns yet:
// "I want to pick Amirim's campaign"). The business's own token often sees other ad accounts too (the
// system user Sync covers both branches), so the builder lists their campaigns as bases as well
// (`foreignBases`, from `me/adaccounts`). Reading such a base is the same; publishing it into THIS
// business's account needs everything that belongs to the other account swapped (`localizeBase`):
//  - the Page → this business's FB_PAGE_ID (promoted object, every creative); the Instagram account is
//    found again from that Page;
//  - the lead form → a form of this business's Page (same name, else its newest active one);
//  - pictures → copied into this account's library (`adimages` copy_from), videos → uploaded again from
//    their source (`advideos` file_url) and waited for; the map is kept on the draft (context.foreignMap)
//    so a second "אשר והעלה" doesn't copy again;
//  - custom / lookalike audiences and placement value rules belong to the other account → left out (said
//    in the result). A pixel in the promoted object stays (the branches share one).
import { gget, metaErr } from './campaignOptimizer.js';
import { metaErrWithAccess } from './writeAccess.js';
import { tenantSecret } from './secrets.js';
import { adsCredsForTenant, pageCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { callPortal } from './switcher.js';
import { currentTenant, currentUser } from './tenant.js';

// never the optics' old account (CLAUDE.md)
const NEVER = new Set(['act_1114184800477395']);
type Post = (path: string, token: string, body: Record<string, any>) => Promise<{ ok: boolean; data: any }>;
export type ForeignMap = { images: Record<string, string>; videos: Record<string, { id: string; ready?: boolean; kept?: boolean }> };

const LEAD_TYPES = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'];
const leadsOf = (row: any) => {
  for (const t of LEAD_TYPES) { const a = (row?.actions || []).find((x: any) => x.action_type === t); if (a) return Number(a.value) || 0; }
  return 0;
};

export function foreignAllowed(accountId: string) { return !NEVER.has(accountId); }

// ---- the person's other businesses (Haim, same day — "give it Amirim's token, its own token surely won't
// see Amirim"): the businesses the portal says the signed-in person may open this module in. Their own
// ads token reads their campaigns; nothing is written with it. ----
const bizCache = new Map<string, { at: number; list: { id: string; name: string }[] }>();
export async function userOtherBusinesses(): Promise<{ id: string; name: string }[]> {
  const email = currentUser()?.email;
  if (!email || !process.env.SSO_SHARED_SECRET) return [];
  const hit = bizCache.get(email);
  let list = hit && Date.now() - hit.at < 300_000 ? hit.list : null;
  if (!list) {
    const r = await callPortal('tenants', email, { moduleKey: 'marketing' }).catch(() => null);
    list = (r?.ok && Array.isArray(r.data?.tenants) ? r.data.tenants : []).map((t: any) => ({ id: String(t.id ?? t.tenantId ?? ''), name: String(t.name || t.id || '') })).filter((t: any) => t.id);
    bizCache.set(email, { at: Date.now(), list: list! });
  }
  return list!.filter(t => t.id !== currentTenant());
}

async function accountCampaigns(accountId: string, token: string, kindOf: (st: any) => string, extra: Record<string, any>) {
  const [camps, ins, sets] = await Promise.all([
    gget(`${accountId}/campaigns`, token, { fields: 'id,name,objective,effective_status', limit: '100' }),
    gget(`${accountId}/insights`, token, { level: 'campaign', date_preset: 'last_30d', fields: 'campaign_id,spend,actions', limit: '200' }),
    gget(`${accountId}/adsets`, token, { fields: 'campaign_id,destination_type,optimization_goal', limit: '300' }),
  ]);
  if (!camps.ok) return { error: metaErr(camps.data), list: [] as any[] };
  const kinds = new Map<string, string>();
  for (const st of (sets.ok ? sets.data?.data || [] : [])) if (!kinds.has(String(st.campaign_id))) kinds.set(String(st.campaign_id), kindOf(st));
  const by = new Map<string, any>((ins.ok ? ins.data?.data || [] : []).map((r: any) => [String(r.campaign_id), r]));
  const list = (camps.data?.data || []).filter((c: any) => !['DELETED', 'ARCHIVED'].includes(String(c.effective_status)))
    .map((c: any) => ({ id: String(c.id), name: c.name, objective: c.objective, status: c.effective_status, spend30: Number(by.get(String(c.id))?.spend) || 0, leads30: leadsOf(by.get(String(c.id))), kind: kinds.get(String(c.id)) || 'other', accountId, foreign: true, ...extra }));
  return { list };
}

// the campaigns of the person's other businesses, each read with that business's own token
export async function otherBusinessBases(ownAccountId: string, kindOf: (st: any) => string): Promise<{ list: any[]; errs: string[] }> {
  const errs: string[] = [];
  const out: any[] = [];
  await Promise.all((await userOtherBusinesses()).slice(0, 6).map(async b => {
    const creds = await adsCredsForTenant(b.id).catch(() => null);
    if (!creds || creds.accountId === ownAccountId || !foreignAllowed(creds.accountId)) return;
    const r = await accountCampaigns(creds.accountId, creds.token, kindOf, { accountName: b.name, sourceTenant: b.id });
    if (r.error) errs.push(`${b.name}: ${r.error}`);
    out.push(...r.list);
  }));
  return { list: out, errs };
}

// Which token reads this base: a stored source business (a draft made earlier by someone allowed in both),
// else this business's own token if it can, else the first of the person's other businesses whose token can.
export async function baseReadCreds(campaignId: string, own: { token: string; accountId: string }, sourceTenant?: string | null): Promise<{ token: string; sourceTenant: string | null }> {
  if (sourceTenant && sourceTenant !== currentTenant()) {
    const c = await adsCredsForTenant(sourceTenant).catch(() => null);
    if (c) return { token: c.token, sourceTenant };
  }
  const mine = await gget(campaignId, own.token, { fields: 'id' });
  if (mine.ok && mine.data?.id) return { token: own.token, sourceTenant: null };
  for (const b of await userOtherBusinesses().catch(() => [])) {
    const c = await adsCredsForTenant(b.id).catch(() => null);
    if (!c) continue;
    const r = await gget(campaignId, c.token, { fields: 'id' });
    if (r.ok && r.data?.id) return { token: c.token, sourceTenant: b.id };
  }
  return { token: own.token, sourceTenant: null };
}

// the campaigns of the other ad accounts this token sees: `me/adaccounts`, the ad accounts of the Business
// Manager that owns this account (owned + client), and any account the person pasted (`extra`). Returns
// `why` when none was found, with Meta's own answers, so the screen can say what is missing.
export async function foreignBases(token: string, ownAccountId: string, kindOf: (st: any) => string, extra: string[] = []): Promise<{ list: any[]; why: string }> {
  const found = new Map<string, any>();
  const errs: string[] = [];
  const add = (a: any) => { if (a?.id && a.id !== ownAccountId && foreignAllowed(String(a.id)) && Number(a.account_status) !== 2 && !found.has(a.id)) found.set(a.id, a); };
  const me = await gget('me/adaccounts', token, { fields: 'id,name,account_status', limit: '50' });
  if (me.ok) (me.data?.data || []).forEach(add); else errs.push(`me/adaccounts: ${metaErr(me.data)}`);
  const own = await gget(ownAccountId, token, { fields: 'business{id,name}' });
  const biz = own.data?.business?.id;
  if (biz) {
    for (const edge of ['owned_ad_accounts', 'client_ad_accounts']) {
      const r = await gget(`${biz}/${edge}`, token, { fields: 'id,name,account_status', limit: '50' });
      if (r.ok) (r.data?.data || []).forEach(add); else errs.push(`${edge}: ${metaErr(r.data)}`);
    }
  }
  for (const x of extra) {
    const id = `act_${String(x).replace(/\D/g, '')}`;
    if (id === 'act_') continue;
    if (!foreignAllowed(id)) { errs.push(`${id}: החשבון הזה לא בשימוש`); continue; }
    const r = await gget(id, token, { fields: 'id,name,account_status' });
    if (r.ok && r.data?.id) { found.delete(r.data.id); add(r.data); } else errs.push(`${id}: ${metaErr(r.data)}`);
  }
  const accounts = [...found.values()].slice(0, 6);
  const out: any[] = [];
  await Promise.all(accounts.map(async (a: any) => {
    const [camps, ins, sets] = await Promise.all([
      gget(`${a.id}/campaigns`, token, { fields: 'id,name,objective,effective_status', limit: '100' }),
      gget(`${a.id}/insights`, token, { level: 'campaign', date_preset: 'last_30d', fields: 'campaign_id,spend,actions', limit: '200' }),
      gget(`${a.id}/adsets`, token, { fields: 'campaign_id,destination_type,optimization_goal', limit: '300' }),
    ]);
    if (!camps.ok) { errs.push(`${a.name || a.id}: ${metaErr(camps.data)}`); return; }
    const kinds = new Map<string, string>();
    for (const st of (sets.ok ? sets.data?.data || [] : [])) if (!kinds.has(String(st.campaign_id))) kinds.set(String(st.campaign_id), kindOf(st));
    const by = new Map<string, any>((ins.ok ? ins.data?.data || [] : []).map((r: any) => [String(r.campaign_id), r]));
    for (const c of camps.data?.data || []) {
      if (['DELETED', 'ARCHIVED'].includes(String(c.effective_status))) continue;
      out.push({ id: String(c.id), name: c.name, objective: c.objective, status: c.effective_status, spend30: Number(by.get(String(c.id))?.spend) || 0, leads30: leadsOf(by.get(String(c.id))), kind: kinds.get(String(c.id)) || 'other', accountId: String(a.id), accountName: a.name || a.id, foreign: true });
    }
  }));
  const why = out.length ? '' : (errs.length ? errs.join(' · ') : 'הטוקן של העסק לא רואה אף חשבון מודעות אחר');
  return { list: out.sort((x, y) => y.leads30 - x.leads30 || y.spend30 - x.spend30), why };
}

// every value under one of these keys, anywhere in the object
function collect(o: any, keys: string[], out = new Set<string>()): Set<string> {
  if (Array.isArray(o)) o.forEach(x => collect(x, keys, out));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
    if (keys.includes(k) && (typeof v === 'string' || typeof v === 'number') && String(v)) out.add(String(v));
    else collect(v, keys, out);
  }
  return out;
}
function swap(o: any, fn: (k: string, v: any) => any): any {
  if (Array.isArray(o)) return o.map(x => swap(x, fn));
  if (o && typeof o === 'object') {
    const r: any = {};
    for (const [k, v] of Object.entries(o)) {
      const nv = fn(k, v);
      if (nv === undefined) continue;
      r[k] = nv === v ? swap(v, fn) : nv;
    }
    return r;
  }
  return o;
}

// The tokens that may read / write this Page's lead forms, in order: the portal's Page token, the raw vault
// Page token, the Page token the ads token gives, the ads token. Meta wants pages_manage_ads to read
// `leadgen_forms` too — a token without it may answer an EMPTY list rather than an error (Haim, 2026-12-20:
// the form was copied, yet publishing said "no form on the page"), so an empty answer moves to the next token.
export async function pageFormTokens(pageId: string, adsToken?: string): Promise<{ label: string; token: string }[]> {
  const out: { label: string; token: string }[] = [];
  const add = (label: string, token?: string) => { if (token && !out.some(o => o.token === token)) out.push({ label, token }); };
  const pc = await pageCredsForCurrentBusiness().catch(() => null);
  add('טוקן הדף (FB_PAGE_ACCESS_TOKEN)', pc?.accessToken);
  add('טוקן הדף (FB_PAGE_ACCESS_TOKEN)', (await tenantSecret('FB_PAGE_ACCESS_TOKEN').catch(() => '')).trim());
  const ads = adsToken || (await tenantSecret('FB_ADS_ACCESS_TOKEN').catch(() => '')).trim();
  if (ads) {
    const via = await gget(pageId, ads, { fields: 'access_token' });
    if (via.ok) add('טוקן הדף דרך טוקן הפרסום', via.data?.access_token);
    add('טוקן הפרסום (FB_ADS_ACCESS_TOKEN)', ads);
  }
  return out;
}

// The Page's forms, read with the first token that sees any
export async function readPageForms(pageId: string, fields: string, adsToken?: string): Promise<{ forms: any[]; error?: string }> {
  let error = '';
  for (const t of await pageFormTokens(pageId, adsToken)) {
    const r = await gget(`${pageId}/leadgen_forms`, t.token, { fields, limit: '100' });
    if (!r.ok) { error = error || metaErr(r.data); continue; }
    const forms: any[] = r.data?.data || [];
    // a Page with more than 100 forms (Haim, 2026-12-25 - "I have millions of forms")
    let after = r.data?.paging?.next ? r.data?.paging?.cursors?.after : '';
    for (let i = 0; after && i < 9; i++) {
      const n = await gget(`${pageId}/leadgen_forms`, t.token, { fields, limit: '100', after });
      if (!n.ok) break;
      forms.push(...(n.data?.data || []));
      after = n.data?.paging?.next ? n.data?.paging?.cursors?.after : '';
    }
    if (forms.length) return { forms };
  }
  return { forms: [], error: error || undefined };
}

async function ownLeadForm(pageId: string, adsToken: string, wantName: string): Promise<{ id: string; name: string } | null> {
  const { forms: all } = await readPageForms(pageId, 'id,name,status,created_time', adsToken);
  const forms = all.filter((f: any) => String(f.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
  if (!forms.length) return null;
  const same = wantName && forms.find(f => String(f.name).trim() === wantName.trim());
  const pick = same || [...forms].sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)))[0];
  return { id: String(pick.id), name: String(pick.name || pick.id) };
}

// Swaps the other account's objects in `base` (in place) for this business's. `map` is the media already
// copied (kept on the draft). Returns { error } before anything is created, or { pending } while copied
// videos are still processing at Meta (try again in a minute), else notes for the result.
export async function localizeBase(base: any, opts: { token: string; readToken?: string; accountId: string; map: ForeignMap; post: Post; deadline: number }): Promise<{ error?: string; pending?: boolean; needForm?: string; notes: string[]; map: ForeignMap }> {
  const { token, accountId, map, post } = opts;
  const readToken = opts.readToken || token; // the source account's objects are read with its own token
  const notes: string[] = [];
  const foreignAcc = String(base.foreign?.accountId || '').replace(/^act_/, '');
  const ownPage = (await tenantSecret('FB_PAGE_ID').catch(() => '')).trim();
  if (!ownPage) return { error: 'כדי להעתיק קמפיין מחשבון אחר צריך את דף הפייסבוק של העסק (FB_PAGE_ID בפורטל)', notes, map };
  const creatives = base.baseAds.map((a: any) => a.creative || {});
  const foreignPages = collect([base.best?.promoted_object, creatives], ['page_id']);
  foreignPages.delete(ownPage);

  // the lead form
  const forms = collect(creatives, ['lead_gen_form_id']);
  let formId = '';
  if (forms.size) {
    const first = [...forms][0];
    const nm = await gget(first, readToken, { fields: 'name' });
    const form = await ownLeadForm(ownPage, token, nm.ok ? String(nm.data?.name || '') : '');
    if (!form) return { error: 'בדף הפייסבוק של העסק אין טופס לידים פעיל. אפשר להעתיק לכאן את הטופס של הקמפיין המקורי בלחיצה (הכפתור למטה), ואז "אשר והעלה" שוב.', needForm: first, notes, map };
    formId = form.id;
    notes.push(`טופס הלידים: "${form.name}" מהדף של העסק`);
  }

  // pictures: copied into this account's library
  for (const h of collect(creatives, ['hash', 'image_hash'])) {
    if (map.images[h]) continue;
    let r = await post(`${accountId}/adimages`, token, { copy_from: { source_account_id: foreignAcc, hash: h } });
    let nh = (Object.values(r.data?.images || {})[0] as any)?.hash;
    if (!r.ok || !nh) {
      // this token can't see the source account: the picture is downloaded (read with the source's token) and uploaded
      const src = await gget(`act_${foreignAcc}/adimages`, readToken, { hashes: JSON.stringify([h]), fields: 'hash,url,name' });
      const url = src.data?.data?.[0]?.url;
      if (url) {
        const bin = await fetch(url, { signal: AbortSignal.timeout(20000) }).then(x => (x.ok ? x.arrayBuffer() : null)).catch(() => null);
        if (bin) { r = await post(`${accountId}/adimages`, token, { bytes: Buffer.from(bin).toString('base64'), name: `copy_${h.slice(0, 8)}.jpg` }); nh = (Object.values(r.data?.images || {})[0] as any)?.hash; }
      }
    }
    if (!r.ok || !nh) return { error: `העתקת תמונה מהחשבון המקורי נכשלה: ${await metaErrWithAccess(r.data, token, accountId)}`, notes, map };
    map.images[h] = String(nh);
  }
  // videos: uploaded again from their source, then waited for
  for (const v of collect(creatives, ['video_id'])) {
    if (map.videos[v]) continue;
    const src = await gget(v, readToken, { fields: 'source,title' });
    if (!src.ok || !src.data?.source) { map.videos[v] = { id: v, kept: true, ready: true }; notes.push('סרטון אחד לא הועתק (מטא לא נתנה לקרוא אותו) - נשאר הסרטון המקורי'); continue; }
    const up = await post(`${accountId}/advideos`, token, { file_url: src.data.source, name: String(src.data.title || `copy ${v}`).slice(0, 100) });
    if (!up.ok || !up.data?.id) return { error: `העתקת סרטון מהחשבון המקורי נכשלה: ${await metaErrWithAccess(up.data, token, accountId)}`, notes, map };
    map.videos[v] = { id: String(up.data.id), ready: false };
  }
  while (Object.values(map.videos).some(x => !x.ready)) {
    for (const x of Object.values(map.videos).filter(x => !x.ready)) {
      const s = await gget(x.id, token, { fields: 'status' });
      const st = s.data?.status?.video_status;
      if (st === 'ready') x.ready = true;
      if (st === 'error') return { error: 'מטא לא הצליחה לעבד סרטון שהועתק מהחשבון המקורי', notes, map };
    }
    if (!Object.values(map.videos).some(x => !x.ready)) break;
    if (Date.now() > opts.deadline) return { pending: true, notes, map };
    await new Promise(r => setTimeout(r, 3000));
  }

  // swap them in
  const fix = (k: string, v: any) => {
    if (k === 'page_id' && foreignPages.has(String(v))) return ownPage;
    if (k === 'lead_gen_form_id' && formId) return formId;
    if ((k === 'hash' || k === 'image_hash') && map.images[String(v)]) return map.images[String(v)];
    if (k === 'video_id' && map.videos[String(v)]) return map.videos[String(v)].id;
    if (k === 'instagram_user_id' || k === 'instagram_actor_id') return undefined; // found again from this Page
    return v;
  };
  for (const a of base.baseAds) if (a.creative) a.creative = swap(a.creative, fix);
  const b = base.best;
  if (b.promoted_object) b.promoted_object = swap(b.promoted_object, fix);
  if (b.targeting) {
    const t = { ...b.targeting };
    if (t.custom_audiences?.length || t.excluded_custom_audiences?.length) notes.push('קהלים מותאמים / דומים שייכים לחשבון המקורי - לא הועתקו');
    delete t.custom_audiences; delete t.excluded_custom_audiences;
    b.targeting = t;
  }
  if (b.value_rule_set_id) { notes.push('כללי הערך למיקומים שייכים לחשבון המקורי - לא הועתקו (אפשר להוסיף ב"שינוי ידני")'); delete b.value_rule_set_id; delete b.value_rules_applied; }
  base.ownPageId = ownPage;
  return { notes, map };
}
