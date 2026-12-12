// 🎬 The video studio (Haim, 2026-12-12 — "not fire and forget: we create it together — plan the script
// and the words — and use Nimrod and Michal from ElevenLabs"). A video idea of the creative agent becomes
// a script of scenes: each scene = what is said (Hebrew, read by an ElevenLabs voice), what is shown (an AI
// picture, or a short AI clip from Veo — costlier) and an optional caption. The person edits every word,
// asks the AI to change it ("✨ שנה לפי הוראה"), listens to each line, makes each visual — and only then the
// browser joins the scenes into one video (src/utils/videoCompose.ts) and uploads it to the ad account
// (/api/meta-ads/videos/*); from there it is added to the ad like a picture (creativeAgent.ts apply-creative).
// Stored on the creative job's idea: idea.scenes [{ id, line, caption, visual, kind image|video, seconds,
// audio {assetId, line, voiceId}, visualAsset {assetId, kind, prompt}, clip {state, op, at, error} }],
// idea.voice { id, name }, idea.captions. Media bytes in mk_assets (served in ≤3MB parts — Vercel's
// response limit). The ElevenLabs key is the business's ELEVENLABS_API_KEY in the portal vault (module
// marketing; the optics may use this app's Vercel env).
import express from 'express';
import { randomUUID } from 'crypto';
import { currentTenant } from './tenant.js';
import { tenantSecret } from './secrets.js';
import { aiJson } from './ai.js';
import { parseJson } from './campaignOptimizer.js';
import { getBrand, brandForAi } from './brand.js';
import { generateImage, startVideo, pollVideo, stylePrompt, veoCheck } from './mediaGen.js';
import { ensureOrganicTables } from './organicPosts.js';
import { editIdea } from './creativeAgent.js';
import { ensureJobs } from './copywriter.js';

const EL = process.env.ELEVENLABS_API_URL || 'https://api.elevenlabs.io';
const PART = 3 * 1024 * 1024;
const MAX_SCENES = 6, MAX_CLIPS_PER_IDEA = 6;
const SUGGESTED = [{ key: 'nimrod', re: /נמרוד|nimrod/i, label: 'נמרוד' }, { key: 'michal', re: /מיכל|michal/i, label: 'מיכל' }];

async function elKey() {
  const k = await tenantSecret('ELEVENLABS_API_KEY');
  if (!k) throw new Error('חסר מפתח ElevenLabs לעסק (בפורטל: "מזהים וחיבורים" ← בינה מלאכותית ← מפתח ElevenLabs)');
  return k;
}

// ---------- voices ----------
const voiceCache = new Map<string, { at: number; list: any[] }>();
export async function listVoices() {
  const hit = voiceCache.get(currentTenant());
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.list;
  const key = await elKey();
  const r = await fetch(`${EL}/v1/voices`, { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(15000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = String(d?.detail?.message || d?.detail || r.status);
    const perm = /missing the permission (\w+)/.exec(msg)?.[1];
    if (perm) throw new Error(`למפתח של ElevenLabs חסרה הרשאה (${perm}). ב-ElevenLabs: הגדרות ← API Keys ← לערוך את המפתח (או ליצור חדש) ולתת: Voices - קריאה וכתיבה, Text to Speech - גישה. מפתח חדש מכניסים בפורטל ← מזהים וחיבורים.`);
    throw new Error(`ElevenLabs: ${msg}`);
  }
  const own = (d.voices || []).map((v: any) => ({ id: v.voice_id, name: v.name, preview: v.preview_url || '', labels: v.labels || {}, own: true }));
  const list = [...own];
  // נמרוד / מיכל not in the account's voices → look for them in ElevenLabs' shared library (Hebrew)
  for (const s of SUGGESTED) {
    if (own.some((v: any) => s.re.test(v.name))) continue;
    for (const q of [s.label, s.key]) {
      const sr = await fetch(`${EL}/v1/shared-voices?page_size=10&search=${encodeURIComponent(q)}`, { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(15000) }).catch(() => null);
      const sd: any = sr ? await sr.json().catch(() => ({})) : {};
      const found = (sd.voices || []).filter((v: any) => s.re.test(v.name || ''));
      for (const v of found.slice(0, 3)) list.push({ id: v.voice_id, name: v.name, preview: v.preview_url || '', labels: { language: v.language, accent: v.accent, gender: v.gender }, own: false, publicOwnerId: v.public_owner_id });
      if (found.length) break;
    }
  }
  for (const v of list) v.suggested = SUGGESTED.find(s => s.re.test(v.name))?.label || null;
  list.sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested));
  voiceCache.set(currentTenant(), { at: Date.now(), list });
  return list;
}

