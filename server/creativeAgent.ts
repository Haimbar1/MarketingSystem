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
import { ensureJobs, jobOut, markRec, reuseJob } from './copywriter.js';
import { creativeParts } from './analyst.js';
import { addToGallery, galleryList, galleryForAi } from './gallery.js';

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
- מידה שחסרה לתמונה שכבר עובדת: בעל העסק יכול פשוט להתאים את התמונה הקיימת למידה ("📐 התאמת מידה" במסך) - לא צריך תמונה חדשה בשביל זה. תמונה חדשה רק כשיש סיבה (רעיון אחר, עייפות).
- gallery = התמונות שכבר יש לעסק (שנוצרו כאן או שרצו במודעות), עם התוצאות שלהן ב-90 יום (spendIls, leads, cplIls, inAds = המודעות שהן כבר בהן). לפני שמתכננים תמונה חדשה - להציע מהגלריה (galleryPicks) תמונות שמתאימות להנחיה ולמודעה: עדיפות לתמונות שהביאו לידים בזול, במידה שחסרה למודעה, ולא תמונה שכבר נמצאת באותה מודעה (inAds). תמונה חדשה (concepts) רק כשאין בגלריה מה שמתאים.
- מדיניות מטא: לא "לפני ואחרי", לא להראות פגם גופני, לא להצביע על תכונה אישית של הצופה.
- רעיונות לסרטון (videoIdeas): adId = המודעה שהוא מיועד לה, hook = מה רואים בשנייה הראשונה, script = מה קורה ומה אומרים, אורך, מידה (9:16 או 16:9). בעל העסק מפתח אותו איתך לתסריט מלא בסטודיו (סצנות, קריינות של נמרוד / מיכל) - כאן רק הרעיון.

