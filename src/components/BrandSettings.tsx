// "🎨 מותג" (Haim, 2026-11-30): ONE brand definition for the organic posts and the paid campaigns -
// colours, logo, fonts, tone, visual style notes and fixed texts (phone, address, links, hashtags).
// Opened from the top of both "📣 ממומן" and "📝 אורגני" (server/brand.ts, GET/PUT /api/brand).
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Trash2, X } from 'lucide-react';

type Brand = {
  name: string;
  colors: Record<'primary' | 'secondary' | 'accent' | 'background' | 'text', string>;
  fonts: { heading: string; body: string };
  tone: string; styleNotes: string;
  fixedTexts: { label: string; value: string }[];
  logo: string | null;
};
const COLOR_LABELS: Record<string, string> = { primary: 'ראשי', secondary: 'משני', accent: 'הדגשה', background: 'רקע', text: 'טקסט' };
const PRESETS = ['טלפון', 'כתובת', 'אתר', 'קישור לקביעת תור', 'וואטסאפ', 'האשטגים'];

// Shrinks the logo in the browser to ≤1200px PNG (kept transparent) so it stays well under the limit.
async function logoToDataUrl(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const png = c.toDataURL('image/png');
  return png.length <= 1_400_000 ? png : c.toDataURL('image/jpeg', 0.85);
}