// a shared-library voice must be added to the account before it can speak
async function ensureOwnVoice(v: { id: string; name: string; publicOwnerId?: string }) {
  if (!v.publicOwnerId) return v.id;
  const key = await elKey();
  const r = await fetch(`${EL}/v1/voices/add/${encodeURIComponent(v.publicOwnerId)}/${encodeURIComponent(v.id)}`, {
    method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ new_name: v.name }), signal: AbortSignal.timeout(20000),
  });
  const d: any = await r.json().catch(() => ({}));
  voiceCache.delete(currentTenant());
  if (!r.ok && !d?.voice_id) throw new Error(`לא הצלחנו להוסיף את הקול ${v.name} לחשבון ElevenLabs: ${d?.detail?.message || d?.detail || r.status}`);
  return String(d.voice_id || v.id);
}

// the narration's tone = an eleven_v3 audio tag before the line (Haim, 2026-12-12 — "emotion tags")
export const EMOTIONS: Record<string, string> = { excited: 'נלהב', happy: 'שמח', surprised: 'מופתע', curious: 'סקרן', warm: 'חם ורגוע', whispers: 'לוחש', laughs: 'צוחק' };
const TAG = { warm: 'warmly' } as Record<string, string>;
// Haim, 2026-12-12 — "I set excited and Nimrod was completely flat": one tag at the start with the voice on "Natural"
// stability barely moved it. Now a toned line goes with Creative stability (0.0 — ElevenLabs' advice for audio tags),
// the tag is repeated before every sentence, and an excited / happy / surprised line ends with "!".
export function ttsText(line: string, emotion: string | undefined, model: string) {
  if (model !== 'eleven_v3') return line.replace(/\[[^\]]{1,30}\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!emotion || !EMOTIONS[emotion]) return line;
  const tag = `[${TAG[emotion] || emotion}]`;
  let text = line.trim();
  if (['excited', 'happy', 'surprised'].includes(emotion)) text = text.replace(/[.,;]?$/, m => (/[!?]$/.test(text) ? m : '!'));
  // the tag before each sentence (a long line drifts back to flat otherwise)
  return text.split(/(?<=[.!?])\s+/).map(sn => (sn.startsWith('[') ? sn : `${tag} ${sn}`)).join(' ');
}
// the tone a scene is read in: its own, else the video's ("neutral" = no tone even when the video has one)
export const effectiveEmotion = (scene: any, idea: any) => {
  const e = scene?.emotion || idea?.emotion || '';
  return EMOTIONS[e] ? e : '';
};

