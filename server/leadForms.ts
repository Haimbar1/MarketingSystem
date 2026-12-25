// 📋 Lead forms of the business's Page (Haim, 2026-12-20 — Pardes Hanna's page had no lead form, so a
// campaign copied from Amirim couldn't be uploaded: "can we do it from our module — manage forms too?").
//  GET  /api/lead-forms[?others=1]   the Page's forms (status, leads, questions) [+ the forms of the
//                                     person's other businesses, each read with that business's Page token]
//  POST /api/lead-forms/copy { formId, sourceTenant?, draftId? }   a copy of a form on THIS business's Page:
//        read with the source business's token (a business the portal lets the person open, or the one a
//        draft was built from), created with this Page's token, the same name (so the builder finds it).
//        Meta's create call is picky: tried in full, then without the thank-you page / intro card / custom
//        disclaimer, then only name + questions + privacy policy; what was left out is said in `notes`.
//  POST /api/lead-forms/:id/status { status: ACTIVE | ARCHIVED }   only a form of this Page.
//  POST /api/lead-forms/archive { ids }  several at once; a form a running ad uses is refused.
//  POST /api/lead-forms/delete { ids }  archived forms no ad uses, asked of Meta as status DELETED (it may refuse; read back)
//  GET  /api/lead-forms/:id/full · POST /api/lead-forms/:id/duplicate { edits }   a copy on the same Page with other words
//  POST /api/lead-forms/:id/attach { adId }   that ad uses this form from now on (replace_creative, undoable)
// The list says which ads use each form and when its last lead came (Haim, 2026-12-25 - "I have millions of forms,
// all active, I don't know which one works"), and what in it can cost leads (formRisks.ts: SMS code, higher intent...).
// Meta keeps a form's questions fixed once it got leads; editing = a new copy, so there is no "edit".
import type express from 'express';
import { gget, metaErr } from './campaignOptimizer.js';
import { pageCredsForCurrentBusiness, pageCredsForTenant, adsCredsForCurrentBusiness, adsCredsForTenant } from './metaAdsSnapshot.js';
import { userOtherBusinesses, pageFormTokens, readPageForms } from './foreignBase.js';
import { db, ensureTables } from './db.js';
import { currentTenant } from './tenant.js';
import { readEdge } from './metaAdsSnapshot.js';
import { applyMediaToAd } from './adMedia.js';
import { formOtp, pageFormRisks, risksOf } from './formRisks.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
async function post(path: string, token: string, body: Record<string, any>) {
  const form: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== null) form[k] = typeof v === 'string' ? v : JSON.stringify(v);
  try {
    const r = await fetch(`${GRAPH}/${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...form, access_token: token }), signal: AbortSignal.timeout(30000) });
    return { ok: r.ok, data: (await r.json().catch(() => ({}))) as any };
  } catch (e: any) { return { ok: false, data: { error: { message: e?.message || 'network' } } }; }
}

const LIST_FIELDS = 'id,name,status,locale,created_time,leads_count,questions{type,label,key}';
function formRows(list: any[]) {
  return list.filter((f: any) => f.status !== 'DELETED').map((f: any) => ({
    id: String(f.id), name: f.name, status: f.status, locale: f.locale, created: f.created_time, leads: f.leads_count ?? null,
    questions: (f.questions || []).map((q: any) => q.label || q.type),
  })).sort((a: any, b: any) => String(b.created).localeCompare(String(a.created)));
}
// another business's Page, read with its own token
async function pageForms(pageId: string, token: string) {
  const r = await gget(`${pageId}/leadgen_forms`, token, { fields: LIST_FIELDS, limit: '100' });
  if (!r.ok) return { error: metaErr(r.data), forms: [] as any[] };
  return { forms: formRows(r.data?.data || []) };
}
// this business's Page, read with every token that may see its forms
async function ownPageForms(pageId: string) {
  const r = await readPageForms(pageId, LIST_FIELDS);
  return { forms: formRows(r.forms), error: r.error };
}

// a form read in full; a field Meta doesn't know is dropped and asked again
const FULL = ['name', 'questions{key,label,type,options,inline_context}', 'privacy_policy_url', 'follow_up_action_url', 'locale',
  'thank_you_page{title,body,button_type,button_text,website_url,business_phone_number,country_code}',
  'context_card{title,style,content,button_text}', 'legal_content{privacy_policy{url,link_text},custom_disclaimer{title,body,checkboxes{key,text,is_required,is_checked_by_default}}}',
  'is_optimized_for_quality', 'question_page_custom_headline', 'block_display_for_non_targeted_viewer'];
async function readForm(formId: string, tokens: string[]): Promise<{ form?: any; error?: string }> {
  let last = '';
  for (const t of tokens) {
    let fields = [...FULL];
    for (let i = 0; i < 6; i++) {
      const r = await gget(formId, t, { fields: fields.join(',') });
      if (r.ok && r.data?.name) return { form: r.data };
      last = metaErr(r.data);
      const bad = String(r.data?.error?.message || '').match(/nonexisting field \(([^)]+)\)/)?.[1];
      if (!bad) break;
      const next = fields.filter(f => !f.startsWith(bad) && !f.includes(bad));
      if (next.length === fields.length) break;
      fields = next;
    }
    // a nested field Meta refuses: the privacy policy on its own, then the basics
    const lc = await gget(formId, t, { fields: 'name,questions{key,label,type,options},privacy_policy_url,locale,follow_up_action_url' });
    if (lc.ok && lc.data?.name) {
      const pp = await gget(formId, t, { fields: 'legal_content{privacy_policy{url,link_text}}' });
      if (pp.ok && pp.data?.legal_content) lc.data.legal_content = pp.data.legal_content;
      return { form: lc.data };
    }
  }
  return { error: last || 'לא הצלחנו לקרוא את הטופס' };
}

function questionsOf(f: any) {
  return (f.questions || []).map((q: any) => {
    const o: any = { type: q.type };
    if (q.key) o.key = q.key;
    // label / options only on custom questions — Meta refuses them on its standard ones (#100/1892063)
    const custom = q.type === 'CUSTOM';
    if (custom && q.label) o.label = q.label;
    if (custom && Array.isArray(q.options) && q.options.length) o.options = q.options.map((x: any) => ({ key: x.key, value: x.value }));
    if (q.inline_context) o.inline_context = q.inline_context;
    return o;
  });
}

// ---- which form is really in use ----
type FormAd = { id: string; name: string; campaign: string; running: boolean; formIds: string[] };
const formIdsIn = (o: any, out = new Set<string>()): Set<string> => {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'lead_gen_form_id' && v) out.add(String(v)); else formIdsIn(v, out); }
  return out;
};
// every ad of the account (paused too; not the deleted / archived) that opens a lead form
async function formAds(): Promise<{ ads: FormAd[]; error?: string }> {
  const creds = await adsCredsForCurrentBusiness().catch(() => null);
  if (!creds) return { ads: [], error: 'חסר טוקן פרסום של פייסבוק בפורטל' };
  const r = await readEdge(`${creds.accountId}/ads`, creds.token, ['id', 'name', 'effective_status', 'campaign{name}', 'creative{object_story_spec,asset_feed_spec}'], { limit: '50' });
  if (!r.ok) return { ads: [], error: r.error || 'מטא לא החזירה את המודעות' };
  return { ads: r.data.map((a: any) => ({ id: String(a.id), name: a.name, campaign: a.campaign?.name || '', running: ['ACTIVE', 'PENDING_REVIEW', 'IN_PROCESS', 'WITH_ISSUES', 'PREAPPROVED'].includes(String(a.effective_status)), formIds: [...formIdsIn(a.creative)] })).filter(a => a.formIds.length) };
}
// when each form got its last lead (only the date is asked for) - also shows a form used outside this ad account
async function lastLeads(ids: string[], tokens: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  let good = '';
  const one = async (id: string) => {
    for (const t of good ? [good] : tokens) {
      const r = await gget(`${id}/leads`, t, { fields: 'created_time', limit: '1' });
      if (r.ok) { good = t; out[id] = r.data?.data?.[0]?.created_time || null; return; }
    }
  };
  if (ids[0]) await one(ids[0]);
  if (!good) return out; // no token may read leads: not known
  for (let i = 1; i < ids.length; i += 10) await Promise.all(ids.slice(i, i + 10).map(one));
  return out;
}

export type FormEdits = { name: string; headline?: string; introTitle?: string; introLines?: string[]; introButton?: string; thanksTitle?: string; thanksBody?: string; labels?: Record<string, string>; higherIntent?: boolean; dropQuestions?: number[]; dropDisclaimer?: boolean };
function applyEdits(form: any, e: FormEdits) {
  const s = (v: any, max: number) => String(v ?? '').trim().slice(0, max);
  form.name = s(e.name, 200);
  if (e.headline !== undefined) { if (s(e.headline, 200)) form.question_page_custom_headline = s(e.headline, 200); else delete form.question_page_custom_headline; }
  const lines = (e.introLines || []).map(x => s(x, 400)).filter(Boolean);
  if (form.context_card || (s(e.introTitle, 60) && lines.length)) {
    const c = form.context_card || { style: 'PARAGRAPH_STYLE' };
    if (s(e.introTitle, 60)) c.title = s(e.introTitle, 60);
    if (lines.length) c.content = c.style === 'LIST_STYLE' ? lines : [lines.join('\n')];
    if (s(e.introButton, 30)) c.button_text = s(e.introButton, 30);
    form.context_card = c;
  }
  if (form.thank_you_page) {
    if (s(e.thanksTitle, 60)) form.thank_you_page.title = s(e.thanksTitle, 60);
    if (s(e.thanksBody, 500)) form.thank_you_page.body = s(e.thanksBody, 500);
  }
  // the questions' keys stay, so the CRM keeps reading the answers the same way
  for (const [i, l] of Object.entries(e.labels || {})) { const q = form.questions?.[Number(i)]; if (q?.type === 'CUSTOM' && s(l, 300)) q.label = s(l, 300); }
  // what costs leads: the review screen, extra questions (the phone always stays), consent boxes one must tick
  if (typeof e.higherIntent === 'boolean') form.is_optimized_for_quality = e.higherIntent;
  if (Array.isArray(e.dropQuestions) && e.dropQuestions.length) form.questions = (form.questions || []).filter((q: any, i: number) => q.type === 'PHONE' || !e.dropQuestions!.map(Number).includes(i));
  if (e.dropDisclaimer && form.legal_content) delete form.legal_content.custom_disclaimer;
}

export async function copyForm(formId: string, sourceTenant: string | null, privacyUrl = '', edits: FormEdits | null = null): Promise<any> {
  const pc = await pageCredsForCurrentBusiness().catch(() => null);
  if (!pc) return { success: false, error: 'חסר דף הפייסבוק של העסק בפורטל (FB_PAGE_ID + FB_PAGE_ACCESS_TOKEN)' };
  const tokens: string[] = [];
  if (sourceTenant) {
    const sp = await pageCredsForTenant(sourceTenant).catch(() => null);
    const sa = await adsCredsForTenant(sourceTenant).catch(() => null);
    if (sp) tokens.push(sp.accessToken);
    if (sa) tokens.push(sa.token);
  }
  tokens.push(pc.accessToken);
  const own = await adsCredsForCurrentBusiness().catch(() => null);
  if (own) tokens.push(own.token);
  if (edits) for (const t of await pageFormTokens(pc.pageId, own?.token)) if (!tokens.includes(t.token)) tokens.push(t.token);
  const { form, error } = await readForm(formId, tokens);
  if (!form) return { success: false, error: `קריאת הטופס המקורי נכשלה: ${error}` };
  if (edits) applyEdits(form, edits);
  // the privacy policy: the old field, else legal_content (newer forms), else what the person typed
  const pp = form.legal_content?.privacy_policy;
  const ppUrl = String(form.privacy_policy_url || pp?.url || privacyUrl || '').trim();
  if (!/^https?:\/\//i.test(ppUrl)) return { success: false, needPrivacy: true, error: 'לא מצאנו בטופס המקורי קישור למדיניות פרטיות, ומטא לא יוצרת טופס בלעדיו. הדביקו קישור למדיניות הפרטיות של העסק (למשל מהאתר) ונסו שוב.' };
  const minimal: Record<string, any> = {
    name: form.name, questions: questionsOf(form), locale: form.locale || 'he_IL',
    privacy_policy: { url: ppUrl, link_text: pp?.link_text || 'מדיניות פרטיות' },
  };
  if (form.follow_up_action_url) minimal.follow_up_action_url = form.follow_up_action_url;
  // never with a phone code (Haim: SMS verification emptied a campaign); read back below, what Meta really made is said
  const middle: Record<string, any> = { ...minimal, is_phone_sms_verify_enabled: false };
  if (form.question_page_custom_headline) middle.question_page_custom_headline = form.question_page_custom_headline;
  if (form.is_optimized_for_quality != null) middle.is_optimized_for_quality = !!form.is_optimized_for_quality;
  if (form.block_display_for_non_targeted_viewer != null) middle.block_display_for_non_targeted_viewer = !!form.block_display_for_non_targeted_viewer;
  const full: Record<string, any> = { ...middle };
  if (form.thank_you_page) { const { id: _i, ...t } = form.thank_you_page; full.thank_you_page = t; }
  if (form.context_card) { const { id: _i, ...c } = form.context_card; full.context_card = c; }
  if (form.legal_content?.custom_disclaimer) full.custom_disclaimer = form.legal_content.custom_disclaimer;
  const notes: string[] = [];
  // the tokens that may create it: the Page's own token (from the portal's Page token), the Page token the
  // ads token gives, the ads token itself — Meta wants pages_manage_ads on the one that writes
  const writers = await pageFormTokens(pc.pageId, own?.token);
  // already on the Page (an earlier copy) — use it, don't make a second one
  const existing = (await readPageForms(pc.pageId, 'id,name,status', own?.token)).forms
    .find((f: any) => String(f.name).trim() === String(form.name).trim() && String(f.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
  if (existing && edits) return { success: false, error: `כבר יש טופס פעיל בשם "${form.name}" - תנו לטופס החדש שם אחר` };
  if (existing) return { success: true, id: String(existing.id), name: form.name, existed: true, notes: ['הטופס כבר קיים בדף של העסק - משתמשים בו'] };
  let lastErr = '';
  let perm = false;
  let otherErr = ''; // a token that was allowed but Meta refused the form itself — that is the real problem
  for (const w of writers) {
    let refused = false;
    for (const [body, left] of [[full, ''], [middle, 'עמוד התודה, כרטיס הפתיחה וההצהרה המשפטית'], [minimal, 'כל מה שמעבר לשאלות ולמדיניות הפרטיות']] as [Record<string, any>, string][]) {
      const r = await post(`${pc.pageId}/leadgen_forms`, w.token, body);
      if (r.ok && r.data?.id) {
        if (left) notes.push(`מטא לא קיבלה את ${left} כמו במקור - הטופס נוצר בלעדיהם (אפשר להשלים בספריית הטפסים בדף)`);
        if (body.is_optimized_for_quality) notes.push('הטופס הוא "כוונה גבוהה" - יש בו מסך אישור נוסף לפני השליחה');
        const otp = await formOtp(String(r.data.id), writers.map(x => x.token));
        if (otp && otp !== 'NOT_ENABLED') notes.push('שימו לב: מטא יצרה את הטופס עם אימות SMS. אל תחברו אותו למודעה לפני שמכבים את זה בספריית הטפסים');
        else if (!otp) notes.push('ביקשנו טופס בלי אימות SMS, אבל מטא לא אישרה שזה כבוי - בדקו בספריית הטפסים');
        return { success: true, id: String(r.data.id), name: form.name, notes };
      }
      lastErr = metaErr(r.data);
      if (Number(r.data?.error?.code) === 200) { perm = true; refused = true; break; } // a permission: the next token, not a smaller form
    }
    if (!refused && lastErr && !otherErr) otherErr = lastErr;
  }
  if (otherErr) return { success: false, error: `יצירת הטופס בדף נכשלה: ${otherErr}` };
  if (!perm) return { success: false, error: `יצירת הטופס בדף נכשלה: ${lastErr}` };
  // which token is missing what (Haim, 2026-12-20 — "Requires pages_manage_ads permission")
  const lines: string[] = [];
  for (const w of writers) {
    const [me, dbg] = await Promise.all([gget('me', w.token, { fields: 'id,name' }), gget('debug_token', w.token, { input_token: w.token })]);
    const scopes: string[] = dbg.data?.data?.scopes || [];
    lines.push(`• ${w.label}: שייך ל-"${me.data?.name || '?'}"${scopes.length ? ` · ${scopes.includes('pages_manage_ads') ? '✅ יש' : '❌ אין'} pages_manage_ads` : ''}`);
  }
  return { success: false, error: `יצירת הטופס בדף נכשלה: ${lastErr}\n\n🔍 בדיקה - אף טוקן לא הורשה ליצור טופס בדף:\n${lines.join('\n')}\n\n`
    + 'מה צריך: משתמש המערכת של אחד הטוקנים צריך תפקיד על הדף עם "Ads" (יצירת מודעות) ו-"Leads" (Business Settings ← Accounts ← Pages ← הדף ← Assign people), '
    + 'והטוקן שלו צריך לכלול pages_manage_ads (וגם leads_retrieval, pages_show_list, pages_read_engagement). אם חסרה ההרשאה בטוקן - יוצרים טוקן חדש למשתמש המערכת עם ההרשאות האלה ושומרים אותו בפורטל ב"מזהים וחיבורים". '
    + 'אפשר גם ליצור את הטופס ידנית: ספריית הטפסים של הדף ← שכפול הטופס.' };
}

export function registerLeadFormRoutes(app: express.Express) {
  app.get('/api/lead-forms', async (req, res) => {
    try {
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל (FB_PAGE_ID + FB_PAGE_ACCESS_TOKEN)' });
      const mine = await ownPageForms(pc.pageId);
      const others: any[] = [];
      if (req.query.others) {
        for (const b of (await userOtherBusinesses()).slice(0, 6)) {
          const sp = await pageCredsForTenant(b.id).catch(() => null);
          if (!sp || sp.pageId === pc.pageId) continue;
          const r = await pageForms(sp.pageId, sp.accessToken);
          others.push({ tenantId: b.id, name: b.name, forms: r.forms.filter((f: any) => f.status === 'ACTIVE'), error: r.error });
        }
      }
      const active = mine.forms.filter((f: any) => f.status === 'ACTIVE').map((f: any) => f.id);
      const [use, last, risks] = await Promise.all([formAds(), pageFormTokens(pc.pageId).then(ts => lastLeads(active.slice(0, 200), ts.map(t => t.token))).catch(() => ({} as Record<string, string | null>)),
        pageFormTokens(pc.pageId).then(ts => pageFormRisks(pc.pageId, ts.map(t => t.token))).catch(() => ({} as Record<string, any>))]);
      const forms = mine.forms.map((f: any) => ({ ...f, ads: use.ads.filter(a => a.formIds.includes(f.id)).map(({ formIds: _f, ...a }) => a), lastLead: last[f.id], risks: risks[f.id] || [] }));
      res.json({ success: true, pageId: pc.pageId, forms, ads: use.ads.map(({ formIds, ...a }) => ({ ...a, formId: formIds[0], formIds })), usageError: use.error, error: mine.error, others });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/lead-forms/copy', async (req, res) => {
    try {
      const formId = String(req.body?.formId || '').replace(/\D/g, '');
      if (!formId) return res.json({ success: false, error: 'חסר טופס' });
      let source: string | null = null;
      const draftId = Number(req.body?.draftId) || 0;
      if (draftId && db()) {
        // the business a draft was built from (checked when the draft was made)
        const p = await ensureTables();
        const r = await p.query(`SELECT context FROM mk_drafts WHERE id = $1 AND tenant_id = $2`, [draftId, currentTenant()]).catch(() => ({ rows: [] as any[] }));
        source = r.rows[0]?.context?.foreign?.sourceTenant || null;
      }
      const want = String(req.body?.sourceTenant || '');
      if (!source && want) {
        if (!(await userOtherBusinesses()).some(b => b.id === want)) return res.json({ success: false, error: 'אין לך גישה לעסק הזה' });
        source = want;
      }
      res.json(await copyForm(formId, source, String(req.body?.privacyUrl || '').slice(0, 500)));
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // several to the archive; checked again here: never one a running ad uses, never without knowing
  app.post('/api/lead-forms/archive', async (req, res) => {
    try {
      const ids: string[] = [...new Set<string>((Array.isArray(req.body?.ids) ? req.body.ids : []).map((x: any) => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 25);
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל' });
      if (!ids.length) return res.json({ success: false, error: 'לא סומנו טפסים' });
      const [mine, use, tokens] = await Promise.all([ownPageForms(pc.pageId), formAds(), pageFormTokens(pc.pageId)]);
      if (use.error) return res.json({ success: false, error: `לא העברנו כלום לארכיון - לא הצלחנו לבדוק באילו טפסים המודעות משתמשות: ${use.error}` });
      const one = async (id: string) => {
        const f = mine.forms.find((x: any) => x.id === id);
        if (!f) return { id, ok: false, error: 'הטופס לא שייך לדף של העסק' };
        const ad = use.ads.find(a => a.running && a.formIds.includes(id));
        if (ad) return { id, name: f.name, ok: false, error: `מודעה פעילה משתמשת בו: "${ad.name}"` };
        let r: any = null;
        for (const t of tokens) { r = await post(id, t.token, { status: 'ARCHIVED' }); if (r.ok) break; }
        return { id, name: f.name, ok: !!r?.ok, error: r?.ok ? undefined : metaErr(r?.data) };
      };
      const results: any[] = [];
      for (let i = 0; i < ids.length; i += 5) results.push(...await Promise.all(ids.slice(i, i + 5).map(one)));
      res.json({ success: true, results });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // "can I delete the whole archive?" (Haim, 2026-12-25). Meta's SDK lists DELETED among a form's statuses while its help
  // speaks only of an archive: asked once for one form, and the rest only if Meta really did it. Never one an ad uses.
  app.post('/api/lead-forms/delete', async (req, res) => {
    try {
      const ids: string[] = [...new Set<string>((Array.isArray(req.body?.ids) ? req.body.ids : []).map((x: any) => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 25);
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל' });
      if (!ids.length) return res.json({ success: false, error: 'לא סומנו טפסים' });
      const [mine, use, tokens] = await Promise.all([ownPageForms(pc.pageId), formAds(), pageFormTokens(pc.pageId)]);
      if (use.error) return res.json({ success: false, error: `לא מחקנו כלום - לא הצלחנו לבדוק באילו טפסים המודעות משתמשות: ${use.error}` });
      const one = async (id: string) => {
        const f = mine.forms.find((x: any) => x.id === id);
        if (!f) return { id, ok: false, error: 'הטופס לא שייך לדף של העסק' };
        if (f.status !== 'ARCHIVED') return { id, name: f.name, ok: false, error: 'מוחקים רק טופס שכבר בארכיון' };
        const ad = use.ads.find(a => a.formIds.includes(id));
        if (ad) return { id, name: f.name, ok: false, error: `המודעה "${ad.name}" עדיין מחוברת אליו` };
        let r: any = null, by = '';
        for (const t of tokens) { r = await post(id, t.token, { status: 'DELETED' }); if (r.ok) { by = t.token; break; } }
        if (!r?.ok) return { id, name: f.name, ok: false, refused: true, error: metaErr(r?.data) };
        const back = await gget(id, by, { fields: 'id,status' });
        if (back.ok && back.data?.status && back.data.status !== 'DELETED') return { id, name: f.name, ok: false, refused: true, error: 'מטא אישרה, אבל הטופס עדיין בארכיון' };
        return { id, name: f.name, ok: true };
      };
      const results: any[] = [];
      let i = 0;
      while (i < ids.length && !results.some(r => r.ok || r.refused)) results.push(await one(ids[i++]));
      const refused = results.some(r => r.refused);
      if (!refused) for (; i < ids.length; i += 5) results.push(...await Promise.all(ids.slice(i, i + 5).map(one)));
      res.json({ success: true, results, refused });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // the words of a form, to start the edited copy from
  app.get('/api/lead-forms/:id/full', async (req, res) => {
    try {
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל' });
      const id = String(req.params.id).replace(/\D/g, ''), tokens = (await pageFormTokens(pc.pageId)).map(t => t.token);
      const [{ form, error }, otp] = await Promise.all([readForm(id, tokens), formOtp(id, tokens)]);
      if (!form) return res.json({ success: false, error: `קריאת הטופס נכשלה: ${error}` });
      const c = form.context_card, t = form.thank_you_page;
      res.json({ success: true, form: { name: form.name, headline: form.question_page_custom_headline || '', introTitle: c?.title || '', introLines: Array.isArray(c?.content) ? c.content : c?.content ? [String(c.content)] : [], introButton: c?.button_text || '',
        hasThanks: !!t, thanksTitle: t?.title || '', thanksBody: t?.body || '', questions: (form.questions || []).map((q: any, i: number) => ({ i, label: q.label || q.type, custom: q.type === 'CUSTOM', phone: q.type === 'PHONE', options: (q.options || []).map((o: any) => String(o.value || o.key || '')).filter(Boolean) })),
        privacyUrl: form.privacy_policy_url || form.legal_content?.privacy_policy?.url || '',
        higherIntent: !!form.is_optimized_for_quality, risks: risksOf({ ...form, phone_otp_verification_type: otp }) } });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/lead-forms/:id/duplicate', async (req, res) => {
    try {
      const e = req.body?.edits;
      if (!e || !String(e.name || '').trim()) return res.json({ success: false, error: 'צריך שם לטופס החדש' });
      res.json(await copyForm(String(req.params.id).replace(/\D/g, ''), null, String(req.body?.privacyUrl || '').slice(0, 500), e));
    } catch (err: any) { res.json({ success: false, error: err?.message || 'שגיאה' }); }
  });

  app.post('/api/lead-forms/:id/attach', async (req, res) => {
    try {
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל' });
      const id = String(req.params.id).replace(/\D/g, '');
      const f = (await ownPageForms(pc.pageId)).forms.find((x: any) => x.id === id);
      if (!f) return res.json({ success: false, error: 'הטופס לא שייך לדף של העסק' });
      if (f.status !== 'ACTIVE') return res.json({ success: false, error: 'הטופס בארכיון - קודם להפעיל אותו' });
      const adId = String(req.body?.adId || '').replace(/\D/g, '');
      const creds = await adsCredsForCurrentBusiness();
      if (!creds || !adId) return res.json({ success: false, error: !adId ? 'לא נבחרה מודעה' : 'חסר טוקן פרסום של פייסבוק בפורטל' });
      // what the ad opens now, by Meta itself ("I connected it and it didn't connect" - Haim, 2026-12-25)
      const formsNow = async () => { const r = await gget(adId, creds.token, { fields: 'creative{object_story_spec,asset_feed_spec}' }); return r.ok ? [...formIdsIn(r.data?.creative)] : null; };
      const only = (l: string[] | null) => !!l?.length && l.every(x => x === id);
      if (only(await formsNow())) return res.json({ success: true, already: true });
      const r = await applyMediaToAd(adId, { mode: 'replace', formId: id, what: `החלפת טופס: ${f.name}`.slice(0, 120) });
      if (!r.success) { console.error('[lead form attach]', adId, id, r.error); return res.json(r); }
      let now: string[] | null = null;
      for (let i = 0; i < 4; i++) { if (i) await new Promise(ok => setTimeout(ok, 1500)); now = await formsNow(); if (only(now)) return res.json({ success: true }); }
      console.error('[lead form attach] not there after the change', adId, id, now);
      res.json({ success: false, error: now ? 'מטא אישרה את השינוי, אבל המודעה עדיין מראה את הטופס הקודם. רעננו בעוד דקה, ואם זה לא השתנה - החליפו במנהל המודעות.' : 'מטא אישרה את השינוי, אבל לא הצלחנו לקרוא את המודעה ולוודא. רעננו בעוד דקה.' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/lead-forms/:id/status', async (req, res) => {
    try {
      const status = String(req.body?.status || '').toUpperCase();
      if (!['ACTIVE', 'ARCHIVED'].includes(status)) return res.json({ success: false, error: 'סטטוס לא תקין' });
      const pc = await pageCredsForCurrentBusiness().catch(() => null);
      if (!pc) return res.json({ success: false, error: 'חסר דף הפייסבוק של העסק בפורטל' });
      const id = String(req.params.id).replace(/\D/g, '');
      const mine = await ownPageForms(pc.pageId);
      if (!mine.forms.some((f: any) => f.id === id)) return res.json({ success: false, error: 'הטופס לא שייך לדף של העסק' });
      let r: any = null;
      for (const t of await pageFormTokens(pc.pageId)) { r = await post(id, t.token, { status }); if (r.ok) break; }
      res.json(r?.ok ? { success: true } : { success: false, error: metaErr(r?.data) });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
