// A picture for an organic post: a JPEG Instagram accepts (between 4:5 and 1.91:1 - a wider / taller
// one is put whole on a blurred copy of itself, like the old system did), ≤2048px, ≤3.8MB.
const MAX_BYTES = 3_800_000;
const MIN_R = 0.8, MAX_R = 1.91;

export async function prepareImage(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const r = bmp.width / bmp.height;
  let W = bmp.width, H = bmp.height;
  if (r < MIN_R) W = Math.round(H * MIN_R); else if (r > MAX_R) H = Math.round(W / MAX_R);
  const k = Math.min(1, 2048 / Math.max(W, H));
  W = Math.round(W * k); H = Math.round(H * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  if (W / H !== bmp.width / bmp.height && Math.abs(W / H - bmp.width / bmp.height) > 0.01) {
    // blurred, covering background
    const cover = Math.max(W / bmp.width, H / bmp.height);
    ctx.filter = 'blur(28px) brightness(0.88)';
    ctx.drawImage(bmp, (W - bmp.width * cover) / 2, (H - bmp.height * cover) / 2, bmp.width * cover, bmp.height * cover);
    ctx.filter = 'none';
  }
  const fit = Math.min(W / bmp.width, H / bmp.height);
  ctx.drawImage(bmp, (W - bmp.width * fit) / 2, (H - bmp.height * fit) / 2, bmp.width * fit, bmp.height * fit);
  for (const q of [0.92, 0.85, 0.75, 0.65, 0.55]) {
    const blob: Blob | null = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error('התמונה גדולה מדי גם אחרי הקטנה');
}

export async function uploadOrganicImage(file: File): Promise<{ id: string; url: string }> {
  let blob: Blob;
  try { blob = await prepareImage(file); }
  catch (e: any) { throw new Error(/גדולה/.test(e?.message || '') ? e.message : 'הדפדפן לא הצליח לקרוא את הקובץ (פורמט כמו HEIC / WebP לא נתמך? אפשר לשמור אותו כ-JPG או PNG)'); }
  const resp = await fetch(`/api/organic/assets?name=${encodeURIComponent(file.name.replace(/\.\w+$/, '') + '.jpg')}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob,
  }).catch(() => null);
  if (!resp) throw new Error('שגיאת רשת בהעלאה');
  const d = await resp.json().catch(() => null);
  if (!d) throw new Error(`השרת ענה ${resp.status} ללא פירוט (${(blob.size / 1048576).toFixed(1)}MB)`);
  if (!d.success) throw new Error(d.error || 'העלאת התמונה נכשלה');
  return { id: d.id, url: d.url };
}

// ---------- all the formats of one picture (made in the browser from the approved master) ----------
export const FORMATS = [
  { key: 'fb', label: 'פייסבוק 1.91:1', w: 1200, h: 628 },
  { key: 'ig', label: 'אינסטגרם 4:5', w: 1080, h: 1350 },
  { key: 'story', label: 'סטורי / ריל 9:16', w: 1080, h: 1920 },
] as const;

const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('לא הצלחתי לקרוא את התמונה')); i.src = src; });

// The whole picture, centred on a blurred copy of itself at the format's shape, the logo in the corner.
export async function renderFormat(src: HTMLImageElement, w: number, h: number, logo: HTMLImageElement | null): Promise<Blob> {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  const cover = Math.max(w / src.width, h / src.height);
  ctx.filter = 'blur(28px) brightness(0.88)';
  ctx.drawImage(src, (w - src.width * cover) / 2, (h - src.height * cover) / 2, src.width * cover, src.height * cover);
  ctx.filter = 'none';
  const fit = Math.min(w / src.width, h / src.height);
  // a picture that is already (nearly) this shape fills it - no blurred bands
  const fill = Math.abs(w / h - src.width / src.height) < 0.02 ? cover : fit;
  ctx.drawImage(src, (w - src.width * fill) / 2, (h - src.height * fill) / 2, src.width * fill, src.height * fill);
  if (logo) {
    const lh = Math.round(h * 0.09), lw = Math.round(lh * (logo.width / logo.height));
    const mx = Math.round(w * 0.04), my = Math.round(h * (h / w > 1.5 ? 0.1 : 0.04)); // story: keep clear of the app's buttons
    ctx.drawImage(logo, w - lw - mx, h - lh - my, lw, lh);
  }
  for (const q of [0.9, 0.8, 0.7]) {
    const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error('התמונה גדולה מדי');
}

export async function makeFormats(masterUrl: string, logoDataUrl: string | null): Promise<Record<string, { id: string; url: string }>> {
  const src = await loadImg(masterUrl);
  const logo = logoDataUrl ? await loadImg(logoDataUrl).catch(() => null) : null;
  const out: Record<string, { id: string; url: string }> = {};
  for (const f of FORMATS) {
    const blob = await renderFormat(src, f.w, f.h, logo);
    const d = await fetch(`/api/organic/assets?name=${f.key}.jpg`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).then(r => r.json());
    if (!d?.success) throw new Error(d?.error || 'העלאת הפורמט נכשלה');
    out[f.key] = { id: d.id, url: d.url };
  }
  return out;
}

// A ready video, in 3MB pieces (the server keeps them until the last one). Every failure says which step failed and why.
async function step(stage: string, url: string, init: RequestInit): Promise<any> {
  const resp = await fetch(url, init).catch(() => null);
  if (!resp) throw new Error(`${stage}: שגיאת רשת (החיבור נפל)`);
  const d = await resp.json().catch(() => null);
  if (!d) throw new Error(`${stage}: השרת ענה ${resp.status} ללא פירוט`);
  return d;
}
export async function uploadVideo(file: File, onProgress: (pct: number) => void): Promise<{ id: string; url: string; size: number }> {
  const st = await step('פתיחת ההעלאה', '/api/organic/video/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ size: file.size, name: file.name }) });
  if (!st.success) throw new Error(st.error || 'ההעלאה לא התחילה');
  const PIECE = 3 * 1024 * 1024;
  let pos = 0;
  while (pos < file.size) {
    let r: any, lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { r = await step(`שליחת חלק ${Math.floor(pos / PIECE) + 1} מתוך ${Math.ceil(file.size / PIECE)}`, `/api/organic/video/chunk?id=${st.id}&pos=${pos}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(pos, pos + PIECE) }); lastErr = null; break; }
      catch (e: any) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    if (!r.success && r.position == null) throw new Error(r.error || 'ההעלאה נכשלה');
    pos = Number(r.position);
    onProgress(Math.round((pos / file.size) * 100));
  }
  const fin = await step('סיום ההעלאה', '/api/organic/video/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: st.id }) });
  if (!fin.success) throw new Error(fin.error || 'סיום ההעלאה נכשל');
  return { id: fin.id, url: fin.url, size: fin.size };
}