async function tts(voiceId: string, line: string, emotion?: string): Promise<{ bytes: Buffer; model: string; fallbackWhy?: string }> {
  const key = await elKey();
  let last = '', v3Err = '';
  for (const model of ['eleven_v3', 'eleven_multilingual_v2']) {
    const text = ttsText(line, emotion, model);
    const voice_settings = model === 'eleven_v3'
      ? { stability: emotion ? 0.0 : 0.5, similarity_boost: 0.75 }
      : { stability: 0.4, similarity_boost: 0.75, style: emotion ? 0.6 : 0, use_speaker_boost: true };
    const r = await fetch(`${EL}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: model, voice_settings }), signal: AbortSignal.timeout(40000),
    });
    if (r.ok) return { bytes: Buffer.from(await r.arrayBuffer()), model, fallbackWhy: model === 'eleven_v3' ? undefined : v3Err };
    const d: any = await r.json().catch(() => ({}));
    last = d?.detail?.message || d?.detail?.status || (typeof d?.detail === 'string' ? d.detail : '') || `${r.status}`;
    if (model === 'eleven_v3') v3Err = last;
  }
  throw new Error(`ההקראה נכשלה ב-ElevenLabs: ${last}`);
}

// ---------- music (ElevenLabs Music, instrumental — the narration goes over it) ----------
async function composeMusic(prompt: string, seconds: number): Promise<Buffer> {
  const key = await elKey();
  const r = await fetch(`${EL}/v1/music?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ prompt, music_length_ms: Math.round(Math.max(10, Math.min(120, seconds)) * 1000), model_id: 'music_v1', force_instrumental: true }),
    signal: AbortSignal.timeout(55000),
  });
  if (r.ok) return Buffer.from(await r.arrayBuffer());
  const d: any = await r.json().catch(() => ({}));
  const why = d?.detail?.message || d?.detail?.status || (typeof d?.detail === 'string' ? d.detail : '') || `${r.status}`;
  throw new Error(`יצירת המוזיקה נכשלה ב-ElevenLabs: ${why}${/plan|subscription|upgrade|not allowed|permission/i.test(why) ? ' (ייתכן שהמנוי או המפתח לא כוללים מוזיקה - בהגדרות המפתח צריך הרשאת Music)' : ''}`);
}

// ---------- assets ----------
async function saveAsset(bytes: Buffer, mime: string, name: string) {
  const p = await ensureOrganicTables();
  const id = randomUUID();
  await p.query('INSERT INTO mk_assets (id, tenant_id, mime, name, data) VALUES ($1,$2,$3,$4,$5)', [id, currentTenant(), mime, name, bytes]);
  return id;
}

// ---------- the script ----------
const SCRIPT_SYSTEM = `אתה תסריטאי ובמאי של סרטוני מודעה קצרים (פייסבוק / אינסטגרם) לעסק קטן בישראל. אתה בונה את התסריט יחד עם בעל העסק: הוא מאשר כל מילה.
הסרטון: 15-30 שניות, 3-6 סצנות. כל סצנה:
- line: מה הקריין אומר, בעברית מדוברת וחמה, משפט אחד קצר (בערך 2.5 מילים לשנייה). מספרים ומחירים במילים ("מאה וחמישים שקלים") - הקריין קורא את זה. בלי מגדר מול הצופה כשאפשר.
- caption: כתובית קצרה על המסך (אפשר ספרות: "₪150"), או ריק.
- visual: מה רואים - הוראת תמונה / וידאו באנגלית, מפורטת וריאליסטית (מי, איפה, תאורה, זווית / תנועת מצלמה), בלי טקסט, אותיות או לוגו בתוך התמונה.
- kind: "image" (תמונת AI עם תנועת מצלמה עדינה - זול ומהיר), "motion" (גרפיקה מונפשת בצבעי המותג, בלי תמונה - חינם ומהיר: מחיר שקופץ, תגיות, יומן עם יד שלוחצת על יום, כפתור לפעולה) או "video" (קליפ AI של עד 8 שניות - יקר, כמה דולרים, ולוקח 1-3 דקות). motion מתאים במיוחד למחיר / הצעה, לרשימת יתרונות, לקביעת תור ולסיום. video רק לסצנה שחייבת תנועה אמיתית. לכל היותר 2 סצנות video. כדאי לשלב 1-2 סצנות motion.
- motion (רק כש-kind הוא "motion"): { "type": "price" | "tags" | "calendar" | "cta", "title": "כותרת קצרה", "items": ["עד 4 תגיות קצרות"], "price": "150", "oldPrice": "300", "button": "טקסט הכפתור" } - price: מחיר חדש (ומחיר ישן אם יש); tags: items; calendar: title ("קובעים תור בקליק"); cta: title + button. ב-motion השדה visual ריק.
- emotion: הטון של הקריין בסצנה - רק כשהסצנה צריכה טון שונה מהטון של כל הסרטון (videoEmotion, שבעל העסק בחר): "excited" | "happy" | "surprised" | "curious" | "warm" | "whispers" | "laughs" | "neutral" (רגיל, בלי טון); "" = כמו הסרטון. כשבעל העסק בחר טון לסרטון - ברוב הסצנות להשאיר "".
- confetti: true רק לרגע חגיגי אחד (מחיר / הטבה / סיום), אחרת false.
- seconds: 2-8, לפי אורך המשפט.
סצנה ראשונה = הוק שעוצר גלילה (2-3 שניות). אחרונה = קריאה לפעולה ברורה (לקבוע בדיקה / לשלוח וואטסאפ). לבנות על ההצעה והטקסטים שעובדים במודעה (ad), במותג (brand) ובהנחיית האנליסט.
מדיניות מטא: לא "לפני ואחרי", לא להצביע על פגם או תכונה אישית של הצופה.
אם קיבלת scenes קיימות והוראה (instruction) - לשנות רק מה שההוראה מבקשת ולשמור את השאר מילה במילה.
וגם music: הוראה קצרה באנגלית למוזיקת רקע אינסטרומנטלית שמתאימה לסרטון (סגנון, קצב, אווירה, כלים), למשל "upbeat warm acoustic pop, light percussion, positive, 110 bpm".
החזר JSON בלבד: { "scenes": [ { "line": "...", "caption": "...", "visual": "...", "kind": "image" | "motion" | "video", "motion": null, "emotion": "", "confetti": false, "seconds": 4 } ], "music": "...", "notes": "משפט-שניים: מה עשית / מה כדאי לשקול" }`;

