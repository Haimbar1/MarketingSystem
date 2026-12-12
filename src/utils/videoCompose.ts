// Joins the video studio's scenes into one video, in the browser (Vercel functions can't render video):
// each scene's picture (slow zoom) or clip on a canvas, its ElevenLabs narration on the audio track, an
// optional Hebrew caption, recorded in real time with MediaRecorder (MP4 where the browser can, else WebM —
// Meta takes both). The tab must stay open and visible while it records (the browser slows hidden tabs).

export type ComposeScene = { kind: 'image' | 'video'; visual: Blob; audio?: Blob | null; seconds: number; caption?: string };

// a stored asset is served in ≤3MB parts (Vercel's response limit) → one Blob
const assetCache = new Map<string, Promise<Blob>>();
export function loadAsset(id: string): Promise<Blob> {
  if (!assetCache.has(id)) {
    assetCache.set(id, (async () => {
      const first = await fetch(`/api/video-studio/asset/${id}?part=0`);
      if (!first.ok) throw new Error('הקובץ לא נמצא');
      const parts = Number(first.headers.get('X-Parts') || 1);
      const type = first.headers.get('Content-Type') || '';
      const blobs: Blob[] = [await first.blob()];
      for (let i = 1; i < parts; i++) {
        const r = await fetch(`/api/video-studio/asset/${id}?part=${i}`);
        if (!r.ok) throw new Error('הורדת הקובץ נכשלה');
        blobs.push(await r.blob());
      }
      return new Blob(blobs, { type });
    })().catch(e => { assetCache.delete(id); throw e; }));
  }
  return assetCache.get(id)!;
}

export function recorderMime() {
  for (const m of ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'])
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

function cover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, W: number, H: number, zoom = 1) {
  const s = Math.max(W / sw, H / sh) * zoom;
  const w = sw * s, h = sh * s;
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

function captionBox(ctx: CanvasRenderingContext2D, text: string, W: number, H: number) {
  if (!text) return;
  const size = Math.round(W / 15);
  ctx.font = `bold ${size}px "Heebo", "Assistant", Arial, sans-serif`;
  ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = Math.min(W * 0.9, ctx.measureText(text).width + size), h = size * 1.6, y = H * 0.8;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath(); (ctx as any).roundRect ? (ctx as any).roundRect(W / 2 - w / 2, y - h / 2, w, h, h / 3) : ctx.rect(W / 2 - w / 2, y - h / 2, w, h); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(text, W / 2, y, W * 0.86);
}

export async function composeVideo(scenes: ComposeScene[], aspect: '9:16' | '16:9', onProgress: (pct: number) => void): Promise<Blob> {
  const mime = recorderMime();
  if (!mime) throw new Error('הדפדפן הזה לא יודע להקליט וידאו - נסו בכרום במחשב');
  const [W, H] = aspect === '16:9' ? [1920, 1080] : [1080, 1920];
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();

  // prepare every scene: decoded audio, a loaded picture / clip, its length
  const prepared = await Promise.all(scenes.map(async s => {
    const audio = s.audio ? await ac.decodeAudioData(await s.audio.arrayBuffer()) : null;
    const url = URL.createObjectURL(s.visual);
    let el: HTMLImageElement | HTMLVideoElement;
    if (s.kind === 'video') {
      const v = document.createElement('video'); v.src = url; v.muted = true; v.playsInline = true; v.loop = true; v.preload = 'auto';
      await new Promise<void>((ok, bad) => { v.onloadeddata = () => ok(); v.onerror = () => bad(new Error('קליפ לא נטען')); });
      el = v;
    } else {
      const im = new Image(); im.src = url; await im.decode(); el = im;
    }
    const dur = Math.max(s.seconds, audio ? audio.duration + 0.4 : 0);
    return { ...s, audio, el, url, dur };
  }));
  const starts: number[] = []; let total = 0;
  for (const p of prepared) { starts.push(total); total += p.dur; }

  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>(ok => { rec.onstop = () => ok(); });

  // first frame before recording starts
  const draw = (t: number) => {
    let i = starts.findIndex((s, k) => t >= s && t < s + prepared[k].dur);
    if (i < 0) i = prepared.length - 1;
    const p = prepared[i], local = t - starts[i];
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    if (p.el instanceof HTMLVideoElement) cover(ctx, p.el, p.el.videoWidth, p.el.videoHeight, W, H);
    else cover(ctx, p.el, p.el.naturalWidth, p.el.naturalHeight, W, H, 1 + 0.08 * (local / p.dur));
    const fade = Math.min(1, local / 0.25);
    if (fade < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - fade})`; ctx.fillRect(0, 0, W, H); }
    if (p.caption) captionBox(ctx, p.caption, W, H);
    return i;
  };
  draw(0);
  await ac.resume();
  const t0 = ac.currentTime + 0.15;
  prepared.forEach((p, i) => {
    if (!p.audio) return;
    const src = ac.createBufferSource(); src.buffer = p.audio; src.connect(dest); src.start(t0 + starts[i] + 0.15);
  });
  rec.start(500);
  let current = -1;
  await new Promise<void>(ok => {
    const tick = () => {
      const t = ac.currentTime - t0;
      if (t >= total) return ok();
      const i = draw(Math.max(0, t));
      if (i !== current) {
        const prev = prepared[current]?.el; if (prev instanceof HTMLVideoElement) prev.pause();
        const el = prepared[i].el; if (el instanceof HTMLVideoElement) { el.currentTime = 0; el.play().catch(() => {}); }
        current = i;
      }
      onProgress(Math.min(99, Math.round((t / total) * 100)));
      requestAnimationFrame(tick);
    };
    tick();
  });
  await new Promise(r => setTimeout(r, 300));
  rec.stop(); await done;
  prepared.forEach(p => { if (p.el instanceof HTMLVideoElement) p.el.pause(); URL.revokeObjectURL(p.url); });
  await ac.close();
  onProgress(100);
  return new Blob(chunks, { type: mime.split(';')[0] });
}