החזר JSON בלבד:
{
 "summary": "2-3 משפטים: מה חסר ומה אתה מציע",
 "concepts": [ { "adId": "המודעה שהתמונה מיועדת לה", "aspect": "4:5" | "9:16" | "1:1", "title": "שם קצר בעברית", "prompt": "the image prompt in English", "why": "למה, בעברית, עם המספרים" } ] (0-4),
 "galleryPicks": [ { "hash": "מ-gallery", "adId": "המודעה", "why": "למה היא מתאימה - התוכן, המידה שחסרה, והתוצאות שלה (₪ לליד)" } ] (0-4),
 "videoIdeas": [ { "adId": "...", "title": "...", "hook": "מה רואים בשנייה הראשונה", "script": "מה קורה בסרטון", "lengthSec": 8, "aspect": "9:16" | "16:9" } ] (1-2 כשהבריף מדבר על סרטון, אחרת 0-2)
}`;

export const VIDEO_RE = /וידאו|וידיאו|סרטון|סרטונים|רילס|ריל\b|reels?\b|video/i;
export function wantsVideo(b: any, rec: any) {
  if (b?.media === 'video') return true;
  if (b?.media === 'image') return false;
  return VIDEO_RE.test(rec ? `${rec.title || ''} ${rec.brief || ''}` : String(b?.instruction || ''));
}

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
  const again = await reuseJob('creative', reportId, rec?.id || null, b.adIds?.length ? null : String(b.instruction || '').slice(0, 1000) || null, !!b.fresh);
  // a picture plan made earlier for a video recommendation (before videos were told apart) is planned again
  if (again && !(wantsVideo(b, rec) && again.status === 'draft' && again.output?.media !== 'video')) return again;
  if (again) await reuseJob('creative', reportId, rec?.id || null, b.adIds?.length ? null : String(b.instruction || '').slice(0, 1000) || null, true);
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
  // a recommendation about a video gets a video, not pictures (Haim, 2026-12-12 — a card "a new video version
  // against ad fatigue" had a "create new pictures" button)
  const media = wantsVideo(b, rec) ? 'video' : 'image';
  if (media === 'video') (input as any).mediaWanted = 'video - רק videoIdeas (1-2). בלי concepts ובלי galleryPicks: בעל העסק ביקש סרטון, לא תמונות.';
  const t0 = Date.now();
  const gallery = await Promise.race([galleryList().catch(() => [] as any[]), new Promise<any[]>(r => setTimeout(() => r([]), 15000))]);
  (input as any).gallery = galleryForAi(gallery);
  const ai = await aiJson(SYSTEM, JSON.stringify(input), 'סוכן קריאייטיב', camp.name, { timeoutMs: 40000, deadline: t0 + 55000 });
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
  const gal = new Map<string, any>(gallery.map((g: any) => [g.hash, g]));
  const seen = new Set<string>();
  const galleryPicks = (Array.isArray(parsed.galleryPicks) ? parsed.galleryPicks : []).map((g: any) => ({ g: gal.get(String(g?.hash)), ad: known.get(String(g?.adId)) || ads[0], why: String(g?.why || '').slice(0, 400) }))
    .filter((x: any) => x.g && !seen.has(`${x.g.hash}:${x.ad.id}`) && seen.add(`${x.g.hash}:${x.ad.id}`)).slice(0, 4)
    .map((x: any) => ({ hash: x.g.hash, url: x.g.url, aspect: x.g.aspect, adId: x.ad.id, adName: x.ad.name, why: x.why, perf: x.g.perf, source: x.g.source }));
  const output = {
    summary: String(parsed.summary || ''),
    media,
    concepts: media === 'video' ? [] : concepts,
    galleryPicks: media === 'video' ? [] : galleryPicks,
    videoIdeas: (Array.isArray(parsed.videoIdeas) ? parsed.videoIdeas : []).slice(0, 2).map((v: any, i: number) => {
      const ad = known.get(String(v?.adId)) || ads[0];
      return {
        id: `v${i + 1}`, adId: ad.id, adName: ad.name, title: String(v?.title || ''), hook: String(v?.hook || ''), script: String(v?.script || ''),
        lengthSec: Number(v?.lengthSec) || null, aspect: v?.aspect === '16:9' ? '16:9' : '9:16',
        scenes: [] as any[], voice: null as any, video: null as any,
      };
    }),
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
  await addToGallery({ hash: String(img.hash), url, aspect: concept.aspect, source: 'ai', title: concept.title, prompt, jobId });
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

// 🎬 A video for a video idea is built together with the person in the video studio (server/videoStudio.ts —
// Haim, 2026-12-12: "not fire and forget: plan the script and the words together, with Nimrod / Michal from
// ElevenLabs"). The browser joins the scenes into one video and uploads it to the ad account; here we only
// follow Meta's processing. idea.video = { state: processing | ready | failed, videoId, thumb, error, at }.
// editIdea: a row-locked change of one video idea (fn returns false = no change).
export async function editIdea(jobId: number, vid: string, fn: (idea: any, status: string) => boolean | void) {
  const p = await ensureJobs();
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    const row = (await c.query(`SELECT output, status FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' FOR UPDATE`, [jobId, currentTenant()])).rows[0];
    if (!row) throw new Error('לא נמצא');
    const idea = row.output?.videoIdeas?.find((x: any) => x.id === vid);
    if (!idea) throw new Error('רעיון הסרטון לא נמצא');
    if (fn(idea, row.status) === false) { await c.query('ROLLBACK'); return { out: row.output, idea, changed: false }; }
    await c.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [jobId, JSON.stringify(row.output)]);
    await c.query('COMMIT');
    return { out: row.output, idea, changed: true };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

async function pollIdeaVideo(jobId: number, vid: string) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const p = await ensureJobs();
  const row = (await p.query(`SELECT output FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative'`, [jobId, currentTenant()])).rows[0];
  const v = row?.output?.videoIdeas?.find((x: any) => x.id === vid)?.video;
  if (!v || v.state !== 'processing' || !v.videoId) return row?.output;
  const set = (patch: any) => editIdea(jobId, vid, idea => { idea.video = { ...idea.video, ...patch }; }).then(r => r.out);
  const m = await gget(v.videoId, creds.token, { fields: 'status,picture,thumbnails{uri,is_preferred}' });
  const thumbs: any[] = m.data?.thumbnails?.data || [];
  const thumb = (thumbs.find(t => t.is_preferred) || thumbs[0])?.uri || m.data?.picture || '';
  const st = m.data?.status?.video_status;
  if (st === 'error') return set({ state: 'failed', error: 'מטא לא הצליחה לעבד את הסרטון' });
  if (st === 'ready' && thumb) return set({ state: 'ready', thumb });
  if (Date.now() - new Date(v.at || 0).getTime() > 20 * 60000) return set({ state: 'failed', error: 'מטא לא סיימה לעבד את הסרטון תוך 20 דקות' });
  return row.output;
}