const MOTION_TYPES = ['price', 'tags', 'calendar', 'cta'];
function cleanMotion(m: any) {
  if (!m || typeof m !== 'object') return { type: 'cta', title: '', items: [], price: '', oldPrice: '', button: '' };
  const t = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
  return {
    type: MOTION_TYPES.includes(m.type) ? m.type : 'cta', title: t(m.title, 60),
    items: (Array.isArray(m.items) ? m.items : []).map((x: any) => t(x, 30)).filter(Boolean).slice(0, 4),
    price: t(m.price, 12).replace(/[^\d.,]/g, ''), oldPrice: t(m.oldPrice, 12).replace(/[^\d.,]/g, ''), button: t(m.button, 30),
  };
}

function cleanScenes(raw: any[], old: any[], seq: { n: number }, videoEmotion = '') {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_SCENES).map((s: any, i: number) => {
    const line = String(s?.line || '').trim().slice(0, 300);
    const visual = String(s?.visual || '').trim().slice(0, 1200);
    const kind = s?.kind === 'video' ? 'video' : s?.kind === 'motion' ? 'motion' : 'image';
    const emotion = EMOTIONS[s?.emotion] || s?.emotion === 'neutral' ? String(s.emotion) : '';
    const prev = (s?.id && old.find(o => o.id === s.id)) || old[i];
    const keepId = prev && (prev.id === s?.id || (prev.line === line && prev.visual === visual));
    const sc: any = { id: keepId ? prev.id : `s${++seq.n}`, line, caption: String(s?.caption || '').trim().slice(0, 80), visual, kind, emotion, confetti: !!s?.confetti, seconds: Math.min(8, Math.max(2, Math.round(Number(s?.seconds) || 4))) };
    if (kind === 'motion') sc.motion = cleanMotion(s?.motion);
    // what's already made stays only while the words (and their tone) / picture it was made from stay
    if (prev?.audio && prev.audio.line === line && (prev.audio.emotion || '') === effectiveEmotion(sc, { emotion: videoEmotion })) sc.audio = prev.audio;
    if (prev?.visualAsset && prev.visualAsset.prompt === visual && prev.visualAsset.kind === kind) sc.visualAsset = prev.visualAsset;
    if (prev?.clip && prev.clip.state === 'generating' && prev.clip.prompt === visual && kind === 'video') sc.clip = prev.clip;
    return sc;
  }).filter(s => s.line || s.visual || s.kind === 'motion');
}

async function jobRow(jobId: number) {
  const p = await ensureJobs();
  const row = (await p.query(`SELECT * FROM mk_agent_jobs WHERE id = $1 AND tenant_id = $2 AND agent = 'creative'`, [jobId, currentTenant()])).rows[0];
  if (!row) throw new Error('לא נמצא');
  return row;
}

