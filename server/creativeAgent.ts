// 🎨 The creative agent (Haim, 2026-12-11 - stage 2 after the analyst; "carry on alone: analysis,
// suggestions and executing them").
//
//  1. START  POST /api/agents/creative/start { reportId, recId? | campaignId, instruction?, adIds? }
//     From an analyst recommendation (or a campaign + instruction): the AI looks at the target ads -
//     their media (kind, size, aspect ratio, video length), texts and results, what works / what doesn't,
//     the brand - and plans up to 4 picture concepts: for which ad, which size (1:1 / 4:5 / 9:16),
//     the picture prompt, why. Plus video ideas as a written brief only (shot by a person or with the
//     video studio - an AI video for a paid ad isn't good enough yet). Stored in mk_agent_jobs.
//  2. GENERATE  POST /api/agents/jobs/:id/concepts/:cid/generate - one picture per request (Gemini's
//     image model, the brand's style, no text in the picture), uploaded straight to the ad account's
//     image library (its hash + a preview link) and kept on the concept. Again = another option.
//  3. APPLY  POST /api/agents/jobs/:id/apply-creative { items: [{ conceptId, hash, adId }] } - through the
//     same applyMediaToAd as "🖼️ מדיה": by default ADDED to the existing ad (flexible: Meta picks; carousel: a card), else a NEW PAUSED ad in the same ad set, the old one keeps
//     running (a flexible ad gets the picture added; one with placement rules gets it in place of a
//     picture; a carousel gets a card added; a single ad becomes a copy with the new picture).
// Nothing runs at Meta before a person approves, and a new ad stays paused until turned on.
import express from 'express';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { adsCredsForCurrentBusiness } from './metaAdsSnapshot.js';
import { gget, parseJson } from './campaignOptimizer.js';
import { aiJson } from './ai.js';
import { brandForAi, getBrand } from './brand.js';
import { generateImage, stylePrompt, IMAGE_ASPECTS, type Aspect } from './mediaGen.js';
import { applyMediaToAd, metaForm } from './adMedia.js';
import { ensureJobs, jobOut, markRec } from './copywriter.js';

const who = () => currentUser()?.email || 'unknown';
const MAX_CONCEPTS = 4, MAX_IMAGES_PER_CONCEPT = 3;

const SYSTEM = `אתה מנהל קריאייטיב של מודעות ממומנות בפייסבוק ובאינסטגרם לעסק קטן בישראל.
קיבלת מהאנליסט הנחיה (brief), ולכל מודעה: סוג (image / video / flexible / carousel), המדיה שלה (תמונה / סרטון, רוחב × גובה, aspect, אורך סרטון), הטקסטים שלה, הביצועים (לידים, עלות לליד, תורים, עלות לתור), ומה עובד ומה לא בקמפיין.
התפקיד: לתכנן תמונות חדשות שיביאו יותר תורים בזול, ורעיונות לסרטונים.

כללים:
- מידות: 9:16 לסטוריז ולרילס, 4:5 לפיד (תופס יותר מסך), 1:1 כללי. להשלים את המידה שחסרה בסט, ולהעדיף 4:5 ו-9:16.
- תמונה טובה למודעה: נושא אחד ברור, אנשים אמיתיים במצב חיובי (למשל לקוח מרוצה עם משקפיים בחנות אופטיקה), תאורה טבעית, רקע נקי, מקום לטקסט של המודעה מחוץ לתמונה.
- בלי טקסט, אותיות, מחירים או לוגו בתוך התמונה (טקסט בעברית בתמונות AI יוצא משובש) - ההצעה נכתבת בטקסט המודעה.
- prompt: באנגלית, מפורט: מה רואים, מי, איפה, תאורה, זווית, סגנון צילום. ריאליסטי, צילום מקצועי, לא איור (אלא אם הקמפיין עובד עם איורים).
- לבנות על מה שעובד: אם תמונה / סגנון מסוים מביאים תורים בזול - וריאציה עליו.
- מדיניות מטא: לא "לפני ואחרי", לא להראות פגם גופני, לא להצביע על תכונה אישית של הצופה.
- רעיונות לסרטון (videoIdeas) - רק כהנחיה כתובה לצילום: שנייה ראשונה (hook), מה רואים, אורך, מידה.

החזר JSON בלבד:
{
 "summary": "2-3 משפטים: מה חסר ומה אתה מציע",
 "concepts": [ { "adId": "המודעה שהתמונה מיועדת לה", "aspect": "4:5" | "9:16" | "1:1", "title": "שם קצר בעברית", "prompt": "the image prompt in English", "why": "למה, בעברית, עם המספרים" } ] (1-4),
 "videoIdeas": [ { "title": "...", "hook": "מה רואים בשנייה הראשונה", "script": "מה קורה בסרטון", "lengthSec": 15, "aspect": "9:16" } ] (0-2)
}`;

