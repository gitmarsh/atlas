/* Admin > Integrations: the eight core providers, their credentials (encrypted), test, sync and pulled objects. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadSeed } from '../seed/load-seed.js';
import type { RoutePlugin } from '../app.js';
import { all, one, run as sqlRun, tx, newId, nowIso, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../identity/shared.js';
import { PROVIDERS, CORE_CODES } from '../integrations/providers.js';
import {
  adapterFor, contextFor, encryptCredentials, integrationJson, missingCredentials, nextRun, runJson,
  validateCredentials, SCHEDULES, type IntegrationRow,
} from '../integrations/runner.js';

type RecordRow = Record<string, unknown>;

const providerCodes = PROVIDERS.map((p) => p.code);

const connectSchema = z.object({
  provider: z.enum(CORE_CODES as [string, ...string[]]),
  name: z.string().trim().max(80).optional(),
  companyId: z.string().optional().nullable(),
  config: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  schedule: z.enum(SCHEDULES).optional(),
});

const updateSchema = connectSchema.partial({ provider: true }).extend({
  status: z.enum(['active', 'paused']).optional(),
  clearCredentials: z.boolean().optional(),
});

function getRow(db: DB, id: string): IntegrationRow {
  const row = one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', id);
  if (!row) throw ApiError.notFound('Integration');
  return row;
}

const integrations: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  /** The catalogue the prototype shows: providers not in the core eight stay as "planned". */
  function plannedCatalog(): { name: string; desc: string; cat: string; planned: boolean }[] {
    const core = new Set(PROVIDERS.map((p) => p.name));
    const fromSeed = (loadSeed().SEED_MORE.catalog as { name: string; desc: string; cat: string }[]) ?? [];
    return fromSeed.filter((c) => !core.has(c.name)).map((c) => ({ ...c, planned: true }));
  }

  app.get('/api/admin/integrations/providers', async () => ({ items: PROVIDERS }));

  app.get('/api/admin/integrations', async () => ({
    items: all<IntegrationRow>(db, 'SELECT * FROM integrations ORDER BY name').map((r) => integrationJson(db, r)),
    providers: PROVIDERS,
    catalog: plannedCatalog(),
  }));

  app.post('/api/admin/integrations', async (req, rep) => {
    const body = parse(connectSchema, req.body);
    if (body.companyId && !one(db, 'SELECT id FROM companies WHERE id = ?', body.companyId)) throw ApiError.notFound('Company');
    const credentials = validateCredentials(body.provider, body.credentials ?? {});
    const id = newId('int');
    const name = body.name?.trim() || PROVIDERS.find((p) => p.code === body.provider)!.name;
    const created = nowIso();
    tx(db, () => {
      db.prepare(
        `INSERT INTO integrations (id, name, provider, company_id, status, config, credentials, schedule, last_run_at, last_error, next_run, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      ).run(id, name, body.provider, body.companyId ?? null, 'active', JSON.stringify(body.config ?? {}), encryptCredentials(credentials), body.schedule ?? 'daily', created);
      logActivity(db, { actorUserId: req.user!.id, action: 'created integration', title: name });
    });
    return rep.code(201).send(integrationJson(db, getRow(db, id)));
  });

  app.get('/api/admin/integrations/:id', async (req) => {
    const row = getRow(db, (req.params as { id: string }).id);
    const runs = all<RecordRow>(db, 'SELECT * FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT 20', row.id).map(runJson);
    return { ...integrationJson(db, row), runs };
  });

  app.put('/api/admin/integrations/:id', async (req) => {
    const { id } = req.params as { id: string };
    const row = getRow(db, id);
    const body = parse(updateSchema, req.body);
    if (body.companyId && !one(db, 'SELECT id FROM companies WHERE id = ?', body.companyId)) throw ApiError.notFound('Company');
    const next: IntegrationRow = { ...row };
    if (body.name !== undefined) next.name = z.string().trim().min(1).max(80).parse(body.name);
    if (body.provider !== undefined) next.provider = body.provider;
    if (body.companyId !== undefined) next.company_id = body.companyId || null;
    if (body.config !== undefined) next.config = JSON.stringify(body.config);
    if (body.credentials !== undefined) {
      next.credentials = encryptCredentials({ ...contextFor(row).credentials, ...validateCredentials(next.provider, body.credentials) });
    }
    if (body.clearCredentials) next.credentials = '';
    if (body.schedule !== undefined) next.schedule = body.schedule;
    if (body.status !== undefined) {
      next.status = body.status;
      if (body.status === 'active') next.last_error = null;
    }
    next.next_run = nextRun(next);
    tx(db, () => {
      sqlRun(db, `UPDATE integrations SET name = ?, provider = ?, company_id = ?, status = ?, config = ?, credentials = ?, schedule = ?, last_error = ?, next_run = ? WHERE id = ?`,
        next.name, next.provider, next.company_id, next.status, next.config, next.credentials, next.schedule, next.last_error, next.next_run, id);
      logActivity(db, { actorUserId: req.user!.id, action: 'updated integration', title: next.name });
    });
    return integrationJson(db, getRow(db, id));
  });

  app.delete('/api/admin/integrations/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = getRow(db, id);
    tx(db, () => {
      db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
      logActivity(db, { actorUserId: req.user!.id, action: 'deleted integration', title: existing.name });
    });
    return { ok: true };
  });

  app.post('/api/admin/integrations/:id/test', async (req) => {
    const row = getRow(db, (req.params as { id: string }).id);
    const missing = missingCredentials(row.provider, contextFor(row).credentials);
    let result: { ok: boolean; message: string };
    if (missing.length) result = { ok: false, message: `Missing ${missing.join(', ')}` };
    else {
      try {
        await adapterFor(row.provider).test(contextFor(row));
        result = { ok: true, message: 'Connected' };
      } catch (e) {
        result = { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    }
    tx(db, () => {
      // Testing never resumes a paused connection.
      const status = row.status === 'paused' ? 'paused' : result.ok ? 'active' : 'error';
      db.prepare('UPDATE integrations SET status = ?, last_error = ? WHERE id = ?').run(status, result.ok ? null : result.message, row.id);
      logActivity(db, { actorUserId: req.user!.id, action: 'tested integration', title: row.name });
    });
    return result;
  });

  app.post('/api/admin/integrations/:id/sync', async (req) => {
    const row = getRow(db, (req.params as { id: string }).id);
    const body = parse(z.object({ sync: z.string().optional() }), req.body ?? {});
    const provider = PROVIDERS.find((p) => p.code === row.provider);
    if (!provider) throw ApiError.badRequest(`Unknown provider "${row.provider}"`);
    const syncs = body.sync ? provider.syncs.filter((s) => s.key === body.sync) : provider.syncs;
    if (!syncs.length) throw ApiError.badRequest('Unknown sync', { sync: 'No such sync for this provider' });
    const missing = missingCredentials(row.provider, contextFor(row).credentials);
    if (missing.length) throw ApiError.badRequest(`Missing credentials: ${missing.join(', ')}`, { credentials: missing.join(', ') });
    if (row.status === 'paused') throw ApiError.badRequest('Integration is paused');

    const adapter = adapterFor(row.provider);
    const context = contextFor(row);
    const results: Record<string, unknown>[] = [];
    for (const s of syncs) {
      const runId = newId('run');
      const started = nowIso();
      db.prepare('INSERT INTO integration_runs (id, integration_id, started_at, status, sync) VALUES (?, ?, ?, ?, ?)').run(runId, row.id, started, 'running', s.key);
      let status = 'ok', error: string | null = null, fetched = 0, upserted = 0;
      try {
        const objects = await adapter.pull({ ...context, only: s.key }, s.key);
        fetched = objects.length;
        tx(db, () => {
          const seen = nowIso();
          for (const o of objects) {
            upserted += sqlRun(db,
              `INSERT INTO integration_objects (id, integration_id, kind, external_id, company_id, name, data, first_seen_at, last_seen_at)
               VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
               ON CONFLICT (integration_id, kind, external_id) DO UPDATE SET name = excluded.name, data = excluded.data, last_seen_at = excluded.last_seen_at`,
              newId('obj'), row.id, o.kind, o.externalId, o.name, JSON.stringify(o.data), seen, seen);
          }
          db.prepare('UPDATE integration_runs SET finished_at = ?, status = ?, fetched = ?, upserted = ?, error = NULL WHERE id = ?').run(nowIso(), 'ok', fetched, upserted, runId);
        });
      } catch (e) {
        status = 'error';
        error = e instanceof Error ? e.message : String(e);
        db.prepare('UPDATE integration_runs SET finished_at = ?, status = ?, error = ? WHERE id = ?').run(nowIso(), 'error', error, runId);
      }
      results.push(runJson({ id: runId, sync: s.key, status, started_at: started, finished_at: nowIso(), fetched, upserted, error }));
    }
    // One failed sync marks the connection, even when a later sync of the same run worked.
    const failure = results.find((r) => r.status === 'error');
    const after = { ...row, status: failure ? 'error' : 'active', last_run_at: nowIso() };
    db.prepare('UPDATE integrations SET last_run_at = ?, last_error = ?, status = ?, next_run = ? WHERE id = ?').run(after.last_run_at, failure ? String(failure.error) : null, after.status, nextRun(after), row.id);
    logActivity(db, { actorUserId: req.user!.id, action: 'ran integration', title: row.name });
    return { runs: results };
  });

  app.get('/api/admin/integrations/:id/objects', async (req) => {
    const row = getRow(db, (req.params as { id: string }).id);
    const q = req.query as { kind?: string; limit?: string };
    const limit = Math.min(500, Math.max(1, Number(q.limit ?? 200) || 200));
    const items = q.kind
      ? all<RecordRow>(db, 'SELECT * FROM integration_objects WHERE integration_id = ? AND kind = ? ORDER BY name LIMIT ?', row.id, q.kind, limit)
      : all<RecordRow>(db, 'SELECT * FROM integration_objects WHERE integration_id = ? ORDER BY kind, name LIMIT ?', row.id, limit);
    return {
      items: items.map((o) => ({ id: o.id, kind: o.kind, externalId: o.external_id, companyId: o.company_id, name: o.name, firstSeenAt: o.first_seen_at, lastSeenAt: o.last_seen_at, data: JSON.parse(String(o.data)) })),
    };
  });

  app.get('/api/admin/integrations/:id/runs', async (req) => {
    const row = getRow(db, (req.params as { id: string }).id);
    return { items: all<RecordRow>(db, 'SELECT * FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT 50', row.id).map(runJson) };
  });
};

export default integrations;