// a video is worked on whatever its job's state (the job's pictures may have been applied already) — only a
// discarded job, or a video already added to its ad, is locked (Haim, 2026-12-12: the studio's buttons "did nothing")
export const videoLocked = (status: string, idea: any) => status === 'discarded' || !!idea?.appliedAt || !!idea?.applying;
const LOCKED = 'הסרטון כבר נוסף למודעה (או שהמשימה בוטלה) - אי אפשר לשנות אותו';

async function writeScript(jobId: number, vid: string, instruction: string, current?: any[]) {
  const row = await jobRow(jobId);
  const idea = row.output?.videoIdeas?.find((x: any) => x.id === vid);
  if (!idea) throw new Error('רעיון הסרטון לא נמצא');
  if (videoLocked(row.status, idea)) throw new Error(LOCKED);
  const ad = (row.input?.ads || []).find((a: any) => a.adId === idea.adId);
  const scenes = Array.isArray(current) && current.length ? current : idea.scenes || [];
  const input = {
    idea: { title: idea.title, hook: idea.hook, script: idea.script, aspect: idea.aspect, lengthSec: idea.lengthSec },
    ad: ad ? { name: ad.name, bodies: ad.bodies, titles: ad.titles, last30: ad.last30, crm30: ad.crm30 } : null,
    analyst: row.input?.analyst, whatWorks: row.input?.whatWorks, brand: await brandForAi().catch(() => null),
    scenes: scenes.map((s: any) => ({ id: s.id, line: s.line, caption: s.caption, visual: s.visual, kind: s.kind, motion: s.motion, emotion: s.emotion, confetti: s.confetti, seconds: s.seconds })),
    music: idea.musicPrompt || undefined,
    videoEmotion: idea.emotion || '',
    instruction: instruction || (scenes.length ? 'שפר את התסריט' : 'כתוב תסריט מלא מהרעיון'),
  };
  const ai = await aiJson(SCRIPT_SYSTEM, JSON.stringify(input), 'סטודיו וידאו - תסריט', idea.title, { maxTokens: 6000, timeoutMs: 45000, deadline: Date.now() + 52000 });
  const parsed = ai.text ? parseJson(ai.text) : null;
  if (!parsed?.scenes?.length) throw new Error(ai.text ? 'ה-AI החזיר תשובה לא קריאה - נסו שוב' : `ה-AI לא ענה: ${ai.error}`);
  const r = await editIdea(jobId, vid, (it, status) => {
    if (videoLocked(status, it)) return false;
    const seq = { n: it.seq || 0 };
    // the person's unsaved edits are the base (their ids keep what was made)
    const base = Array.isArray(current) && current.length ? cleanScenes(current, it.scenes || [], seq, it.emotion) : it.scenes || [];
    it.scenes = cleanScenes(parsed.scenes, base, seq, it.emotion);
    it.seq = seq.n;
    it.notes = String(parsed.notes || '').slice(0, 500);
    if (parsed.music && !it.music) it.musicPrompt = String(parsed.music).slice(0, 400);
    it.history = [...(it.history || []), { at: new Date().toISOString(), instruction: input.instruction }].slice(-10);
  });
  return r.out;
}

