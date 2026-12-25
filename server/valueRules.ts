// 📊 Placement value rules in plain words (Haim, 2026-12-25 — the tab showed Meta's JSON: "a sane person shouldn't have
// to understand JSON; he needs to see how many percent for each placement and what his options are"; and "is it for all
// campaigns?"): percent per placement, and which ad sets each rule set works on.
//  GET  /api/value-rules                     sets: percent per placement + other rules in words + the ad sets using it
//  POST /api/value-rules { name, percents }  a new set (connected to nothing until a person connects it)
//  POST /api/value-rules/:id { percents }    the set's placement rules (other rules in it are kept as they are)
//  POST /api/value-rules/:id/adset { adsetId, on }   connect / disconnect one ad set
// Meta: POST /{set} replaces ALL its rules (one left out is removed), so the whole list is always written, without ids.
// INCREASE 1-1000, DECREASE 1-90, ≤10 rules, the first rule that matches wins. The exact names of Meta's PLACEMENT
// values aren't documented anywhere we could read: the ones already in the account are reused as they are, others are
// written in the same form (facebook_feed) and Meta's refusal is shown.
import type express from 'express';
import { gget, gpost, metaErr, readTarget, writeTarget, RULES_FIELD, rulesOf } from './campaignOptimizer.js';
import { adsCredsForCurrentBusiness, readEdge } from './metaAdsSnapshot.js';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';

export const PLACEMENTS = ['facebook_feed', 'facebook_stories', 'facebook_reels', 'facebook_marketplace', 'facebook_search', 'facebook_video',
  'instagram_feed', 'instagram_stories', 'instagram_reels', 'instagram_explore', 'audience_network'];
export function placementKey(raw: string): string {
  const s = String(raw).toLowerCase().replace(/[^a-z]+/g, '_');
  if (/audience_network|(^|_)an(_|$)/.test(s)) return 'audience_network';
  const p = /instagram|(^|_)ig(_|$)/.test(s) ? 'instagram' : /facebook|(^|_)fb(_|$)/.test(s) ? 'facebook' : '';
  const k = /reel/.test(s) ? 'reels' : /stor/.test(s) ? 'stories' : /market/.test(s) ? 'marketplace' : /search/.test(s) ? 'search' : /explore/.test(s) ? 'explore' : /video/.test(s) ? 'video' : /feed|stream/.test(s) ? 'feed' : '';
  const key = `${p}_${k}`;
  return PLACEMENTS.includes(key) ? key : String(raw);
}
const isPlacement = (r: any) => r.criterias.length === 1 && r.criterias[0].criteria_type === 'PLACEMENT';
const pctOf = (r: any) => (r.adjust_sign === 'DECREASE' ? -1 : 1) * Number(r.adjust_value || 0);
const TYPE_HE: Record<string, string> = { AGE: 'גיל', GENDER: 'מגדר', OS_TYPE: 'מערכת הפעלה', DEVICE_PLATFORM: 'מכשיר', LOCATION: 'אזור', PLACEMENT: 'מיקום', AUDIENCE_LABEL: 'קהל' };

