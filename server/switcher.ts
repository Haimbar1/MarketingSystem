import type express from 'express';
import jwt from 'jsonwebtoken';
import { SESSION_HEADER, sessionFromPortalToken, verifySession } from './session.js';

// In-app switchers (module + business). They proxy the portal's server-to-server SSO endpoints.
// The email always comes from the signed session, never from the request.
const MODULE_KEY = 'marketing';
const portalBase = () => (process.env.PORTAL_URL || 'https://portal.smartesek.com').replace(/\/+$/, '');

export async function callPortal(endpoint: string, email: string, extra: Record<string, unknown> = {}) {
  const token = jwt.sign({ email }, process.env.SSO_SHARED_SECRET || '', { expiresIn: '30s' });
  const r = await fetch(`${portalBase()}/api/sso/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, ...extra }),
  });
  return { ok: r.ok, status: r.status, data: (await r.json().catch(() => ({}))) as any };
}

export function registerSwitcherRoutes(app: express.Express, requestHost: (req: express.Request) => string) {
  const who = (req: express.Request) => verifySession(String(req.headers[SESSION_HEADER] || '').trim());

  // modules this person can open (without this one)
  app.get('/api/auth/modules', async (req, res) => {
    const u = who(req);
    if (!u) return res.status(401).json({ error: 'not-authenticated' });
    if (!process.env.SSO_SHARED_SECRET) return res.json({ modules: [] });
    try {
      const { ok, data } = await callPortal('modules', u.email);
      const modules = ok && Array.isArray(data.modules) ? data.modules : [];
      res.json({ modules: modules.filter((m: any) => String(m.key).toLowerCase() !== MODULE_KEY && m.base_url) });
    } catch { res.json({ modules: [] }); }
  });

  // open another module in the current business (falls back to any business of theirs)
  app.post('/api/auth/open-module', async (req, res) => {
    const u = who(req);
    if (!u) return res.status(401).json({ error: 'not-authenticated' });
    const key = String(req.body?.moduleKey || '').trim();
    if (!key || key.toLowerCase() === MODULE_KEY) return res.status(400).json({ error: 'missing-module' });
    if (!process.env.SSO_SHARED_SECRET) return res.status(500).json({ error: 'sso-not-configured' });
    try {
      let out = await callPortal('token-for', u.email, { moduleKey: key, tenantId: Number(u.tenantId) });
      if (!out.ok && out.data.error === 'no-access-to-tenant') out = await callPortal('token-for', u.email, { moduleKey: key });
      if (!out.ok || !out.data.ssoToken || !out.data.baseUrl) {
        return res.status(out.status === 403 ? 403 : 502).json({ error: out.data.error || 'open-failed' });
      }
      const url = new URL(out.data.baseUrl);
      url.searchParams.set('sso_token', out.data.ssoToken);
      res.json({ url: url.toString() });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'open-failed' }); }
  });

  // businesses that have THIS module and that the person may open it in
  app.get('/api/auth/businesses', async (req, res) => {
    const u = who(req);
    if (!u) return res.status(401).json({ error: 'not-authenticated' });
    if (!process.env.SSO_SHARED_SECRET) return res.json({ tenants: [] });
    try {
      const { ok, data } = await callPortal('tenants', u.email, { moduleKey: MODULE_KEY });
      res.json({ tenants: ok && Array.isArray(data.tenants) ? data.tenants : [] });
    } catch { res.json({ tenants: [] }); }
  });

  // switch business: portal token for THIS module in the chosen business, verified like a normal sign-in
  app.post('/api/auth/switch', async (req, res) => {
    const u = who(req);
    if (!u) return res.status(401).json({ error: 'not-authenticated' });
    const tenantId = Number(req.body?.tenantId);
    if (!tenantId) return res.status(400).json({ error: 'missing-tenant' });
    if (!process.env.SSO_SHARED_SECRET) return res.status(500).json({ error: 'sso-not-configured' });
    try {
      const { ok, status, data } = await callPortal('token-for', u.email, { moduleKey: MODULE_KEY, tenantId });
      if (!ok || !data.ssoToken) return res.status(status === 403 ? 403 : 502).json({ error: data.error || 'switch-failed' });
      const r = sessionFromPortalToken(String(data.ssoToken), requestHost(req));
      if ('error' in r) return res.status(401).json({ error: r.error });
      res.json({ success: true, session: r.session, user: r.claims });
    } catch (e: any) { res.status(500).json({ error: e?.message || 'switch-failed' }); }
  });
}
