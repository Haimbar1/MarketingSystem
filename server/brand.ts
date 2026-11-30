// The business's brand (Haim, 2026-11-30): ONE definition shared by the organic posts and the paid
// campaigns - colours, logo, fonts, tone, visual style notes and fixed texts (phone, address, links,
// hashtags). Everything that writes text or makes media for the business reads it through getBrand().
import type express from 'express';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';

export type FixedText = { label: string; value: string };
export type Brand = {
  name: string;
  colors: { primary: string; secondary: string; accent: string; background: string; text: string };
  fonts: { heading: string; body: string };
  tone: string;
  styleNotes: string;
  fixedTexts: FixedText[];
  logo: string | null; // data URL
};

export const FONTS = ['Rubik', 'Heebo', 'Assistant', 'Open Sans', 'Alef', 'Frank Ruhl Libre', 'Secular One', 'Varela Round', 'David Libre', 'Suez One'];

export const DEFAULT_BRAND: Brand = {
  name: '',
  colors: { primary: '#075E54', secondary: '#128C7E', accent: '#F5A623', background: '#FFFFFF', text: '#1F2937' },
  fonts: { heading: 'Rubik', body: 'Assistant' },
  tone: '',
  styleNotes: '',
  fixedTexts: [],
  logo: null,
};

let ready = false;
async function ensureBrandTable() {
  const p = await ensureTables();
  if (ready) return p;
  await p.query(`CREATE TABLE IF NOT EXISTS mk_brand (
    tenant_id TEXT PRIMARY KEY,
    data JSONB NOT NULL DEFAULT '{}',
    logo TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by TEXT
  )`);
  ready = true;
  return p;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const str = (v: any, n: number) => String(v ?? '').trim().slice(0, n);

// Cleans whatever the screen (or an AI) sent into a valid Brand; unknown things are dropped.
export function cleanBrand(raw: any, logo: string | null): Brand {
  const c = raw?.colors || {};
  const col = (k: keyof Brand['colors']) => (HEX.test(String(c[k] || '')) ? String(c[k]).toUpperCase() : DEFAULT_BRAND.colors[k]);
  const font = (v: any, d: string) => (FONTS.includes(String(v)) ? String(v) : d);
  return {
    name: str(raw?.name, 80),
    colors: { primary: col('primary'), secondary: col('secondary'), accent: col('accent'), background: col('background'), text: col('text') },
    fonts: { heading: font(raw?.fonts?.heading, DEFAULT_BRAND.fonts.heading), body: font(raw?.fonts?.body, DEFAULT_BRAND.fonts.body) },
    tone: str(raw?.tone, 600),
    styleNotes: str(raw?.styleNotes, 1000),
    fixedTexts: (Array.isArray(raw?.fixedTexts) ? raw.fixedTexts : []).slice(0, 30)
      .map((t: any) => ({ label: str(t?.label, 40), value: str(t?.value, 500) }))
      .filter((t: FixedText) => t.label && t.value),
    logo,
  };
}

export async function getBrand(): Promise<Brand> {
  if (!db()) return DEFAULT_BRAND;
  try {
    const p = await ensureBrandTable();
    const r = await p.query('SELECT data, logo FROM mk_brand WHERE tenant_id=$1', [currentTenant()]);
    if (!r.rows[0]) return DEFAULT_BRAND;
    return cleanBrand(r.rows[0].data, r.rows[0].logo || null);
  } catch { return DEFAULT_BRAND; }
}

// A short, text-only view for AI prompts (no logo bytes). Empty when nothing was set.
export async function brandForAi(): Promise<Record<string, any> | null> {
  const b = await getBrand();
  if (!b.name && !b.tone && !b.styleNotes && !b.fixedTexts.length) return null;
  return { name: b.name || undefined, tone: b.tone || undefined, styleNotes: b.styleNotes || undefined, colors: b.colors, fixedTexts: b.fixedTexts.length ? b.fixedTexts : undefined };
}

const MAX_LOGO = 1_500_000;

export function registerBrandRoutes(app: express.Express) {
  app.get('/api/brand', async (_req, res) => {
    const brand = await getBrand();
    res.json({ success: true, brand, fonts: FONTS, canSave: !!db() });
  });

  app.put('/api/brand', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים (DATABASE_URL)' });
    try {
      const p = await ensureBrandTable();
      const t = currentTenant();
      const old = await getBrand();
      // logo: undefined = keep, null / '' = remove, data URL = replace
      let logo = old.logo;
      if (req.body?.logo === null || req.body?.logo === '') logo = null;
      else if (typeof req.body?.logo === 'string') {
        if (!/^data:image\/(png|jpe?g|webp);base64,/.test(req.body.logo)) return res.json({ success: false, error: 'הלוגו חייב להיות תמונה (PNG / JPG / WebP)' });
        if (req.body.logo.length > MAX_LOGO) return res.json({ success: false, error: 'הלוגו גדול מדי' });
        logo = req.body.logo;
      }
      const brand = cleanBrand(req.body?.brand || {}, logo);
      const { logo: _l, ...data } = brand;
      await p.query(
        `INSERT INTO mk_brand (tenant_id, data, logo, updated_at, updated_by) VALUES ($1,$2,$3,now(),$4)
         ON CONFLICT (tenant_id) DO UPDATE SET data=$2, logo=$3, updated_at=now(), updated_by=$4`,
        [t, JSON.stringify(data), logo, currentUser()?.email || null]);
      res.json({ success: true, brand });
    } catch (e: any) {
      res.json({ success: false, error: e?.message || 'השמירה נכשלה' });
    }
  });
}
