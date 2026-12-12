// 📋 One list of everything that was done (or tried) in Meta, from every screen (Haim, 2026-12-12 — "changes
// in all kinds of places; I need one place to see every suggestion and every change, done or failed, with a
// retry button"). Read only: retries go through each source's own route (which keeps its own checks).
//   changes  = mk_changes (every write the system made / tried in Meta, with Meta's error, undo where possible)
//   failures = what failed and can be tried again: an analyst suggestion, a planner change, a manual change,
//              a creative / copywriter job's items
import express from 'express';
import { db, ensureTables } from './db.js';
import { currentTenant, currentUser } from './tenant.js';
import { ensureJobs } from './copywriter.js';
import { ensureAnalystTables } from './analyst.js';

export async function activity(campaignId: string | null, days: number) {
  const p = await ensureTables();
  await ensureJobs();
  await ensureAnalystTables();
  const t = currentTenant();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const camp = (c: any) => !campaignId || !c || String(c) === campaignId;
  const changes = (await p.query(
    `SELECT id, campaign_id, object_type, object_id, object_name, action, title, before, after, status, error, done_by, done_at, undone_at, undone_by, undo_of
       FROM mk_changes WHERE tenant_id = $1 AND done_at >= $2 AND status <> 'retried' ${campaignId ? 'AND campaign_id = $3' : ''} ORDER BY done_at DESC LIMIT 300`,
    campaignId ? [t, since, campaignId] : [t, since],
  )).rows;

  const failures: any[] = [];
  const reports = (await p.query(`SELECT id, created_at, recommendations, manual_changes FROM mk_analyst_reports WHERE tenant_id = $1 AND created_at >= $2 ORDER BY id DESC LIMIT 40`, [t, since])).rows;
  for (const r of reports) {
    for (const rec of r.recommendations || []) {
      if (rec.result && rec.result.ok === false && ['open', 'queued'].includes(rec.status) && camp(rec.campaignId)) {
        failures.push({ kind: 'rec', key: `rec:${r.id}:${rec.id}`, reportId: Number(r.id), recId: rec.id, campaignId: rec.campaignId || null, title: rec.title, what: rec.change?.what || '', error: rec.result.error, at: rec.result.at });
      }
    }
    // the latest attempt of each manual change only (a later try of the same thing replaces it)
    const seen = new Set<string>();
    for (const m of [...(r.manual_changes || [])].reverse()) {
      const k = `${m.action}|${(m.targetIds || []).join(',')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (!m.ok && camp(m.campaignId)) failures.push({ kind: 'manual', key: `manual:${r.id}:${m.at}`, reportId: Number(r.id), campaignId: m.campaignId, title: `שינוי ידני: ${m.what || m.action}`, what: m.targetName || '', error: m.error, at: m.at, change: { action: m.action, campaignId: m.campaignId, targetIds: m.targetIds, targetName: m.targetName, params: m.params, what: m.what } });
    }
  }
  const jobs = (await p.query(`SELECT id, agent, campaign_id, status, output, result, created_at, applied_at, input FROM mk_agent_jobs WHERE tenant_id = $1 AND created_at >= $2 AND status <> 'discarded' ORDER BY id DESC LIMIT 80`, [t, since])).rows;
  const AGENT_HE: Record<string, string> = { copywriter: '✍️ קופירייטר', creative: '🎨 קריאייטיב', campaign_planner: '🧭 תכנון' };
  for (const j of jobs) {
    if (!camp(j.campaign_id)) continue;
    if (j.agent === 'campaign_planner') {
      for (const c of j.output?.changes || []) {
        if (c.status === 'failed') failures.push({ kind: 'planner', key: `planner:${j.id}:${c.id}`, jobId: Number(j.id), cid: c.id, campaignId: c.campaignId || j.campaign_id, title: `${j.input?.weekReview ? '🔍 שבוע טוב' : AGENT_HE.campaign_planner}: ${c.what || c.action}`, what: c.targetName || '', error: c.result?.error, at: c.result?.at, params: c.params || null, action: c.action });
      }
    } else if (j.status === 'applied') {
      const bad = (j.result?.results || []).filter((r: any) => !r.ok && !r.skipped && !/בקרוסלה יש כבר/.test(String(r.error || '')));
      if (bad.length) failures.push({ kind: j.agent, key: `job:${j.id}`, jobId: Number(j.id), campaignId: j.campaign_id, title: `${AGENT_HE[j.agent] || j.agent}: ${bad.length} מתוך ${(j.result?.results || []).length} לא עלו`, what: [...new Set(bad.map((b: any) => b.name).filter(Boolean))].join(', '), error: bad[0]?.error, at: j.applied_at });
    }
  }
  await p.query(`CREATE TABLE IF NOT EXISTS mk_activity_hidden (tenant_id TEXT NOT NULL, key TEXT NOT NULL, hidden_by TEXT, hidden_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, key))`);
  const hidden = new Set((await p.query(`SELECT key FROM mk_activity_hidden WHERE tenant_id = $1`, [t])).rows.map((r: any) => r.key));
  const shown = failures.filter(f => !hidden.has(f.key));
  const changesShown = changes.filter((c: any) => !hidden.has(`chg:${c.id}`));
  shown.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return { changes: changesShown, failures: shown };
}

export function registerActivityRoutes(app: express.Express) {
  // "✖️ לא לנסות שוב" - a failure taken off the list (nothing changes in Meta)
  app.post('/api/activity/hide', async (req, res) => {
    if (!db()) return res.json({ success: false, error: 'צריך מסד נתונים' });
    try {
      const p = await ensureTables();
      await p.query(`CREATE TABLE IF NOT EXISTS mk_activity_hidden (tenant_id TEXT NOT NULL, key TEXT NOT NULL, hidden_by TEXT, hidden_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, key))`);
      const keys = (Array.isArray(req.body?.keys) ? req.body.keys : [req.body?.key]).map((k: any) => String(k || '').slice(0, 200)).filter(Boolean).slice(0, 300);
      for (const k of keys) await p.query(`INSERT INTO mk_activity_hidden (tenant_id, key, hidden_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [currentTenant(), k, currentUser()?.email || null]);
      res.json({ success: true });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });

  app.get('/api/activity', async (req, res) => {
    if (!db()) return res.json({ success: true, changes: [], failures: [], noDatabase: true });
    try {
      const campaignId = String(req.query.campaignId || '').replace(/\D/g, '') || null;
      const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
      res.json({ success: true, ...(await activity(campaignId, days)) });
    } catch (e: any) { res.json({ success: false, error: e?.message || 'שגיאה' }); }
  });
}