// where a new picture goes in each kind of ad (always a new paused ad next to the old one)
export function targetFor(ad: any): any {
  const kind = ad.kind;
  if (kind === 'carousel') return { kind: 'card', action: 'add' };
  if (kind === 'flexible') {
    if (ad.placementRules) {
      const img = (ad.imageHashes || [])[0];
      return img ? { kind: 'feed', action: 'replace', replaceId: img } : null; // only same-kind replace is allowed there
    }
    return { kind: 'feed', action: 'add' };
  }
  return {}; // single picture / video ad: the copy gets the new picture
}

export async function startCreative(b: any) {
  if (!(await adsCredsForCurrentBusiness())) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const p = await ensureJobs();
  const reportId = Number(b.reportId) || null;
  const report = reportId ? (await p.query(`SELECT * FROM mk_analyst_reports WHERE id = $1 AND tenant_id = $2`, [reportId, currentTenant()])).rows[0] : null;
  if (!report) throw new Error('צריך ניתוח של האנליסט (הריצו "נתח עכשיו")');
  const rec = b.recId ? (report.recommendations || []).find((r: any) => r.id === String(b.recId)) : null;
  const campaignId = String(rec?.campaignId || b.campaignId || '').replace(/\D/g, '');
  const camp = report.data?.campaigns?.find((c: any) => c.id === campaignId);
  if (!camp) throw new Error('הקמפיין לא נמצא בניתוח - הריצו "נתח עכשיו"');
  let ids: string[] = (Array.isArray(b.adIds) ? b.adIds : []).map(String);
  if (!ids.length && rec) ids = (rec.targetIds || []).filter((x: string) => camp.ads.some((a: any) => a.id === x));
  // an ad-set target → its active ads
  if (!ids.length && rec) ids = camp.ads.filter((a: any) => (rec.targetIds || []).includes(a.adsetId) && a.status === 'ACTIVE').map((a: any) => a.id);
  if (!ids.length) ids = camp.ads.filter((a: any) => a.status === 'ACTIVE').sort((a: any, z: any) => (z.m30?.spend || 0) - (a.m30?.spend || 0)).map((a: any) => a.id);
  const ads = camp.ads.filter((a: any) => ids.includes(a.id)).slice(0, 6);
  if (!ads.length) throw new Error('אין מודעות פעילות בקמפיין');
  const note = report.report?.campaigns?.find((c: any) => c.campaignId === campaignId) || null;
  const input = {
    brand: await brandForAi().catch(() => null),
    campaign: { id: campaignId, name: camp.name, kpis: camp.kpis },
    analyst: rec ? { title: rec.title, why: rec.why, brief: rec.brief, successMetric: rec.successMetric } : null,
    instruction: String(b.instruction || '').slice(0, 1000) || undefined,
    whatWorks: note?.winners || [], whatDoesnt: note?.losers || [],
    alerts: (camp.alerts || []).filter((a: any) => a.agent === 'creative').map((a: any) => `${a.targetName}: ${a.text}`),
    ads: ads.map((a: any) => ({ adId: a.id, name: a.name, adsetId: a.adsetId, kind: a.kind, placementRules: a.placementRules, media: a.media, bodies: (a.bodies || []).map((t: string) => t.slice(0, 300)), titles: a.titles, last30: a.m30, crm30: a.crm30 })),
  };
  if (!input.analyst && !input.instruction) throw new Error('צריך הוראה לסוכן הקריאייטיב');
  const ai = await aiJson(SYSTEM, JSON.stringify(input), 'סוכן קריאייטיב', camp.name);
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed) throw new Error(ai.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה: ${ai.error}`);
  const known = new Map<string, any>(ads.map((a: any) => [a.id, a]));
  const concepts = (Array.isArray(parsed.concepts) ? parsed.concepts : []).filter((c: any) => c?.prompt).slice(0, MAX_CONCEPTS).map((c: any, i: number) => {
    const ad = known.get(String(c.adId)) || ads[0];
    return {
      id: `c${i + 1}`, adId: ad.id, adName: ad.name,
      aspect: (IMAGE_ASPECTS as readonly string[]).includes(c.aspect) ? c.aspect : '4:5',
      title: String(c.title || `תמונה ${i + 1}`).slice(0, 80), prompt: String(c.prompt).slice(0, 1500), why: String(c.why || '').slice(0, 600),
      images: [] as any[],
    };
  });
  const output = {
    summary: String(parsed.summary || ''),
    concepts,
    videoIdeas: (Array.isArray(parsed.videoIdeas) ? parsed.videoIdeas : []).slice(0, 2).map((v: any) => ({ title: String(v?.title || ''), hook: String(v?.hook || ''), script: String(v?.script || ''), lengthSec: Number(v?.lengthSec) || null, aspect: String(v?.aspect || '9:16') })),
  };
  const r = await p.query(
    `INSERT INTO mk_agent_jobs (tenant_id, agent, report_id, rec_id, campaign_id, input, output, created_by) VALUES ($1, 'creative', $2, $3, $4, $5::jsonb, $6::jsonb, $7) RETURNING *`,
    [currentTenant(), reportId, rec?.id || null, campaignId, JSON.stringify(input), JSON.stringify(output), who()],
  );
  return jobOut(r.rows[0]);
}

async function generateFor(jobId: number, conceptId: string, promptOverride?: string) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const p = await ensureJobs();
  const row = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative'`, [jobId, currentTenant()])).rows[0];
  if (!row) throw new Error('לא נמצא');
  if (row.status !== 'draft') throw new Error('המשימה כבר הוחלה');
  const concept = row.output?.concepts?.find((c: any) => c.id === conceptId);
  if (!concept) throw new Error('הרעיון לא נמצא');
  if ((concept.images || []).length >= MAX_IMAGES_PER_CONCEPT) throw new Error(`כבר נוצרו ${MAX_IMAGES_PER_CONCEPT} תמונות לרעיון הזה`);
  const prompt = String(promptOverride || concept.prompt).slice(0, 1500);
  const g = await generateImage(stylePrompt(await getBrand(), prompt), concept.aspect as Aspect);
  if (!g.ok) throw new Error((g as any).error);
  const ext = /png/.test(g.mime) ? 'png' : 'jpg';
  const up = await metaForm(`${creds.accountId}/adimages`, creds.token, { filename: new File([g.bytes], `ai-${jobId}-${conceptId}-${Date.now()}.${ext}`, { type: g.mime }) as any });
  const img: any = up.ok ? Object.values(up.data?.images || {})[0] : null;
  if (!img?.hash) throw new Error(`ההעלאה לספריית התמונות של מטא נכשלה: ${up.data?.error?.message || 'שגיאה'}`);
  let url = img.url || null;
  if (!url) { const r = await gget(`${creds.accountId}/adimages`, creds.token, { hashes: JSON.stringify([img.hash]), fields: 'hash,url' }); url = r.data?.data?.[0]?.url || null; }
  // re-read and write under a lock - two "צור" taps at once must not lose a picture
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    const fresh = (await c.query(`SELECT output FROM mk_agent_jobs WHERE id = $1 FOR UPDATE`, [jobId])).rows[0];
    const out = fresh.output;
    const cc = out.concepts.find((x: any) => x.id === conceptId);
    cc.images = [...(cc.images || []), { hash: String(img.hash), url, prompt, at: new Date().toISOString() }];
    if (promptOverride) cc.prompt = prompt;
    await c.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [jobId, JSON.stringify(out)]);
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

