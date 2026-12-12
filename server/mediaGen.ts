// AI pictures (Gemini "Nano Banana") and short videos (Veo) for organic posts (Haim, 2026-11-30).
// Same key as the text AI (the business's vault key, else SmartEsek's). Models are looked up from
// Gemini's own model list (names change), so no model name is hard-coded as the only choice.
// Not yet tried against the real Gemini API - errors are shown as Gemini gave them.
import { geminiKey, reportUsage } from './ai.js';
import type { Brand } from './brand.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const IMAGE_ASPECTS = ['1:1', '4:5', '16:9', '9:16'] as const;
export type Aspect = typeof IMAGE_ASPECTS[number];

async function listModels(key: string): Promise<{ name: string; methods: string[] }[]> {
  try {
    const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10000) });
    const d: any = await r.json();
    return (d.models || []).map((m: any) => ({ name: String(m.name || '').replace(/^models\//, ''), methods: m.supportedGenerationMethods || [] }));
  } catch { return []; }
}
const verOf = (n: string) => Number(n.match(/(\d+(?:\.\d+)?)/)?.[1] || 0);

export function stylePrompt(brand: Brand, extra: string): string {
  const colors = Object.values(brand.colors).slice(0, 3).join(', ');
  return [
    extra.trim(),
    brand.styleNotes && `סגנון ויזואלי של העסק: ${brand.styleNotes}`,
    `פלטת הצבעים של המותג (להשראה, לא חובה): ${colors}`,
    'תמונה מקצועית ונקייה לרשתות חברתיות. בלי טקסט, אותיות, לוגואים או סימני מים בתוך התמונה.',
  ].filter(Boolean).join('\n');
}

export async function generateImage(prompt: string, aspect: Aspect): Promise<{ ok: true; bytes: Buffer; mime: string } | { ok: false; error: string }> {
  const { key, fromVault } = await geminiKey();
  if (!key) return { ok: false, error: 'אין מפתח Gemini (בפורטל: "מזהים וחיבורים" ← בינה מלאכותית)' };
  const models = (await listModels(key)).filter(m => /image/.test(m.name) && !/(embedding|tts|audio|live)/.test(m.name) && m.methods.includes('generateContent'))
    .sort((a, b) => Number(/preview|exp/.test(a.name)) - Number(/preview|exp/.test(b.name)) || verOf(b.name) - verOf(a.name)).map(m => m.name);
  if (!models.length) models.push('gemini-2.5-flash-image');
  let lastErr = '';
  for (const model of models.slice(0, 3)) {
    try {
      const r = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } } }),
        signal: AbortSignal.timeout(50000),
      });
      const d: any = await r.json().catch(() => ({}));
      if (!r.ok) { lastErr = d?.error?.message || `Gemini ${r.status}`; continue; }
      const part = (d.candidates?.[0]?.content?.parts || []).find((p: any) => p.inlineData?.data || p.inline_data?.data);
      const inline = part?.inlineData || part?.inline_data;
      reportUsage({ feature: 'יצירת תמונה לפוסט', detail: prompt.slice(0, 80), model, inputTokens: d.usageMetadata?.promptTokenCount, outputTokens: d.usageMetadata?.candidatesTokenCount, keySource: fromVault ? 'business' : 'platform', ok: !!inline });
      if (inline) return { ok: true, bytes: Buffer.from(inline.data, 'base64'), mime: inline.mimeType || inline.mime_type || 'image/png' };
      lastErr = d.candidates?.[0]?.finishReason ? `ה-AI לא יצר תמונה (${d.candidates[0].finishReason})` : 'ה-AI לא החזיר תמונה';
    } catch (e: any) { lastErr = e?.message || 'network'; }
  }
  return { ok: false, error: lastErr || 'יצירת התמונה נכשלה' };
}

// Veo: a long-running job. start → operation name; poll → done + the video file.
export async function startVideo(prompt: string, aspect: '9:16' | '16:9'): Promise<{ ok: true; op: string } | { ok: false; error: string; unavailable?: boolean }> {
  const { key, fromVault } = await geminiKey();
  if (!key) return { ok: false, error: 'אין מפתח Gemini (בפורטל: "מזהים וחיבורים" ← בינה מלאכותית)' };
  const veo = (await listModels(key)).filter(m => /^veo/.test(m.name) && m.methods.includes('predictLongRunning'))
    .sort((a, b) => Number(/fast|lite/.test(a.name)) - Number(/fast|lite/.test(b.name)) || verOf(b.name) - verOf(a.name)).map(m => m.name);
  // the model list may not show Veo (or not answer) — try the known names too (Haim, 2026-12-12: the one
  // fallback name answered "not found for API version v1beta")
  for (const n of ['veo-3.1-generate-preview', 'veo-3.0-generate-preview', 'veo-3.0-fast-generate-preview', 'veo-2.0-generate-001']) if (!veo.includes(n)) veo.push(n);
  let lastErr = '';
  let missing = 0, tried = 0;
  const attempts: { model: string; status: number; error: string }[] = [];
  for (const model of veo.slice(0, 5)) {
    tried++;
    try {
      const r = await fetch(`${API}/models/${encodeURIComponent(model)}:predictLongRunning`, {
        method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({ instances: [{ prompt }], parameters: { aspectRatio: aspect } }), signal: AbortSignal.timeout(30000),
      });
      const d: any = await r.json().catch(() => ({}));
      if (!r.ok || !d.name) {
        lastErr = d?.error?.message || `Veo ${r.status}`;
        attempts.push({ model, status: r.status, error: lastErr.slice(0, 200) });
        // not found / not supported / no access on this key → the next name; anything else (a blocked prompt) stops
        if (r.status === 404 || r.status === 403 || r.status === 429 || /not found|not supported|permission|billing|paid|quota/i.test(lastErr)) { missing++; continue; }
        return { ok: false, error: lastErr };
      }
      reportUsage({ feature: 'יצירת סרטון לפוסט', detail: prompt.slice(0, 80), model, keySource: fromVault ? 'business' : 'platform', ok: true });
      return { ok: true, op: String(d.name) };
    } catch (e: any) { lastErr = e?.message || 'network'; attempts.push({ model, status: 0, error: lastErr }); }
  }
  if (missing && missing === tried) return { ok: false, unavailable: true, error: veoUnavailableText(fromVault, attempts) };
  return { ok: false, error: lastErr || 'יצירת הסרטון נכשלה' };
}