// 📐 Missing sizes from the existing pictures (Haim, 2026-12-12 — "why a new picture? maybe just resize the
// existing ones"): the job's ads' live pictures and the aspect ratios each ad lacks; the browser makes the
// missing size from the picture (the whole picture on a blurred copy of itself, like the organic formats),
// uploads it to the ad account's library and records it here as a concept with that picture — added to
// the ad like any picture (a flexible ad: Meta shows it where it fits).
const ratio = (w: number, h: number) => {
  if (!w || !h) return '';
  const r = w / h;
  return Math.abs(r - 1) < 0.05 ? '1:1' : Math.abs(r - 0.8) < 0.05 ? '4:5' : Math.abs(r - 0.5625) < 0.05 ? '9:16' : r > 1.7 ? '1.91:1' : `${w}×${h}`;
};
const TARGET_RATIOS = ['4:5', '9:16', '1:1'];
async function resizeSources(jobId: number) {
  const creds = await adsCredsForCurrentBusiness();
  if (!creds) throw new Error('חסר טוקן פרסום של פייסבוק בפורטל');
  const p = await ensureJobs();
  const row = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative'`, [jobId, currentTenant()])).rows[0];
  if (!row) throw new Error('לא נמצא');
  const out: any[] = [];
  for (const ad of (row.input?.ads || []).slice(0, 6)) {
    const r = await gget(ad.adId, creds.token, { fields: 'creative{object_story_spec,asset_feed_spec}' });
    // a carousel isn't resized into: its pictures are cards, a new size would become another card
    if (r.data?.creative?.object_story_spec?.link_data?.child_attachments?.length || ad.kind === 'carousel') { out.push({ adId: ad.adId, adName: ad.name, kind: 'carousel', images: [], missing: [] }); continue; }
    const parts = creativeParts(r.data?.creative || {});
    const hashes = [...parts.imageHashes].slice(0, 10);
    let images: any[] = [];
    if (hashes.length) {
      const im = await gget(`${creds.accountId}/adimages`, creds.token, { hashes: JSON.stringify(hashes), fields: 'hash,url,width,height' });
      images = (im.data?.data || []).map((x: any) => ({ hash: String(x.hash), width: Number(x.width) || 0, height: Number(x.height) || 0, aspect: ratio(Number(x.width), Number(x.height)) }));
    }
    const have = new Set([...images.map(i => i.aspect), ...(ad.media || []).map((m: any) => m.aspect)]);
    // what the agent already made / resized for this ad counts too
    for (const c of row.output?.concepts || []) if (c.adId === ad.adId && (c.images || []).length) have.add(c.aspect);
    out.push({ adId: ad.adId, adName: ad.name, kind: ad.kind, placementRules: !!ad.placementRules, images, missing: TARGET_RATIOS.filter(a => !have.has(a)) });
  }
  return out;
}