export function registerCreativeRoutes(app: express.Express) {
  app.post('/api/agents/creative/start', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try { res.json({ success: true, job: await startCreative(req.body || {}) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/jobs/:id/concepts/:cid/generate', async (req, res) => {
    try { res.json({ success: true, output: await generateFor(Number(req.params.id), String(req.params.cid), req.body?.prompt ? String(req.body.prompt) : undefined) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/jobs/:id/apply-creative', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureTables();
      await ensureJobs();
      const claim = (await p.query(`UPDATE mk_agent_jobs SET status = 'applying' WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' AND status = 'draft' RETURNING *`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!claim) return res.json({ success: false, error: 'המשימה כבר הוחלה או בוטלה' });
      const ads = new Map<string, any>((claim.input?.ads || []).map((a: any) => [String(a.adId), a]));
      const results: any[] = [];
      // in_ad (default, Haim 2026-12-12): the picture is ADDED to the existing ad - a flexible ad gets one more
      // picture and Meta picks what to show; a carousel gets a card. Where adding isn't possible in place (a single
      // picture / video ad, or placement rules that allow only a replace) a new paused ad is made instead.
      const wantInAd = req.body?.mode !== 'new_ad';
      for (const it of (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 8)) {
        const concept = claim.output?.concepts?.find((c: any) => c.id === String(it?.conceptId));
        const image = concept?.images?.find((x: any) => x.hash === String(it?.hash));
        const ad = ads.get(String(it?.adId || concept?.adId));
        if (!concept || !image || !ad) { results.push({ ok: false, error: 'תמונה או מודעה לא מוכרות', conceptId: it?.conceptId }); continue; }
        // an ad with placement rules: the new picture takes a live picture's place (read now)
        let target: any = targetFor(ad);
        if (ad.placementRules) {
          const creds = await adsCredsForCurrentBusiness();
          const live = creds ? await gget(ad.adId, creds.token, { fields: 'creative{asset_feed_spec}' }) : null;
          target = targetFor({ ...ad, imageHashes: (live?.data?.creative?.asset_feed_spec?.images || []).map((x: any) => x.hash) });
        }
        if (target === null) { results.push({ ok: false, name: ad.name, conceptId: concept.id, error: 'במודעה יש התאמה לפי מיקום בלי תמונה - אפשר רק סרטון במקום סרטון' }); continue; }
        const canAdd = target?.action === 'add' && (ad.kind === 'flexible' || ad.kind === 'carousel');
        const inAd = wantInAd && canAdd;
        const note = wantInAd && !canAdd ? (ad.placementRules ? 'במודעה יש התאמה לפי מיקום - אפשר בה רק להחליף תמונה, לכן נוצרה מודעה חדשה' : 'מודעה של תמונה / סרטון יחיד - אי אפשר להוסיף לה תמונה, לכן נוצרה מודעה חדשה') : undefined;
        const r = await applyMediaToAd(ad.adId, { mode: inAd ? 'replace' : 'new_ad', media: { type: 'image', hash: image.hash }, target, newAdName: `${ad.name} · 🎨 ${concept.title}`.slice(0, 200) });
        results.push({ ok: !!r.success, name: ad.name, conceptId: concept.id, inAd, note, adId: ad.adId, newAdId: r.success && !inAd ? r.adId : undefined, error: r.success ? undefined : r.error });
      }
      const ok = results.some(r => r.ok);
      await p.query(`UPDATE mk_agent_jobs SET status = $2, applied_by = $3, applied_at = now(), result = $4::jsonb WHERE id = $1`, [claim.id, ok ? 'applied' : 'draft', who(), JSON.stringify({ mode: wantInAd ? 'in_ad' : 'new_ad', results })]);
      if (ok) await markRec(p, claim.report_id ? Number(claim.report_id) : null, claim.rec_id, Number(claim.id));
      res.json({ success: ok, results, error: ok ? undefined : results.map(r => r.error).filter(Boolean).join(' · ') || 'לא נבחרו תמונות' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
