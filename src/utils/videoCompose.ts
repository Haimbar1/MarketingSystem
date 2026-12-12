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

// ── Captions (Haim, 2026-12-12 — "colourful, more attractive, with effects - entering from the right and more") ──
// 'pop' = a vivid gradient pill per scene (the colours change scene to scene), 'brand' = the brand's colours,
// 'classic' = the old dark box. Each scene's caption enters with its own effect (from the right / a zoom pop / from
// below, in turn), its words pop in one after the other, a light sweeps across the pill once, the word being
// "spoken" (moving along the scene's length) is highlighted, and it slides out at the scene's end.
// the bold Hebrew font for the captions (Google Fonts, once per page; without it the system font is used)
let fontLoad: Promise<void> | null = null;
function loadCaptionFont(): Promise<void> {
  if (!fontLoad) fontLoad = (async () => {
    try {
      if (!document.getElementById('heebo-caption-font')) {
        const l = document.createElement('link'); l.id = 'heebo-caption-font'; l.rel = 'stylesheet';
        l.href = 'https://fonts.googleapis.com/css2?family=Heebo:wght@700;900&display=swap'; document.head.appendChild(l);
      }
      await Promise.race([document.fonts.load('900 60px "Heebo"', 'אבג'), new Promise(r => setTimeout(r, 4000))]);
    } catch { /* system font */ }
  })();
  return fontLoad;
}

export type CaptionStyle = 'pop' | 'brand' | 'classic';
export type CaptionOpts = { style?: CaptionStyle; brand?: { primary?: string; secondary?: string; accent?: string } };
const POP: [string, string, string][] = [
  ['#FF3D7F', '#FF9A3D', '#FFF36B'], ['#7B2FF7', '#F107A3', '#FFE14D'], ['#00C6FF', '#0061FF', '#FFE14D'],
  ['#0BAB64', '#3BB78F', '#FFF36B'], ['#F7971E', '#FF4E50', '#FFFFFF'], ['#8E2DE2', '#4A00E0', '#7CFFCB'],
];
const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const back = (x: number) => { x = Math.min(1, Math.max(0, x)); const c = 1.70158; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };

function wrapWords(ctx: CanvasRenderingContext2D, words: string[], maxW: number, space: number): string[][] {
  const lines: string[][] = [[]]; let w = 0;
  for (const word of words) {
    const ww = ctx.measureText(word).width;
    if (lines[lines.length - 1].length && w + space + ww > maxW) { lines.push([]); w = 0; }
    w += (lines[lines.length - 1].length ? space : 0) + ww; lines[lines.length - 1].push(word);
  }
  return lines.slice(0, 3);
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if ((ctx as any).roundRect) (ctx as any).roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}

