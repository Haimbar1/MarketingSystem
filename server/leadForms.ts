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
// Meta keeps a form's questions fixed once it got leads; editing = a new copy, so there is no "edit".
import type express from 'express';
import { gget, metaErr } from './campaignOptimizer.js';
import { pageCredsForCurrentBusiness, pageCredsForTenant, adsCredsForCurrentBusiness, adsCredsForTenant } from './metaAdsSnapshot.js';
import { userOtherBusinesses, pageFormTokens, readPageForms } from './foreignBase.js';
import { db, ensureTables } from './db.js';
import { currentTenant } from './tenant.js';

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
  return list.map((f: any) => ({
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

export async function copyForm(formId: string, sourceTenant: string | null, privacyUrl = ''): Promise<any> {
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
  const { form, error } = await readForm(formId, tokens);
  if (!form) return { success: false, error: `קריאת הטופס המקורי נכשלה: ${error}` };
  // the privacy policy: the old field, else legal_content (newer forms), else what the person typed
  const pp = form.legal_content?.privacy_policy;
  const ppUrl = String(form.privacy_policy_url || pp?.url || privacyUrl || '').trim();
  if (!/^https?:\/\//i.test(ppUrl)) return { success: false, needPrivacy: true, error: 'לא מצאנו בטופס המקורי קישור למדיניות פרטיות, ומטא לא יוצרת טופס בלעדיו. הדביקו קישור למדיניות הפרטיות של העסק (למשל מהאתר) ונסו שוב.' };
  const minimal: Record<string, any> = {
    name: form.name, questions: questionsOf(form), locale: form.locale || 'he_IL',
    privacy_policy: { url: ppUrl, link_text: pp?.link_text || 'מדיניות פרטיות' },
  };
  if (form.follow_up_action_url) minimal.follow_up_action_url = form.follow_up_action_url;
  const middle: Record<string, any> = { ...minimal };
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
        if (body.is_optimized_for_quality) notes.push('הטופס הועתק כ"כוונה גבוהה" כמו המקורי - בדקו שלא נדרש בו אימות SMS');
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
      res.json({ success: true, pageId: pc.pageId, forms: mine.forms, error: mine.error, others });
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