export default function BrandSettings({ onClose }: { onClose: () => void }) {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [fonts, setFonts] = useState<string[]>([]);
  const [logoChanged, setLogoChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/brand').then(r => r.json()).then(d => {
      if (d?.success) { setBrand(d.brand); setFonts(d.fonts || []); } else setMsg(d?.error || 'לא הצלחנו לקרוא את המותג');
    }).catch(() => setMsg('שגיאת רשת'));
  }, []);

  if (!brand) return <div className="bg-white border rounded-xl p-4 text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {msg || 'טוען…'}</div>;
  const set = (patch: Partial<Brand>) => setBrand({ ...brand, ...patch });

  const save = async () => {
    setBusy(true); setMsg('');
    const { logo, ...rest } = brand;
    const d = await fetch('/api/brand', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: rest, ...(logoChanged ? { logo: logo || null } : {}) }) }).then(r => r.json()).catch(() => null);
    setBusy(false);
    if (d?.success) { setBrand(d.brand); setLogoChanged(false); setMsg('✓ נשמר - המותג חל על הפוסטים והקמפיינים'); } else setMsg(d?.error || 'השמירה נכשלה');
  };

  const pickLogo = async (f?: File) => {
    if (!f) return;
    try { set({ logo: await logoToDataUrl(f) }); setLogoChanged(true); } catch { setMsg('לא הצלחנו לקרוא את התמונה'); }
  };

  return (
    <div dir="rtl" className="bg-white border border-gray-200 rounded-xl p-4 space-y-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-base text-gray-800">🎨 מותג העסק</h2>
        <button onClick={onClose} className="text-gray-500 hover:text-gray-800"><X className="w-4 h-4" /></button>
      </div>
      <p className="text-xs text-gray-500">מגדירים פעם אחת - משמש גם בפוסטים האורגניים (טקסט, תמונות, סרטונים) וגם בקמפיינים הממומנים.</p>

      <label className="block">
        <span className="font-bold text-gray-700">שם העסק</span>
        <input value={brand.name} onChange={e => set({ name: e.target.value })} className="mt-1 w-full border rounded-lg px-3 py-2" />
      </label>

      <div>
        <div className="font-bold text-gray-700 mb-1">לוגו</div>
        <div className="flex items-center gap-3">
          <div className="w-20 h-20 rounded-lg border bg-[repeating-conic-gradient(#eee_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] flex items-center justify-center overflow-hidden">
            {brand.logo ? <img src={brand.logo} alt="לוגו" className="max-w-full max-h-full object-contain" /> : <span className="text-xs text-gray-400">אין</span>}
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
          <button onClick={() => fileRef.current?.click()} className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-bold">{brand.logo ? 'החלפה' : 'העלאת לוגו'}</button>
          {brand.logo && <button onClick={() => { set({ logo: null }); setLogoChanged(true); }} className="text-red-600 text-xs">הסרה</button>}
        </div>
        <p className="text-xs text-gray-500 mt-1">עדיף PNG שקוף.</p>
      </div>

      <div>
        <div className="font-bold text-gray-700 mb-1">צבעים</div>
        <div className="flex flex-wrap gap-3">
          {(Object.keys(COLOR_LABELS) as (keyof Brand['colors'])[]).map(k => (
            <label key={k} className="flex items-center gap-2">
              <input type="color" value={brand.colors[k]} onChange={e => set({ colors: { ...brand.colors, [k]: e.target.value.toUpperCase() } })} className="w-9 h-9 rounded border p-0.5" />
              <span className="text-xs text-gray-600">{COLOR_LABELS[k]}<br /><span className="text-gray-400" dir="ltr">{brand.colors[k]}</span></span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        {(['heading', 'body'] as const).map(k => (
          <label key={k} className="block">
            <span className="font-bold text-gray-700">{k === 'heading' ? 'גופן כותרות' : 'גופן טקסט'}</span>
            <select value={brand.fonts[k]} onChange={e => set({ fonts: { ...brand.fonts, [k]: e.target.value } })} className="mt-1 w-full border rounded-lg px-3 py-2">
              {fonts.map(f => <option key={f}>{f}</option>)}
            </select>
            <span className="block mt-1 text-lg" style={{ fontFamily: `'${brand.fonts[k]}', sans-serif` }}>אבגד הוז 123 – דוגמה</span>
          </label>
        ))}
      </div>
      {fonts.length > 0 && <link rel="stylesheet" href={`https://fonts.googleapis.com/css2?${fonts.map(f => `family=${encodeURIComponent(f)}`).join('&')}&display=swap`} />}

      <label className="block">
        <span className="font-bold text-gray-700">טון דיבור</span>
        <textarea value={brand.tone} onChange={e => set({ tone: e.target.value })} rows={2} placeholder="למשל: חם, מקצועי, בגובה העיניים, בלי סלנג" className="mt-1 w-full border rounded-lg px-3 py-2" />
      </label>
      <label className="block">
        <span className="font-bold text-gray-700">סגנון ויזואלי לתמונות וסרטונים</span>
        <textarea value={brand.styleNotes} onChange={e => set({ styleNotes: e.target.value })} rows={2} placeholder="למשל: תמונות בהירות ונקיות, אנשים מחייכים, בלי טקסט על התמונה" className="mt-1 w-full border rounded-lg px-3 py-2" />
      </label>

      <div>
        <div className="font-bold text-gray-700 mb-1">טקסטים קבועים (טלפון, כתובת, קישורים…)</div>
        <div className="space-y-2">
          {brand.fixedTexts.map((t, i) => (
            <div key={i} className="flex gap-2 items-start">
              <input value={t.label} onChange={e => set({ fixedTexts: brand.fixedTexts.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} placeholder="שם" className="w-32 border rounded-lg px-2 py-1.5" />
              <textarea value={t.value} onChange={e => set({ fixedTexts: brand.fixedTexts.map((x, j) => j === i ? { ...x, value: e.target.value } : x) })} rows={1} placeholder="הטקסט" className="flex-1 border rounded-lg px-2 py-1.5" />
              <button onClick={() => set({ fixedTexts: brand.fixedTexts.filter((_, j) => j !== i) })} className="text-red-600 p-1.5"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-1 mt-2">
          {PRESETS.filter(p => !brand.fixedTexts.some(t => t.label === p)).map(p => (
            <button key={p} onClick={() => set({ fixedTexts: [...brand.fixedTexts, { label: p, value: '' }] })} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200">+ {p}</button>
          ))}
          <button onClick={() => set({ fixedTexts: [...brand.fixedTexts, { label: '', value: '' }] })} className="text-xs px-2 py-1 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center gap-1"><Plus className="w-3 h-3" /> אחר</button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button onClick={save} disabled={busy} className="bg-[#075E54] text-white font-bold rounded-lg px-4 py-2 disabled:opacity-50">{busy ? 'שומר…' : 'שמירה'}</button>
        {msg && <span className={`text-xs ${msg.startsWith('✓') ? 'text-green-700' : 'text-red-700'}`}>{msg}</span>}
      </div>
    </div>
  );
}