export function registerCreativeRoutes(app: express.Express) {
  // a picture the person chose from the gallery for an ad of this job
  app.post('/api/agents/jobs/:id/gallery-pick', async (req, res) => {
    try {
      const jobId = Number(req.params.id), hash = String(req.body?.hash || '');
      const g = (await galleryList()).find((x: any) => x.hash === hash);
      if (!g) return res.json({ success: false, error: 'התמונה לא בגלריה' });
      const p = await ensureJobs();
      const c = await p.connect();
      try {
        await c.query('BEGIN');
        const row = (await c.query(`SELECT input, output, status FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' FOR UPDATE`, [jobId, currentTenant()])).rows[0];
        if (!row || row.status !== 'draft') { await c.query('ROLLBACK'); return res.json({ success: false, error: 'המשימה כבר הוחלה' }); }
        const ad = (row.input?.ads || []).find((a: any) => a.adId === String(req.body?.adId));
        if (!ad) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'בחרו מודעה' }); }
        const out = row.output;
        out.galleryPicks = (out.galleryPicks || []).filter((x: any) => !(x.hash === hash && x.adId === ad.adId));
        out.galleryPicks.push({ hash, url: g.url, aspect: g.aspect, adId: ad.adId, adName: ad.name, why: 'נבחרה מהגלריה', perf: g.perf, source: g.source, byPerson: true });
        await c.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [jobId, JSON.stringify(out)]);
        await c.query('COMMIT');
        res.json({ success: true, output: out });
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.get('/api/agents/jobs/:id/resize-sources', async (req, res) => {
    try { res.json({ success: true, ads: await resizeSources(Number(req.params.id)) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  // a picture of the business's own ad account, through us (the browser can't draw Facebook's CDN on a canvas)
  app.get('/api/agents/source-image/:hash', async (req, res) => {
    try {
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.status(400).end();
      const hash = String(req.params.hash).replace(/[^\w]/g, '');
      const im = await gget(`${creds.accountId}/adimages`, creds.token, { hashes: JSON.stringify([hash]), fields: 'hash,url' });
      const url = im.data?.data?.[0]?.url;
      if (!url) return res.status(404).end();
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return res.status(502).end();
      res.setHeader('Content-Type', r.headers.get('content-type') || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch { res.status(500).end(); }
  });
  app.post('/api/agents/jobs/:id/resized', async (req, res) => {
    try {
      const jobId = Number(req.params.id);
      const hash = String(req.body?.hash || '').replace(/[^\w]/g, ''), aspect = String(req.body?.aspect || '');
      if (!hash || !TARGET_RATIOS.includes(aspect)) return res.json({ success: false, error: 'חסרים פרטים' });
      const p = await ensureJobs();
      const c = await p.connect();
      try {
        await c.query('BEGIN');
        const row = (await c.query(`SELECT input, output, status FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' FOR UPDATE`, [jobId, currentTenant()])).rows[0];
        if (!row || row.status !== 'draft') { await c.query('ROLLBACK'); return res.json({ success: false, error: 'המשימה כבר הוחלה' }); }
        const ad = (row.input?.ads || []).find((a: any) => a.adId === String(req.body?.adId));
        if (!ad) { await c.query('ROLLBACK'); return res.json({ success: false, error: 'מודעה לא מוכרת' }); }
        const out = row.output;
        out.concepts = out.concepts || [];
        const n = out.concepts.filter((x: any) => x.resized).length + 1;
        out.concepts.push({ id: `r${n}`, adId: ad.adId, adName: ad.name, aspect, title: `📐 התאמת מידה ל-${aspect}`, prompt: '', why: 'אותה תמונה שכבר רצה, במידה שחסרה למיקומים', resized: true, from: String(req.body?.fromHash || ''), images: [{ hash, url: req.body?.url ? String(req.body.url) : null, at: new Date().toISOString() }] });
        await c.query(`UPDATE mk_agent_jobs SET output = $2::jsonb WHERE id = $1`, [jobId, JSON.stringify(out)]);
        await c.query('COMMIT');
        await addToGallery({ hash, url: req.body?.url ? String(req.body.url) : null, aspect, source: 'resize', title: `${ad.name} · ${aspect}`, jobId });
        res.json({ success: true, output: out });
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // the browser uploaded the joined video (/api/meta-ads/videos/*) → follow Meta's processing
  app.post('/api/agents/jobs/:id/videos/:vid/uploaded', async (req, res) => {
    try {
      const videoId = String(req.body?.videoId || '').replace(/\D/g, '');
      if (!videoId) return res.json({ success: false, error: 'אין מזהה סרטון' });
      const r = await editIdea(Number(req.params.id), String(req.params.vid), (idea, status) => {
        if (status === 'discarded' || idea.appliedAt || idea.applying) return false;
        idea.video = { state: 'processing', videoId, at: new Date().toISOString() };
      });
      res.json({ success: r.changed, output: r.out, error: r.changed ? undefined : 'הסרטון כבר נוסף למודעה (או שהמשימה בוטלה)' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.post('/api/agents/jobs/:id/videos/:vid/poll', async (req, res) => {
    try { res.json({ success: true, output: await pollIdeaVideo(Number(req.params.id), String(req.params.vid)) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/creative/start', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try { res.json({ success: true, job: await startCreative(req.body || {}) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/jobs/:id/concepts/:cid/generate', async (req, res) => {
    try { res.json({ success: true, output: await generateFor(Number(req.params.id), String(req.params.cid), req.body?.prompt ? String(req.body.prompt) : undefined) }); }
    catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // ➕ a finished video into its ad, on its own (Haim, 2026-12-12 — the studio's buttons were locked once the job's
  // pictures had been applied: a video is now added by itself, whatever the job's state, once per video)
  app.post('/api/agents/jobs/:id/videos/:vid/apply', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const jobId = Number(req.params.id), vid = String(req.params.vid);
      const claim = await editIdea(jobId, vid, idea => {
        if (idea.video?.state !== 'ready' || idea.applying || idea.appliedAt) return false;
        idea.applying = true;
      });
      if (!claim.changed) return res.json({ success: false, error: claim.idea?.appliedAt ? 'הסרטון כבר נוסף למודעה' : claim.idea?.applying ? 'הסרטון כבר בתהליך הוספה' : 'הסרטון עוד לא מוכן בספריית מטא' });
      const p = await ensureTables();
      const row = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2`, [jobId, currentTenant()])).rows[0];
      let results: any[] = [];
      try { results = await runApply(row, [{ videoIdeaId: vid, adId: String(req.body?.adId || claim.idea.adId) }], req.body?.mode !== 'new_ad'); }
      finally {
        const ok = results.some(r => r.ok);
        await editIdea(jobId, vid, idea => { delete idea.applying; if (ok) idea.appliedAt = new Date().toISOString(); idea.applyResult = results[0] || { ok: false, error: 'לא בוצע' }; });
      }
      if (results.some(r => r.ok)) await markRec(p, row.report_id ? Number(row.report_id) : null, row.rec_id, jobId).catch(() => {});
      const out = (await p.query(`SELECT output FROM mk_agent_jobs WHERE id = $1`, [jobId])).rows[0]?.output;
      res.json({ success: results.some(r => r.ok), results, output: out, error: results.find(r => !r.ok)?.error });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.post('/api/agents/jobs/:id/apply-creative', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureTables();
      await ensureJobs();
      const claim = (await p.query(`UPDATE mk_agent_jobs SET status = 'applying' WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' AND status = 'draft' RETURNING *`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!claim) return res.json({ success: false, error: 'המשימה כבר הוחלה או בוטלה' });
      const wantInAd = req.body?.mode !== 'new_ad';
      const results = await runApply(claim, (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 12), wantInAd);
      const ok = results.some(r => r.ok);
      await p.query(`UPDATE mk_agent_jobs SET status = $2, applied_by = $3, applied_at = now(), result = $4::jsonb WHERE id = $1`, [claim.id, ok ? 'applied' : 'draft', who(), JSON.stringify({ mode: wantInAd ? 'in_ad' : 'new_ad', results })]);
      if (ok) await markRec(p, claim.report_id ? Number(claim.report_id) : null, claim.rec_id, Number(claim.id));
      res.json({ success: ok, results, error: ok ? undefined : results.map(r => r.error).filter(Boolean).join(' · ') || 'לא נבחרו תמונות' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  // 🔁 what failed in an applied job, again (Haim, 2026-12-12 - 6 of 8 pictures were refused by Meta's
  // "one change to an ad per 30 seconds"; now they go in one change per ad)
  app.post('/api/agents/jobs/:id/retry-failed', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureTables();
      await ensureJobs();
      const claim = (await p.query(`UPDATE mk_agent_jobs SET status = 'applying' WHERE id = $1 AND tenant_id = $2 AND agent = 'creative' AND status = 'applied' RETURNING *`, [Number(req.params.id), currentTenant()])).rows[0];
      if (!claim) return res.json({ success: false, error: 'המשימה לא במצב שאפשר לנסות שוב' });
      const prev: any[] = claim.result?.results || [];
      const failed = prev.filter(r => !r.ok);
      const items = failed.map(r => r.item || (String(r.conceptId || '').startsWith('g:')
        ? { galleryHash: String(r.conceptId).slice(2), adId: r.adId }
        : r.videoIdeaId ? { videoIdeaId: r.videoIdeaId, adId: r.adId }
        : { conceptId: r.conceptId, hash: claim.output?.concepts?.find((c: any) => c.id === r.conceptId)?.images?.[0]?.hash, adId: r.adId }));
      const wantInAd = claim.result?.mode !== 'new_ad';
      const again = items.length ? await runApply(claim, items, wantInAd) : [];
      const results = [...prev.filter(r => r.ok), ...again];
      await p.query(`UPDATE mk_agent_jobs SET status = 'applied', result = $2::jsonb WHERE id = $1`, [claim.id, JSON.stringify({ ...(claim.result || {}), results })]);
      res.json({ success: again.some(r => r.ok), results, error: again.some(r => r.ok) ? undefined : again.map(r => r.error).filter(Boolean)[0] || 'אין מה לנסות שוב' });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}

// what each picked item is, then: everything added INTO one ad goes in one change (one new creative, one swap);
// new paused ads are made one per item
async function runApply(claim: any, rawItems: any[], wantInAd: boolean): Promise<any[]> {
  const ads = new Map<string, any>((claim.input?.ads || []).map((a: any) => [String(a.adId), a]));
  const results: any[] = [];
  const credsLive = await adsCredsForCurrentBusiness();
  const live = new Map<string, any>();
  // placement rules and pictures as they are in Meta now (the job's copy may be older)
  const liveOf = async (ad: any) => {
    if (ad.kind !== 'flexible' || !credsLive) return ad;
    if (!live.has(ad.adId)) {
      const r = await gget(ad.adId, credsLive.token, { fields: 'creative{asset_feed_spec}' });
      const afs = r.data?.creative?.asset_feed_spec;
      live.set(ad.adId, afs ? { ...ad, placementRules: Array.isArray(afs.asset_customization_rules) && afs.asset_customization_rules.length > 0, imageHashes: (afs.images || []).map((x: any) => x.hash) } : ad);
    }
    return live.get(ad.adId);
  };
  const plans: any[] = [];
  for (const it of rawItems) {
    if (it?.videoIdeaId) {
      const vIdea = claim.output?.videoIdeas?.find((x: any) => x.id === String(it.videoIdeaId));
      const vad0 = ads.get(String(it?.adId || vIdea?.adId));
      const vad = vad0 ? await liveOf(vad0) : vad0;
      if (!vIdea || vIdea.video?.state !== 'ready' || !vad) { results.push({ ok: false, error: 'הסרטון לא מוכן או מודעה לא מוכרת', videoIdeaId: it.videoIdeaId, item: it }); continue; }
      if (vad.kind === 'carousel') { results.push({ ok: false, skipped: true, name: vad.name, videoIdeaId: vIdea.id, adId: vad.adId, item: it, error: 'מודעת קרוסלה - הסוכן לא מוסיף אליה כרטיסים' }); continue; }
      const canAdd = !vad.placementRules && vad.kind === 'flexible';
      const inAd = wantInAd && canAdd;
      const target = vad.kind === 'carousel' ? { kind: 'card', action: 'add' } : vad.kind === 'flexible' && !vad.placementRules ? { kind: 'feed', action: 'add' } : {};
      const note = wantInAd && !canAdd ? (vad.placementRules ? 'במודעה יש התאמה לפי מיקום - נוצרה מודעה חדשה מושהית (בלי ההתאמה, מטא בוחרת מה להציג)' : 'מודעה של תמונה / סרטון יחיד - אי אפשר להוסיף לה סרטון, לכן נוצרה מודעה חדשה') : undefined;
      plans.push({ it, ad: vad, inAd, note, target: vad.placementRules ? { kind: 'feed', action: 'add', dropRules: true } : target, media: { type: 'video', id: vIdea.video.videoId }, label: `🎬 ${vIdea.title}`, res: { videoIdeaId: vIdea.id } });
      continue;
    }
    const gp = it?.galleryHash ? (claim.output?.galleryPicks || []).find((x: any) => x.hash === String(it.galleryHash) && x.adId === String(it.adId)) : null;
    const concept = gp ? { id: `g:${gp.hash}`, title: 'מהגלריה', adId: gp.adId, images: [{ hash: gp.hash }] } : claim.output?.concepts?.find((c: any) => c.id === String(it?.conceptId));
    const image = gp ? concept?.images[0] : concept?.images?.find((x: any) => x.hash === String(it?.hash));
    const ad0 = ads.get(String(it?.adId || concept?.adId));
    const ad = ad0 ? await liveOf(ad0) : ad0;
    if (!concept || !image || !ad) { results.push({ ok: false, error: 'תמונה או מודעה לא מוכרות', conceptId: it?.conceptId, item: it }); continue; }
    // a carousel is never changed by the creative agent (Haim, 2026-12-12 — the resized pictures went in as
    // new cards until it had 10): a card is added only by hand in "🖼️ מדיה"
    if (ad.kind === 'carousel') { results.push({ ok: false, skipped: true, name: ad.name, conceptId: concept.id, adId: ad.adId, item: it, error: 'מודעת קרוסלה - הסוכן לא מוסיף אליה כרטיסים. כרטיס מוסיפים ידנית ב"🖼️ מדיה" של המודעה' }); continue; }
    let target: any = targetFor(ad);
    if (target === null) target = { kind: 'feed', action: 'add', dropRules: true };
    const canAdd = target?.action === 'add' && (ad.kind === 'flexible' || ad.kind === 'carousel');
    const inAd = wantInAd && canAdd;
    const note = wantInAd && !canAdd ? (ad.placementRules ? 'במודעה יש התאמה לפי מיקום - נוצרה מודעה חדשה מושהית (בלי ההתאמה, מטא בוחרת מה להציג)' : 'מודעה של תמונה / סרטון יחיד - אי אפשר להוסיף לה תמונה, לכן נוצרה מודעה חדשה') : undefined;
    if (!inAd && ad.placementRules && ad.kind === 'flexible') target = { kind: 'feed', action: 'add', dropRules: true };
    plans.push({ it, ad, inAd, note, target, media: { type: 'image', hash: image.hash }, label: `🎨 ${concept.title}`, res: { conceptId: concept.id } });
  }
  // into an existing ad: grouped per ad (and target), one change each
  const groups = new Map<string, any[]>();
  for (const pl of plans.filter(x => x.inAd)) {
    const k = `${pl.ad.adId}|${JSON.stringify(pl.target)}`;
    groups.set(k, [...(groups.get(k) || []), pl]);
  }
  for (const g of groups.values()) {
    const ad = g[0].ad;
    const r = await applyMediaToAd(ad.adId, { mode: 'replace', mediaList: g.map(x => x.media), target: g[0].target });
    for (const pl of g) results.push({ ok: !!r.success, name: ad.name, ...pl.res, inAd: true, adId: ad.adId, item: pl.it, error: r.success ? undefined : r.error });
  }
  for (const pl of plans.filter(x => !x.inAd)) {
    const r = await applyMediaToAd(pl.ad.adId, { mode: 'new_ad', media: pl.media, target: pl.target, newAdName: `${pl.ad.name} · ${pl.label}`.slice(0, 200) });
    results.push({ ok: !!r.success, name: pl.ad.name, ...pl.res, inAd: false, note: pl.note, adId: pl.ad.adId, item: pl.it, newAdId: r.success ? r.adId : undefined, error: r.success ? undefined : r.error });
  }
  return results;
}