async function saveScript(jobId: number, vid: string, b: any) {
  let voice: any = undefined;
  if (b.voice?.id) voice = { id: String(b.voice.id), name: String(b.voice.name || '').slice(0, 80), publicOwnerId: b.voice.publicOwnerId ? String(b.voice.publicOwnerId) : undefined };
  if (voice?.publicOwnerId) { voice.id = await ensureOwnVoice(voice); delete voice.publicOwnerId; }
  const r = await editIdea(jobId, vid, (it, status) => {
    if (videoLocked(status, it)) return false;
    // the video's tone ("🎭 טון לכל הסרטון", next to the voice) — scenes that follow it are read again
    if (typeof b.emotion === 'string' && (EMOTIONS[b.emotion] || b.emotion === '')) it.emotion = b.emotion;
    if (Array.isArray(b.scenes)) { const seq = { n: it.seq || 0 }; it.scenes = cleanScenes(b.scenes, it.scenes || [], seq, it.emotion); it.seq = seq.n; }
    for (const s of it.scenes || []) if (s.audio && (s.audio.emotion || '') !== effectiveEmotion(s, it)) delete s.audio;
    if (voice) {
      // another voice → every line is read again
      if (it.voice?.id !== voice.id) for (const s of it.scenes || []) delete s.audio;
      it.voice = voice;
    }
    if (typeof b.captions === 'boolean') it.captions = b.captions;
    if (typeof b.musicOn === 'boolean') it.musicOn = b.musicOn;
    if (typeof b.musicPrompt === 'string') it.musicPrompt = b.musicPrompt.slice(0, 400);
  });
  return r.out;
}

async function sceneOf(jobId: number, vid: string, sid: string) {
  const row = await jobRow(jobId);
  const idea = row.output?.videoIdeas?.find((x: any) => x.id === vid);
  if (videoLocked(row.status, idea)) throw new Error(LOCKED);
  const scene = idea?.scenes?.find((s: any) => s.id === sid);
  if (!scene) throw new Error('הסצנה לא נמצאה - שמרו את התסריט ונסו שוב');
  return { row, idea, scene };
}

async function voiceScene(jobId: number, vid: string, sid: string) {
  const { idea, scene } = await sceneOf(jobId, vid, sid);
  if (!idea.voice?.id) throw new Error('בחרו קול (נמרוד / מיכל) קודם');
  if (!scene.line) throw new Error('אין מה להקריא בסצנה');
  const emotion = effectiveEmotion(scene, idea);
  const t = await tts(idea.voice.id, scene.line, emotion);
  const assetId = await saveAsset(t.bytes, 'audio/mpeg', `voice-${jobId}-${vid}-${sid}`);
  return (await editIdea(jobId, vid, it => {
    const s = it.scenes?.find((x: any) => x.id === sid);
    if (!s || s.line !== scene.line || effectiveEmotion(s, it) !== emotion) return false; // edited meanwhile
    // the model it was really read with: the older one (fallback) ignores tones — the screen says so
    s.audio = { assetId, line: scene.line, emotion, voiceId: idea.voice.id, model: t.model, fallbackWhy: t.fallbackWhy?.slice(0, 200) };
  })).out;
}

async function musicFor(jobId: number, vid: string, prompt: string, seconds: number) {
  const row = await jobRow(jobId);
  const idea = row.output?.videoIdeas?.find((x: any) => x.id === vid);
  if (!idea) throw new Error('רעיון הסרטון לא נמצא');
  if (videoLocked(row.status, idea)) throw new Error(LOCKED);
  const p = (prompt || idea.musicPrompt || 'upbeat warm modern pop, light percussion, positive and friendly, instrumental').trim().slice(0, 400);
  const bytes = await composeMusic(p, seconds);
  const assetId = await saveAsset(bytes, 'audio/mpeg', `music-${jobId}-${vid}`);
  return (await editIdea(jobId, vid, (it, status) => {
    if (videoLocked(status, it)) return false;
    it.music = { assetId, prompt: p, seconds: Math.round(seconds), at: new Date().toISOString() };
    it.musicPrompt = p; it.musicOn = true;
  })).out;
}