// Why Veo didn't run, in words the owner can act on (Haim, 2026-12-12 — "what's wrong with my key, I pay for it")
export function veoUnavailableText(fromVault: boolean, attempts: { model: string; status: number; error: string }[]): string {
  const real = attempts.find(a => a.status !== 404 && !/not found/i.test(a.error)) || attempts[0];
  const google = real ? ` גוגל ענה (${real.model}): "${real.error}".` : '';
  const why = attempts.some(a => a.status === 429 || /quota|exhausted/i.test(a.error)) ? ' נראה שזו מכסה (Quota) - ב-Free tier אין מכסה ל-Veo, וב-Paid tier יש מכסה יומית קטנה.'
    : attempts.some(a => /billing|paid|permission|denied/i.test(a.error) || a.status === 403) ? ' צריך שבפרויקט של המפתח ב-Google AI Studio יהיה חיוב פעיל (Paid tier).'
    : attempts.every(a => a.status === 404 || /not found/i.test(a.error)) ? ' אף מודל Veo לא קיים למפתח הזה - כך גוגל עונה כשהפרויקט של המפתח לא ב-Paid tier.' : '';
  return (fromVault
    ? 'Veo לא זמין במפתח ה-Gemini של העסק.'
    : 'Veo לא זמין - ונעשה שימוש במפתח הכללי של SmartEsek, כי לעסק אין מפתח Gemini בפורטל (מזהים וחיבורים ← בינה מלאכותית, מודול שיווק).') + why + google;
}

// A free check: list the key's models (no paid call) — which key, and whether it sees any Veo model
export async function veoCheck(): Promise<{ keySource: 'business' | 'platform' | 'none'; keyTail?: string; listOk: boolean; listError?: string; models: number; veo: string[]; imageModels: string[]; videoLike?: string[]; all?: string[] }> {
  const { key, fromVault } = await geminiKey();
  if (!key) return { keySource: 'none', listOk: false, models: 0, veo: [], imageModels: [] };
  const base = { keySource: (fromVault ? 'business' : 'platform') as 'business' | 'platform', keyTail: key.slice(-4) };
  try {
    const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10000) });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ...base, listOk: false, listError: d?.error?.message || `HTTP ${r.status}`, models: 0, veo: [], imageModels: [] };
    const names: string[] = (d.models || []).map((m: any) => String(m.name || '').replace(/^models\//, ''));
    return { ...base, listOk: true, models: names.length, veo: names.filter(n => /^veo/.test(n)), imageModels: names.filter(n => /image|imagen/.test(n) && !/embedding/.test(n)), videoLike: names.filter(n => /veo|video|omni/i.test(n)), all: names };
  } catch (e: any) { return { ...base, listOk: false, listError: e?.message || 'network', models: 0, veo: [], imageModels: [] }; }
}

export async function pollVideo(op: string): Promise<{ state: 'running' } | { state: 'failed'; error: string } | { state: 'done'; bytes: Buffer; mime: string }> {
  const { key } = await geminiKey();
  try {
    const r = await fetch(`${API}/${op}`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20000) });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) return { state: 'failed', error: d?.error?.message || `Veo ${r.status}` };
    if (!d.done) return { state: 'running' };
    if (d.error) return { state: 'failed', error: d.error.message || 'הסרטון נכשל' };
    const sample = d.response?.generateVideoResponse?.generatedSamples?.[0]?.video || d.response?.generatedVideos?.[0]?.video;
    const filtered = d.response?.generateVideoResponse?.raiMediaFilteredReasons;
    if (!sample?.uri) return { state: 'failed', error: filtered?.[0] || 'ה-AI לא החזיר סרטון (ייתכן שהוראה נחסמה)' };
    const v = await fetch(sample.uri, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(45000), redirect: 'follow' });
    if (!v.ok) return { state: 'failed', error: `הורדת הסרטון נכשלה (${v.status})` };
    return { state: 'done', bytes: Buffer.from(await v.arrayBuffer()), mime: v.headers.get('content-type')?.startsWith('video/') ? v.headers.get('content-type')! : 'video/mp4' };
  } catch (e: any) { return { state: 'failed', error: e?.message || 'network' }; }
}