export function captionBox(ctx: CanvasRenderingContext2D, text: string, W: number, H: number, local = 99, dur = 100, index = 0, opts: CaptionOpts = {}) {
  if (!text) return;
  const style = opts.style || 'pop';
  const size = Math.round(Math.min(W, H) / (style === 'classic' ? 15 : 13));
  ctx.save();
  ctx.font = `900 ${size}px "Heebo", "Assistant", Arial, sans-serif`;
  ctx.direction = 'rtl'; ctx.textBaseline = 'middle';
  if (style === 'classic') {
    ctx.textAlign = 'center';
    const w = Math.min(W * 0.9, ctx.measureText(text).width + size), h = size * 1.6, y = H * 0.8;
    ctx.globalAlpha = Math.min(1, local / 0.3, Math.max(0, (dur - local) / 0.3));
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; rounded(ctx, W / 2 - w / 2, y - h / 2, w, h, h / 3); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(text, W / 2, y, W * 0.86);
    ctx.restore(); return;
  }
  const [c1, c2, hi] = style === 'brand'
    ? [opts.brand?.primary || POP[0][0], opts.brand?.secondary || opts.brand?.primary || POP[0][1], opts.brand?.accent || '#FFE14D']
    : POP[index % POP.length];
  const words = text.trim().split(/\s+/);
  const space = size * 0.3;
  const lines = wrapWords(ctx, words, W * 0.8, space);
  const lineH = size * 1.25, padX = size * 0.7, padY = size * 0.45;
  const widths = lines.map(l => l.reduce((a, w, i) => a + ctx.measureText(w).width + (i ? space : 0), 0));
  const boxW = Math.max(...widths) + padX * 2, boxH = lines.length * lineH + padY * 2;
  const cy = H * (H > W ? 0.76 : 0.8);

  // entry (0.5s) and exit (last 0.35s)
  const ENTER = 0.5, EXIT = 0.35, effect = index % 3;
  const pin = local / ENTER, pout = Math.max(0, (local - (dur - EXIT)) / EXIT);
  let dx = 0, dy = 0, scale = 1, alpha = Math.min(1, pin * 2) * (1 - ease(pout));
  if (effect === 0) dx = (1 - back(pin)) * W * 0.75;            // in from the right
  else if (effect === 1) scale = 0.3 + 0.7 * back(pin);        // zoom pop
  else dy = (1 - back(pin)) * H * 0.18;                        // up from below
  dx -= ease(pout) * W * 0.5;                                  // out to the left
  const tilt = effect === 0 ? (1 - ease(pin)) * -0.06 : 0;

  ctx.translate(W / 2 + dx, cy + dy); ctx.rotate(tilt); ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  // the pill: shadow, gradient, a white rim
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = size * 0.6; ctx.shadowOffsetY = size * 0.15;
  const g = ctx.createLinearGradient(-boxW / 2, 0, boxW / 2, 0); g.addColorStop(0, c2); g.addColorStop(1, c1);
  ctx.fillStyle = g; rounded(ctx, -boxW / 2, -boxH / 2, boxW, boxH, size * 0.55); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = size * 0.08; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.stroke();
  // a light sweeping across once, after it lands
  const sweep = (local - ENTER) / 0.7;
  if (sweep > 0 && sweep < 1) {
    ctx.save(); rounded(ctx, -boxW / 2, -boxH / 2, boxW, boxH, size * 0.55); ctx.clip();
    const sx = -boxW / 2 - boxW * 0.3 + sweep * boxW * 1.6;
    const sg = ctx.createLinearGradient(sx - size, 0, sx + size, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.5, 'rgba(255,255,255,0.45)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg; ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH); ctx.restore();
  }
  // words: pop in one after the other, the "spoken" one highlighted
  const n = words.length;
  const step = Math.min(0.12, (dur * 0.35) / Math.max(1, n));
  const talkFrom = ENTER * 0.6, talkTo = Math.max(talkFrom + 0.5, dur - EXIT - 0.2);
  const spoken = Math.min(n - 1, Math.floor(((local - talkFrom) / (talkTo - talkFrom)) * n));
  ctx.textAlign = 'right';
  let k = 0;
  lines.forEach((line, li) => {
    let x = widths[li] / 2;
    const y = -boxH / 2 + padY + lineH * (li + 0.5);
    line.forEach((word, wi) => {
      const ww = ctx.measureText(word).width;
      const wp = (local - ENTER * 0.5 - k * step) / 0.22;
      if (wp > 0) {
        const s = 0.4 + 0.6 * back(wp), active = k === spoken && local > talkFrom;
        ctx.save();
        ctx.translate(x - ww / 2, y); ctx.scale(active ? s * 1.08 : s, active ? s * 1.08 : s);
        ctx.globalAlpha = alpha * Math.min(1, wp * 1.5);
        ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.16; ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.strokeText(word, ww / 2, 0);
        ctx.fillStyle = active ? hi : '#FFFFFF';
        ctx.fillText(word, ww / 2, 0);
        ctx.restore();
      }
      x -= ww + space; k++;
      void wi;
    });
  });
  ctx.restore();
}

export async function composeVideo(scenes: ComposeScene[], aspect: '9:16' | '16:9', onProgress: (pct: number) => void, captions: CaptionOpts = {}): Promise<Blob> {
  const mime = recorderMime();
  if (!mime) throw new Error('הדפדפן הזה לא יודע להקליט וידאו - נסו בכרום במחשב');
  const [W, H] = aspect === '16:9' ? [1920, 1080] : [1080, 1920];
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();

  // prepare every scene: decoded audio, a loaded picture / clip, its length
  await loadCaptionFont();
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
    if (p.caption) captionBox(ctx, p.caption, W, H, local, p.dur, i, captions);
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