async function visualScene(jobId: number, vid: string, sid: string) {
  { const { scene } = await sceneOf(jobId, vid, sid); if (scene.kind === 'motion') throw new Error('סצנת גרפיקה מונפשת לא צריכה תמונה - היא נוצרת בחיבור לסרטון'); }
  const { idea, scene } = await sceneOf(jobId, vid, sid);
  if (!scene.visual) throw new Error('חסר תיאור של מה רואים בסצנה');
  const aspect = idea.aspect === '16:9' ? '16:9' : '9:16';
  const prompt = stylePrompt(await getBrand(), `${scene.visual}. No text, no letters, no captions, no logos.`);
  if (scene.kind === 'image') {
    const g = await generateImage(prompt, aspect);
    if (!g.ok) throw new Error((g as any).error);
    const assetId = await saveAsset(g.bytes, g.mime, `scene-${jobId}-${vid}-${sid}`);
    return (await editIdea(jobId, vid, it => {
      const s = it.scenes?.find((x: any) => x.id === sid);
      if (!s || s.visual !== scene.visual) return false;
      s.visualAsset = { assetId, kind: 'image', prompt: scene.visual, mime: g.mime };
    })).out;
  }
  // a Veo clip: claim, start, the screen polls
  const claim = await editIdea(jobId, vid, it => {
    const s = it.scenes?.find((x: any) => x.id === sid);
    if (!s || s.clip?.state === 'generating') return false;
    if ((it.clipsMade || 0) >= MAX_CLIPS_PER_IDEA) { s.clip = { state: 'failed', error: `כבר נוצרו ${MAX_CLIPS_PER_IDEA} קליפים לסרטון הזה` }; return; }
    it.clipsMade = (it.clipsMade || 0) + 1;
    s.clip = { state: 'generating', op: null, prompt: scene.visual, at: new Date().toISOString() };
  });
  const s0 = claim.idea.scenes.find((x: any) => x.id === sid);
  if (!claim.changed || s0?.clip?.state !== 'generating' || s0.clip.op) return claim.out;
  const r = await startVideo(prompt, aspect, Number(scene.seconds) || 8);
  // Veo isn't available on this key → the scene becomes an AI picture (slow zoom) so the video can still be made
  if (!r.ok && (r as any).unavailable) {
    const g = await generateImage(prompt, aspect);
    const assetId = g.ok ? await saveAsset(g.bytes, g.mime, `scene-${jobId}-${vid}-${sid}`) : null;
    return (await editIdea(jobId, vid, it => {
      const s = it.scenes?.find((x: any) => x.id === sid);
      if (!s) return false;
      it.clipsMade = Math.max(0, (it.clipsMade || 1) - 1);
      if (g.ok && assetId) { s.kind = 'image'; s.visualAsset = { assetId, kind: 'image', prompt: scene.visual, mime: g.mime }; s.clip = { state: 'fallback', error: `${(r as any).error} נוצרה במקום זה תמונה (עם תנועה איטית).` }; }
      else s.clip = { state: 'failed', error: `${(r as any).error} גם התמונה נכשלה: ${(g as any).error}` };
    })).out;
  }
  return (await editIdea(jobId, vid, it => {
    const s = it.scenes?.find((x: any) => x.id === sid);
    if (!s) return false;
    s.clip = r.ok ? { ...s.clip, op: (r as any).op } : { state: 'failed', error: (r as any).error };
  })).out;
}

async function pollScene(jobId: number, vid: string, sid: string) {
  const { row, scene } = await sceneOf(jobId, vid, sid);
  const c = scene.clip;
  if (!c || c.state !== 'generating' || !c.op) return row.output;
  const set = (fn: (s: any) => void) => editIdea(jobId, vid, it => { const s = it.scenes?.find((x: any) => x.id === sid); if (!s || s.clip?.op !== c.op) return false; fn(s); }).then(x => x.out);
  const r = await pollVideo(c.op);
  if (r.state === 'running') return Date.now() - new Date(c.at).getTime() > 15 * 60000 ? set(s => { s.clip = { state: 'failed', error: 'הקליפ לא הסתיים תוך 15 דקות - נסו שוב' }; }) : row.output;
  if (r.state === 'failed') return set(s => { s.clip = { state: 'failed', error: r.error }; });
  const assetId = await saveAsset(r.bytes, r.mime, `clip-${jobId}-${vid}-${sid}`);
  return set(s => { s.clip = { state: 'ready' }; s.visualAsset = { assetId, kind: 'video', prompt: c.prompt, mime: r.mime }; });
}