export function percentsOf(rules: any[]): Record<string, number> {
  const out: Record<string, number> = {};
  // the first rule that names a placement is the one Meta uses
  for (const r of rules.filter(isPlacement)) for (const v of r.criterias[0].criteria_values) { const k = placementKey(v); if (!(k in out)) out[k] = pctOf(r); }
  return out;
}
export function buildRules(rules: any[], percents: Record<string, any>, known: { raw: string; type: string }[]): { error: string } | { rules: any[] } {
  const upper = known.length > 0 && known.every(k => k.raw === k.raw.toUpperCase());
  const rawOf = (key: string) => known.find(k => placementKey(k.raw) === key) || { raw: upper ? key.toUpperCase() : key, type: 'NONE' };
  const groups = new Map<number, string[]>();
  for (const [k, v] of Object.entries(percents || {})) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return { error: 'אחוז לא תקין' };
    if (!n) continue;
    if (n > 1000 || n < -90) return { error: 'אפשר להעלות עד 1000% ולהוריד עד 90%' };
    if (!PLACEMENTS.includes(k) && !known.some(x => placementKey(x.raw) === k)) return { error: `מיקום לא מוכר: ${k}` };
    groups.set(n, [...(groups.get(n) || []), k]);
  }
  const made = [...groups.entries()].map(([n, keys]) => ({
    name: `${keys.length} Placements (${n > 0 ? '+' : ''}${n}%)`, adjust_sign: n > 0 ? 'INCREASE' : 'DECREASE', adjust_value: Math.abs(n),
    criterias: [{ criteria_type: 'PLACEMENT', operator: 'CONTAINS', criteria_values: keys.map(k => rawOf(k).raw), criteria_value_types: keys.map(k => rawOf(k).type) }],
  }));
  const at = rules.findIndex(isPlacement);
  const other = rules.filter(r => !isPlacement(r));
  const pos = at < 0 ? other.length : rules.slice(0, at).filter(r => !isPlacement(r)).length;
  const all = [...other.slice(0, pos), ...made, ...other.slice(pos)];
  if (!all.length) return { error: 'צריך לפחות מיקום אחד עם אחוז. כדי לבטל את הכלל לגמרי, נתקו אותו מהסט.' };
  if (all.length > 10) return { error: 'מטא מרשה עד 10 כללים - השתמשו בפחות אחוזים שונים' };
  return { rules: all };
}
const knownIn = (sets: any[]) => sets.flatMap(s => s.rules).flatMap((r: any) => r.criterias).filter((c: any) => c.criteria_type === 'PLACEMENT')
  .flatMap((c: any) => c.criteria_values.map((raw: string, i: number) => ({ raw, type: c.criteria_value_types?.[i] || 'NONE' })));

async function readSets(creds: { token: string; accountId: string }) {
  const r = await gget(`${creds.accountId}/value_rule_set`, creds.token, { fields: `id,name,status,${RULES_FIELD}`, limit: '50' });
  if (!r.ok) return { error: metaErr(r.data), sets: [] as any[] };
  return { sets: (r.data?.data || []).filter((s: any) => s.status !== 'DELETED').map((s: any) => ({ id: String(s.id), name: s.name || String(s.id), status: s.status, rules: rulesOf(s) })) };
}
const log = async (type: string, id: string, name: string, campaignId: string | null, action: string, title: string, before: any, after: any, ok: boolean, error: string | null) => {
  const p = await ensureTables();
  await p.query(`INSERT INTO mk_changes (tenant_id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12)`,
    [currentTenant(), campaignId, type, id, name, action, title, JSON.stringify(before), JSON.stringify(after), ok ? 'done' : 'failed', error, currentUser()?.email || 'unknown']);
};

