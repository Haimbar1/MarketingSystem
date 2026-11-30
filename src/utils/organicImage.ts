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
  const blob = await prepareImage(file);
  const d = await fetch(`/api/organic/assets?name=${encodeURIComponent(file.name.replace(/\.\w+$/, '') + '.jpg')}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob,
  }).then(r => r.json());
  if (!d?.success) throw new Error(d?.error || 'העלאת התמונה נכשלה');
  return { id: d.id, url: d.url };
}