export function registerVideoStudioRoutes(app: express.Express) {
  const h = (fn: (req: express.Request) => Promise<any>) => async (req: express.Request, res: express.Response) => {
    try { res.json({ success: true, output: await fn(req) }); } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  };
  // 🎬 the videos in the making (Haim, 2026-12-12 — "I was in the middle of a video and it's hard to find it again"):
  // every video idea of the creative jobs of 60 days, with how far it got
  app.get('/api/video-studio/mine', async (_req, res) => {
    try {
      const p = await ensureJobs();
      const rows = (await p.query(`SELECT id, status, campaign_id, created_at, output, input FROM mk_agent_jobs WHERE tenant_id = $1 AND agent = 'creative' AND status <> 'discarded' AND created_at > now() - interval '60 days' AND jsonb_array_length(COALESCE(output->'videoIdeas', '[]'::jsonb)) > 0 ORDER BY created_at DESC LIMIT 40`, [currentTenant()])).rows;
      const videos = rows.flatMap((r: any) => (r.output?.videoIdeas || []).map((v: any) => {
        const sc = v.scenes || [];
        return {
          jobId: Number(r.id), videoId: v.id, title: v.title, adName: v.adName, campaignName: r.input?.campaign?.name || null, at: r.created_at, jobStatus: r.status,
          scenes: sc.length, voiced: sc.filter((x: any) => !x.line || x.audio).length, visuals: sc.filter((x: any) => x.visualAsset || x.kind === 'motion').length,
          voice: v.voice?.name || null, video: v.video?.state || null, thumb: v.video?.thumb || null,
          stage: v.video?.state === 'ready' ? 'uploaded' : v.video?.state === 'processing' ? 'processing' : !sc.length ? 'idea' : sc.every((x: any) => (!x.line || x.audio) && (x.visualAsset || x.kind === 'motion')) ? 'ready_to_join' : 'in_progress',
        };
      }));
      res.json({ success: true, videos });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.get('/api/video-studio/veo-check', async (_req, res) => { try { res.json(await veoCheck()); } catch (e: any) { res.status(500).json({ error: e?.message }); } });
  app.get('/api/video-studio/voices', async (_req, res) => {
    try { res.json({ success: true, voices: await listVoices() }); } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
  app.post('/api/agents/jobs/:id/videos/:vid/script', h(req => writeScript(Number(req.params.id), String(req.params.vid), String(req.body?.instruction || '').slice(0, 1000), req.body?.scenes)));
  app.put('/api/agents/jobs/:id/videos/:vid', h(req => saveScript(Number(req.params.id), String(req.params.vid), req.body || {})));
  app.post('/api/agents/jobs/:id/videos/:vid/music', h(req => musicFor(Number(req.params.id), String(req.params.vid), String(req.body?.prompt || ''), Number(req.body?.seconds) || 30)));
  app.post('/api/agents/jobs/:id/videos/:vid/scenes/:sid/voice', h(req => voiceScene(Number(req.params.id), String(req.params.vid), String(req.params.sid))));
  app.post('/api/agents/jobs/:id/videos/:vid/scenes/:sid/visual', h(req => visualScene(Number(req.params.id), String(req.params.vid), String(req.params.sid))));
  app.post('/api/agents/jobs/:id/videos/:vid/scenes/:sid/poll', h(req => pollScene(Number(req.params.id), String(req.params.vid), String(req.params.sid))));
  // a stored asset in ≤3MB parts: ?part=n → the bytes; headers X-Parts / X-Size
  app.get('/api/video-studio/asset/:id', async (req, res) => {
    try {
      const p = await ensureOrganicTables();
      const part = Math.max(0, Number(req.query.part) || 0);
      const r = await p.query(`SELECT mime, octet_length(data)::int AS size, substring(data from $3 for $4) AS piece FROM mk_assets WHERE id = $1 AND tenant_id = $2`, [String(req.params.id), currentTenant(), part * PART + 1, PART]);
      const a = r.rows[0];
      if (!a) return res.status(404).end();
      res.setHeader('Content-Type', a.mime);
      res.setHeader('X-Size', String(a.size));
      res.setHeader('X-Parts', String(Math.max(1, Math.ceil(a.size / PART))));
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.end(a.piece);
    } catch (e: any) { res.status(500).json({ success: false, error: e?.message }); }
  });
}