export function registerValueRuleRoutes(app: express.Express) {
  const route = (fn: (req: express.Request, creds: { token: string; accountId: string }) => Promise<any>, write = true) => async (req: express.Request, res: express.Response) => {
    try {
      if (write && !db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      res.json(await fn(req, creds));
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  };

  app.get('/api/value-rules', route(async (_req, creds) => {
    const [r, as] = await Promise.all([readSets(creds), readEdge(`${creds.accountId}/adsets`, creds.token, ['id', 'name', 'effective_status', 'campaign{id,name}', 'targeting', 'value_rule_set_id', 'value_rules_applied', 'bid_adjustments'])]);
    if (r.error) return { success: false, error: r.error };
    return {
      success: true, placements: PLACEMENTS, adsetsError: as.ok ? undefined : as.error,
      sets: r.sets.map(s => ({ id: s.id, name: s.name, status: s.status, readable: s.rules.length > 0 && s.rules.every((x: any) => x.criterias.length), percents: percentsOf(s.rules),
        other: s.rules.filter((x: any) => !isPlacement(x)).map((x: any) => `${pctOf(x) > 0 ? '+' : ''}${pctOf(x)}% · ${x.criterias.map((c: any) => `${TYPE_HE[c.criteria_type] || c.criteria_type}: ${c.criteria_values.join(', ')}`).join(' + ') || x.name}`) })),
      adsets: as.data.map((s: any) => ({ id: String(s.id), name: s.name, status: s.effective_status, campaign: s.campaign?.name || '', setId: s.value_rule_set_id && s.value_rules_applied !== false ? String(s.value_rule_set_id) : null, multipliers: !!s.bid_adjustments,
        platforms: s.targeting?.publisher_platforms || null, facebook: s.targeting?.facebook_positions || null, instagram: s.targeting?.instagram_positions || null })),
    };
  }, false));

  app.post('/api/value-rules', route(async (req, creds) => {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    if (!name) return { success: false, error: 'צריך שם לכלל' };
    const { sets, error } = await readSets(creds);
    if (error) return { success: false, error };
    const b = buildRules([], req.body?.percents, knownIn(sets));
    if ('error' in b) return { success: false, error: b.error };
    const w = await gpost(`${creds.accountId}/value_rule_set`, creds.token, { name, rules: JSON.stringify(b.rules) });
    return w.ok ? { success: true, id: w.data?.id ? String(w.data.id) : null } : { success: false, error: metaErr(w.data) };
  }));

  app.post('/api/value-rules/:id/adset', route(async (req, creds) => {
    const id = String(req.params.id).replace(/\D/g, ''), adsetId = String(req.body?.adsetId || '').replace(/\D/g, ''), on = !!req.body?.on;
    const [{ sets, error }, info, now] = await Promise.all([readSets(creds), gget(adsetId, creds.token, { fields: 'id,name,account_id,campaign_id' }), readTarget(creds.token, 'adset', adsetId)]);
    const set = sets.find(s => s.id === id);
    if (error || !set) return { success: false, error: error || 'הכלל לא נמצא בחשבון' };
    if (!info.ok || !now.ok) return { success: false, error: metaErr((info.ok ? now : info).data) };
    if (`act_${info.data.account_id}` !== creds.accountId) return { success: false, error: 'הסט לא שייך לחשבון המודעות של העסק' };
    if (on && now.data?.bid_adjustments) return { success: false, error: 'לסט הזה יש מכפילי הצעה ישנים - אי אפשר יחד עם כללי ערך' };
    const was = now.data?.value_rules_applied === false ? null : now.data?.value_rule_set_id ? String(now.data.value_rule_set_id) : null;
    if (was === (on ? id : null)) return { success: false, error: on ? 'הסט כבר מחובר לכלל הזה' : 'הסט כבר לא מחובר לכלל' };
    if (!on && was !== id) return { success: false, error: 'הסט מחובר היום לכלל אחר - רעננו את העמוד' };
    const after = { value_rule_set_id: on ? id : null };
    const w = await writeTarget(creds.token, 'adset', adsetId, now.data, after);
    const ok = w.ok && w.data?.success !== false;
    await log('adset', adsetId, info.data.name, String(info.data.campaign_id || ''), 'apply_value_rule_set', `${on ? 'חיבור' : 'ניתוק'} כלל אחוזים למיקומים: ${set.name}`, { value_rule_set_id: was }, after, ok, ok ? null : metaErr(w.data));
    return ok ? { success: true } : { success: false, error: metaErr(w.data) };
  }));

  app.post('/api/value-rules/:id', route(async (req, creds) => {
    const id = String(req.params.id).replace(/\D/g, '');
    const { sets, error } = await readSets(creds);
    const set = sets.find(s => s.id === id);
    if (error || !set) return { success: false, error: error || 'הכלל לא נמצא בחשבון' };
    if (!set.rules.length || set.rules.some((r: any) => !r.criterias.length)) return { success: false, error: 'מטא לא החזירה את פרטי הכלל, ולכן לא שינינו כלום' };
    const b = buildRules(set.rules, req.body?.percents, knownIn(sets));
    if ('error' in b) return { success: false, error: b.error };
    const w = await writeTarget(creds.token, 'value_rule_set', id, null, { rules: b.rules });
    let ok = w.ok && w.data?.success !== false, err = ok ? null : metaErr(w.data);
    if (ok) { // Meta may answer success and keep something else
      const back = await readTarget(creds.token, 'value_rule_set', id);
      const want = JSON.stringify(Object.entries(percentsOf(b.rules)).sort());
      if (back.ok && JSON.stringify(Object.entries(percentsOf(rulesOf(back.data))).sort()) !== want) { ok = false; err = 'מטא אישרה, אבל האחוזים שם לא כמו שביקשתם - רעננו ובדקו'; }
    }
    await log('value_rule_set', id, set.name, null, 'edit_value_rules', 'שינוי אחוזים למיקומים', { rules: set.rules }, { rules: b.rules }, ok, err);
    return ok ? { success: true } : { success: false, error: err };
  }));
}
