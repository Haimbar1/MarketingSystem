// Joins the video studio's scenes into one video, in the browser (Vercel functions can't render video):
// each scene's picture (slow zoom) or clip on a canvas, its ElevenLabs narration on the audio track, an
// optional Hebrew caption, recorded in real time with MediaRecorder (MP4 where the browser can, else WebM —
// Meta takes both). The tab must stay open and visible while it records (the browser slows hidden tabs).

export type Motion = { type: 'price' | 'tags' | 'calendar' | 'cta'; title?: string; items?: string[]; price?: string; oldPrice?: string; button?: string };
export type ComposeScene = { kind: 'image' | 'video' | 'motion'; visual?: Blob | null; audio?: Blob | null; seconds: number; caption?: string; motion?: Motion; confetti?: boolean };
export type ComposeOpts = { music?: Blob | null; colors?: { primary?: string; secondary?: string; accent?: string } };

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


// ---------- 🎨 animated graphic scenes (Haim, 2026-12-12 — like the video we once made from a web page:
// prices, name tags, a calendar with a tapping hand, confetti) — drawn on the canvas, no picture needed ----------
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const eOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const eBack = (x: number) => { const c = 1.70158, t = clamp01(x) - 1; return 1 + (c + 1) * t * t * t + c * t * t; };
const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
type Pal = { primary: string; secondary: string; accent: string };
const palOf = (c?: ComposeOpts['colors']): Pal => ({ primary: c?.primary || '#6D28D9', secondary: c?.secondary || '#DB2777', accent: c?.accent || '#FDE047' });

