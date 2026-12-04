import React, { useEffect, useRef, useState } from 'react';
import { Grid3x3 } from 'lucide-react';
import { setSession } from '../session';

type Mod = { id?: number; key: string; name: string; icon?: string | null; base_url?: string };
type Tenant = { id: number | string; name: string; short_name?: string | null };

const PORTAL_URL = 'https://portal.smartesek.com';
const ICONS: Record<string, string> = {
  CRM: '📇', WHATSAPP: '💬', TASKS: '✅', TASKSYSTEM: '✅', BOTAPP: '🤖', SITE: '🌐', PRICING: '🧮',
  SEOGEO: '🔎', SEO: '🔎', MARKETING: '📣', CAD: '📐', AUTOCAD: '📐', DXF: '📐', PURCHASING: '🛒', ONBOARDING: '🚀',
};
const shortName = (name: string) => name.replace(/מערכת\s*/g, '').trim() || name;

export function ModuleSwitcher() {
  const [open, setOpen] = useState(false);
  const [mods, setMods] = useState<Mod[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || mods !== null) return;
    fetch('/api/auth/modules').then(r => r.json()).then(d => setMods(d.modules || [])).catch(() => setMods([]));
  }, [open, mods]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const launch = async (key: string) => {
    setBusy(key);
    // open the tab synchronously (popup blockers), then point it at the real address
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const r = await fetch('/api/auth/open-module', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moduleKey: key }) });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error || 'failed');
      if (tab) tab.location.href = d.url; else window.location.href = d.url;
      setOpen(false);
    } catch { tab?.close(); } finally { setBusy(null); }
  };

  return (
    <div className="relative shrink-0" ref={ref}>
      <button onClick={() => setOpen(v => !v)} title="מעבר בין מערכות" className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg">
        <Grid3x3 className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute left-0 mt-2 w-64 max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-y-auto bg-white text-gray-700 rounded-xl shadow-lg border border-gray-200 p-3 z-40">
          {mods === null ? (
            <p className="text-xs text-gray-400 text-center py-4">טוען...</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <a href={PORTAL_URL} title="מעבר לפורטל" className="flex flex-col items-center gap-1 p-2 rounded-lg hover:bg-gray-50">
                <span className="text-2xl">🏠</span>
                <span className="text-[10px] text-gray-600 truncate w-full text-center">הפורטל</span>
              </a>
              {mods.map(m => (
                <button key={m.key} onClick={() => launch(m.key)} disabled={busy === m.key} title={m.name}
                  className="flex flex-col items-center gap-1 p-2 rounded-lg hover:bg-gray-50 disabled:opacity-50">
                  <span className="text-2xl">{ICONS[m.key.toUpperCase()] || m.icon || '🔗'}</span>
                  <span className="text-[10px] text-gray-600 truncate w-full text-center">{shortName(m.name)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Shown only when the person can open this module in 2+ businesses.
export function BusinessSwitcher({ currentId, currentName }: { currentId: string; currentName: string }) {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    fetch('/api/auth/businesses').then(r => r.json()).then(d => setTenants(d.tenants || [])).catch(() => {});
  }, []);

  if (tenants.length < 2) return null;

  const change = async (id: string) => {
    if (!id || id === String(currentId)) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: Number(id) }) });
      const d = await r.json();
      if (!r.ok || !d.session) throw new Error(d.error || 'failed');
      setSession(d.session);
      location.reload();
    } catch { setErr('המעבר נכשל'); setBusy(false); }
  };

  return (
    <div className="shrink-0">
      <select value={String(currentId)} disabled={busy} onChange={e => change(e.target.value)} title={err || 'החלפת עסק'}
        className="text-xs bg-white/10 text-white border border-white/30 rounded-lg px-2 py-1 max-w-[9rem] sm:max-w-[14rem] disabled:opacity-60">
        {!tenants.some(t => String(t.id) === String(currentId)) && <option className="text-gray-800" value={String(currentId)}>{currentName}</option>}
        {tenants.map(t => <option className="text-gray-800" key={t.id} value={String(t.id)}>{t.short_name || t.name}</option>)}
      </select>
      {err && <span className="text-[10px] text-red-200 mr-1">{err}</span>}
    </div>
  );
}