function heText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, opts: { align?: CanvasTextAlign; stroke?: boolean; dir?: CanvasDirection; weight?: number } = {}) {
  ctx.font = `${opts.weight || 900} ${size}px Heebo, Arial, sans-serif`;
  ctx.direction = opts.dir || 'rtl'; ctx.textAlign = opts.align || 'center'; ctx.textBaseline = 'middle';
  if (opts.stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.12; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.strokeText(text, x, y); }
  ctx.fillStyle = fill; ctx.fillText(text, x, y);
}
function fitSize(ctx: CanvasRenderingContext2D, text: string, size: number, maxW: number) {
  ctx.font = `900 ${size}px Heebo, Arial, sans-serif`;
  const w = ctx.measureText(text).width;
  return w > maxW ? Math.max(24, Math.floor(size * maxW / w)) : size;
}
function pointer(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, press: number) {
  ctx.save(); ctx.translate(x, y); ctx.scale(1 - 0.15 * press, 1 - 0.15 * press);
  ctx.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('👆', 0, -size * 0.08); ctx.restore();
}
function ripple(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, k: number) {
  if (k <= 0 || k >= 1) return;
  ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#fff'; ctx.lineWidth = r * 0.08;
  ctx.beginPath(); ctx.arc(x, y, r * (0.3 + k), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
}
function background(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, pal: Pal) {
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, pal.primary); g.addColorStop(1, pal.secondary);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // slow soft circles so it never looks frozen
  for (let i = 0; i < 6; i++) {
    const r = Math.min(W, H) * (0.18 + 0.07 * (i % 3));
    const x = W * (0.15 + 0.7 * ((i * 0.37 + t * 0.03 * (i % 2 ? 1 : -1)) % 1 + 1) % 1);
    const y = H * (0.1 + 0.8 * ((i * 0.61 + t * 0.02) % 1));
    ctx.fillStyle = `rgba(255,255,255,${0.05 + 0.02 * (i % 3)})`; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
}

// when each template has its "moment" (confetti then)
export function motionMoment(m: Motion | undefined, dur: number) {
  if (!m) return 0.3;
  return m.type === 'price' ? 1.6 : m.type === 'calendar' ? 1.85 : m.type === 'cta' ? dur * 0.62 : 0.4 + 0.35 * Math.max(0, (m.items?.length || 1) - 1);
}

export function drawMotion(ctx: CanvasRenderingContext2D, m: Motion, W: number, H: number, t: number, dur: number, pal: Pal) {
  const u = Math.min(W, H) / 1080, cx = W / 2;
  background(ctx, W, H, t, pal);
  ctx.save();
  const title = (m.title || '').trim();
  const titleY = H * (H > W ? 0.24 : 0.2);
  if (title) {
    const k = eOut(t / 0.5);
    ctx.globalAlpha = k;
    heText(ctx, title, cx, titleY - (1 - k) * 80 * u, fitSize(ctx, title, 92 * u, W * 0.86), '#fff', { stroke: true });
    ctx.globalAlpha = 1;
  }
  if (m.type === 'price') {
    const val = Number(String(m.price || '').replace(/,/g, '')) || 0;
    const old = String(m.oldPrice || '').trim();
    const pY = H * 0.55;
    // a slowly turning burst behind the price
    ctx.save(); ctx.translate(cx, pY); ctx.rotate(t * 0.4); ctx.globalAlpha = 0.18 * eOut((t - 0.6) / 0.5); ctx.fillStyle = '#fff';
    ctx.beginPath(); for (let i = 0; i < 32; i++) { const r = (i % 2 ? 0.62 : 1) * 340 * u, a = (i / 32) * Math.PI * 2; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.restore();
    if (old) {
      const k = eOut((t - 0.35) / 0.4), oY = H * 0.38;
      ctx.globalAlpha = k * 0.85; heText(ctx, `₪${old}`, cx, oY, 120 * u, '#fff', { dir: 'ltr' }); ctx.globalAlpha = 1;
      ctx.font = `900 ${120 * u}px Heebo, Arial, sans-serif`; const ow = ctx.measureText(`₪${old}`).width;
      const sk = eOut((t - 0.75) / 0.3);
      if (sk > 0) { ctx.strokeStyle = '#EF4444'; ctx.lineWidth = 14 * u; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(cx - ow / 2 - 10 * u, oY + 20 * u); ctx.lineTo(cx - ow / 2 - 10 * u + (ow + 20 * u) * sk, oY - 20 * u); ctx.stroke(); }
    }
    if (val || m.price) {
      const ck = clamp01((t - 0.8) / 0.8);
      const n = val ? Math.round(val * eOut(ck)) : 0;
      const pop = t < 1.6 ? 0.7 + 0.3 * eOut((t - 0.8) / 0.8) : 1 + 0.12 * Math.max(0, 1 - (t - 1.6) / 0.3) + 0.02 * Math.sin((t - 1.6) * 4);
      if (t > 0.8) {
        ctx.save(); ctx.translate(cx, pY); ctx.scale(pop, pop);
        heText(ctx, `₪${val ? n.toLocaleString('he-IL') : m.price}`, 0, 0, 250 * u, pal.accent, { dir: 'ltr', stroke: true });
        ctx.restore();
      }
    }
  } else if (m.type === 'tags') {
    const items = (m.items || []).slice(0, 4);
    const pw = Math.min(W * 0.78, 820 * u), ph = 130 * u, gap = 40 * u;
    const y0 = H * 0.5 - ((items.length - 1) * (ph + gap)) / 2;
    items.forEach((it, i) => {
      const k = eBack((t - 0.4 - i * 0.35) / 0.45);
      if (k <= 0) return;
      const x = cx - pw / 2 + (1 - k) * W * 0.7, y = y0 + i * (ph + gap) - ph / 2;
      ctx.globalAlpha = clamp01(k * 1.5);
      ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 24 * u; rounded(ctx, x, y, pw, ph, ph / 2); ctx.fill(); ctx.shadowBlur = 0;
      // a check circle at the start of the line (right side in Hebrew)
      ctx.fillStyle = pal.primary; ctx.beginPath(); ctx.arc(x + pw - ph / 2, y + ph / 2, ph * 0.34, 0, Math.PI * 2); ctx.fill();
      heText(ctx, '✓', x + pw - ph / 2, y + ph / 2 + 2 * u, 64 * u, '#fff', { dir: 'ltr' });
      heText(ctx, it, x + pw - ph - 20 * u, y + ph / 2, fitSize(ctx, it, 62 * u, pw - ph * 1.6), '#1F2937', { align: 'right' });
      ctx.globalAlpha = 1;
    });
  } else if (m.type === 'calendar') {
    const cw = Math.min(W * 0.82, 860 * u), cell = cw / 7, rows = 5, head = 120 * u;
    const ch = head + cell * 0.7 + cell * rows + 30 * u;
    const z = eBack(t / 0.55);
    const x0 = cx - cw / 2, y0 = H * 0.56 - ch / 2;
    ctx.save(); ctx.translate(cx, H * 0.56); ctx.scale(z, z); ctx.translate(-cx, -H * 0.56);
    ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 30 * u; rounded(ctx, x0, y0, cw, ch, 36 * u); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = pal.primary; rounded(ctx, x0, y0, cw, head, 36 * u); ctx.fill(); ctx.fillRect(x0, y0 + head / 2, cw, head / 2);
    const now = new Date();
    heText(ctx, `${HEB_MONTHS[now.getMonth()]} ${now.getFullYear()}`, cx, y0 + head / 2, 58 * u, '#fff');
    'אבגדהוש'.split('').forEach((d, c) => heText(ctx, d, x0 + cw - cell * (c + 0.5), y0 + head + cell * 0.35, 40 * u, '#6B7280', { weight: 700 }));
    const target = { r: 2, c: 3 }, day0 = 1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < 7; c++) {
      const n = r * 7 + c + day0; if (n > 30) continue;
      const x = x0 + cw - cell * (c + 0.5), y = y0 + head + cell * 0.7 + cell * (r + 0.5);
      const hit = r === target.r && c === target.c, on = hit && t > 1.85;
      if (on) { const k = eBack((t - 1.85) / 0.35); ctx.fillStyle = pal.accent; ctx.beginPath(); ctx.arc(x, y, cell * 0.42 * k, 0, Math.PI * 2); ctx.fill(); }
      heText(ctx, on && t > 2.1 ? '✓' : String(n), x, y, (on ? 50 : 42) * u, on ? '#1F2937' : c === 6 ? '#9CA3AF' : '#111827', { dir: 'ltr', weight: on ? 900 : 600 });
    }
    ctx.restore();
    const tx = x0 + cw - cell * (target.c + 0.5), ty = y0 + head + cell * 0.7 + cell * (target.r + 0.5);
    const mk = eOut((t - 0.8) / 0.8), press = t > 1.7 && t < 2.0 ? Math.sin(((t - 1.7) / 0.3) * Math.PI) : 0;
    if (t > 0.8) pointer(ctx, W * 0.92 + (tx - W * 0.92) * mk, H * 0.98 + (ty - H * 0.98) * mk, 150 * u, press);
    ripple(ctx, tx, ty, cell, (t - 1.8) / 0.6);
  } else {
    const btn = (m.button || 'לפרטים').trim();
    const bY = H * 0.6, bs = fitSize(ctx, btn, 70 * u, W * 0.6);
    ctx.font = `900 ${bs}px Heebo, Arial, sans-serif`;
    const bw = Math.min(W * 0.84, ctx.measureText(btn).width + 140 * u), bh = 160 * u;
    const tap = dur * 0.62;
    const k = eBack((t - 0.35) / 0.5);
    if (k > 0) {
      const pulse = 1 + 0.035 * Math.sin(t * 6) + (t > tap && t < tap + 0.3 ? -0.06 * Math.sin(((t - tap) / 0.3) * Math.PI) : 0);
      ctx.save(); ctx.translate(cx, bY); ctx.scale(k * pulse, k * pulse);
      ctx.fillStyle = t > tap ? '#fff' : pal.accent; ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 30 * u;
      rounded(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2); ctx.fill(); ctx.shadowBlur = 0;
      heText(ctx, btn, 0, 4 * u, bs, '#1F2937');
      ctx.restore();
    }
    const mk = eOut((t - (tap - 0.8)) / 0.7), press = t > tap - 0.1 && t < tap + 0.2 ? Math.sin(((t - tap + 0.1) / 0.3) * Math.PI) : 0;
    if (t > tap - 0.8) pointer(ctx, W * 0.9 + (cx + bw * 0.2 - W * 0.9) * mk, H * 0.95 + (bY - H * 0.95) * mk, 150 * u, press);
    ripple(ctx, cx + bw * 0.2, bY, bh, (t - tap) / 0.6);
  }
  ctx.restore();
}

// 🎉 confetti from the top, a few seconds — seeded so every frame of a scene draws the same pieces
export function drawConfetti(ctx: CanvasRenderingContext2D, W: number, H: number, k: number, seed: number, pal: Pal) {
  if (k < 0 || k > 3.2) return;
  let x = (seed * 9301 + 49297) % 233280;
  const rnd = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  const colors = [pal.accent, '#fff', pal.primary, pal.secondary, '#34D399', '#60A5FA'];
  const u = Math.min(W, H) / 1080;
  for (let i = 0; i < 140; i++) {
    const sx = W * (0.5 + (rnd() - 0.5) * 0.4), vx = (rnd() - 0.5) * W * 0.9, vy = -H * (0.35 + rnd() * 0.45);
    const px = sx + vx * k, py = H * 0.45 + vy * k + 0.5 * H * 1.3 * k * k;
    if (py > H + 40) continue;
    const rot = rnd() * 6 + k * (rnd() * 10 - 5), w = (14 + rnd() * 14) * u, h = (8 + rnd() * 10) * u;
    ctx.save(); ctx.translate(px, py); ctx.rotate(rot); ctx.globalAlpha = k > 2.4 ? Math.max(0, (3.2 - k) / 0.8) : 1;
    ctx.fillStyle = colors[i % colors.length]; ctx.fillRect(-w / 2, -h / 2, w, h * Math.abs(Math.cos(k * 6 + i))); ctx.restore();
  }
}

// 🎵 the music's level over time: low under every narration, back up between them, fade in / out
export function musicKeyframes(speech: { a: number; b: number }[], total: number, base = 0.32, duck = 0.08): [number, number][] {
  const iv = [...speech].sort((x, y) => x.a - y.a).reduce<{ a: number; b: number }[]>((acc, s) => {
    const last = acc[acc.length - 1];
    if (last && s.a - 0.25 < last.b + 0.6) last.b = Math.max(last.b, s.b); else acc.push({ ...s });
    return acc;
  }, []);
  const pts: [number, number][] = [[0, 0]];
  const firstA = iv[0]?.a ?? Infinity;
  pts.push([Math.max(0.05, Math.min(0.7, firstA)), firstA <= 0.7 ? duck : base]);
  for (const { a, b } of iv) {
    const lastT = pts[pts.length - 1][0];
    if (a - 0.25 > lastT + 0.01) pts.push([a - 0.25, base]);
    pts.push([Math.max(a, pts[pts.length - 1][0] + 0.01), duck]);
    pts.push([Math.max(b, pts[pts.length - 1][0] + 0.01), duck]);
    pts.push([b + 0.35, base]);
  }
  const end = Math.max(0.2, total - 1.5);
  const kept = pts.filter(p => p[0] < end);
  kept.push([end, kept[kept.length - 1][1]], [total, 0]);
  return kept;
}

export async function composeVideo(scenes: ComposeScene[], aspect: '9:16' | '16:9', onProgress: (pct: number) => void, captions: CaptionOpts = {}, opts: ComposeOpts = {}): Promise<Blob> {
  const pal = palOf(opts.colors || captions.brand);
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
    if (s.kind === 'motion' || !s.visual) {
      const dur = Math.max(s.seconds, audio ? audio.duration + 0.4 : 0, s.kind === 'motion' ? motionMoment(s.motion, s.seconds) + 0.9 : 0);
      return { ...s, audio, el: null as HTMLImageElement | HTMLVideoElement | null, url: '', dur };
    }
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
    if (p.kind === 'motion' || !p.el) drawMotion(ctx, p.motion || { type: 'cta' }, W, H, local, p.dur, pal);
    else if (p.el instanceof HTMLVideoElement) cover(ctx, p.el, p.el.videoWidth, p.el.videoHeight, W, H);
    else cover(ctx, p.el, p.el.naturalWidth, p.el.naturalHeight, W, H, 1 + 0.08 * (local / p.dur));
    const fade = Math.min(1, local / 0.25);
    if (fade < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - fade})`; ctx.fillRect(0, 0, W, H); }
    if (p.confetti) drawConfetti(ctx, W, H, local - (p.kind === 'motion' ? motionMoment(p.motion, p.dur) : 0.3), i + 1, pal);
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
  // 🎵 background music: loops if shorter than the film, lowered under every narration
  let music: AudioBufferSourceNode | null = null;
  if (opts.music) {
    try {
      const buf = await ac.decodeAudioData(await opts.music.arrayBuffer());
      music = ac.createBufferSource(); music.buffer = buf; music.loop = buf.duration < total;
      const g = ac.createGain();
      const speech = prepared.map((p, i) => p.audio ? { a: starts[i] + 0.15, b: starts[i] + 0.15 + p.audio.duration } : null).filter(Boolean) as { a: number; b: number }[];
      musicKeyframes(speech, total).forEach(([t, v], k) => { if (k === 0) g.gain.setValueAtTime(v, t0 + t); else g.gain.linearRampToValueAtTime(v, t0 + t); });
      music.connect(g); g.connect(dest); music.start(t0); music.stop(t0 + total + 0.3);
    } catch { music = null; }
  }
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
  prepared.forEach(p => { if (p.el instanceof HTMLVideoElement) p.el.pause(); if (p.url) URL.revokeObjectURL(p.url); });
  try { music?.stop(); } catch { /* already stopped */ }
  await ac.close();
  onProgress(100);
  return new Blob(chunks, { type: mime.split(';')[0] });
}
