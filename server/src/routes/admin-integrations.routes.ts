/* Admin > Integrations: the providers, their credentials (encrypted), test, sync and pulled objects. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, one, run as sqlRun, tx, newId, nowIso, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../identity/shared.js';
import { forgetVault } from '../integrations/bitwarden-cli.js';
import { mapSources, sourcesJson } from '../integrations/sources.js';
import { previewPasswords, syncState } from '../integrations/password-sync.js';
import { get as ninjaGet, mayWrite } from '../integrations/adapters/ninjaone-api.js';
import { customFieldList, templateList, templatesWithFields } from '../integrations/adapters/ninjaone-docs.js';
import { beginSignIn, finishSignIn, signedIn, SignInError, signOut } from '../integrations/adapters/ninjaone-user.js';
import { docsMode, docState, fieldsMode, wantsSecrets } from '../integrations/doc-links.js';
import { mappingJson, saveMapping } from '../integrations/doc-mapping.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { previewDocs, wanted } from '../integrations/doc-sync.js';
import { runSyncs, startedSync, startSyncs } from '../integrations/sync.js';
import { asProblem, ConnectError } from '../integrations/types.js';
import { adapterFor } from '../integrations/adapters/index.js';
import { PROVIDERS, CORE_CODES } from '../integrations/providers.js';
import {
  contextFor, encryptCredentials, integrationJson, missingCredentials, nextRun, runJson,
  validateCredentials, SCHEDULES, type IntegrationRow,
} from '../integrations/runner.js';

type RecordRow = Record<string, unknown>;

const providerCodes = PROVIDERS.map((p) => p.code);

const isWeb = (v: unknown) => typeof v === 'string' && /^https?:\/\//i.test(v) && URL.canParse(v);

const connectSchema = z.object({
  provider: z.enum(CORE_CODES as [string, ...string[]]),
  name: z.string().trim().max(80).optional(),
  companyId: z.string().optional().nullable(),
  config: z.record(z.string(), z.unknown()).refine((c) => !c.webUrl || isWeb(c.webUrl), { path: ['webUrl'], message: 'Enter the whole address for links, starting with https://' }).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  schedule: z.enum(SCHEDULES).optional(),
});

const updateSchema = connectSchema.partial({ provider: true }).extend({
  status: z.enum(['active', 'paused']).optional(),
  clearCredentials: z.boolean().optional(),
});

async function getRow(db: DB, id: string): Promise<IntegrationRow> {
  const row = await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', id);
  if (!row) throw ApiError.notFound('Integration');
  return row;
}

const integrations: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;
  const listed = async (r: IntegrationRow) => ({ ...await integrationJson(db, r), ...(r.provider === 'bitwarden' ? { passwordSync: await syncState(db, r.id) } : {}), ...(docsMode(r) || fieldsMode(r) ? { docs: await docState(db, r.id) } : {}), ...(r.provider === 'ninjaone' ? { signedIn: signedIn(r), webApp: !!contextFor(r).credentials.webClientId } : {}) });

  app.get('/api/admin/integrations/providers', async () => ({ items: PROVIDERS }));

  app.get('/api/admin/integrations', async () => ({
    items: await mapSeq((await all<IntegrationRow>(db, 'SELECT * FROM integrations ORDER BY name')), (r) => listed(r)),
    providers: PROVIDERS,
  }));

  app.post('/api/admin/integrations', async (req, rep) => {
    const body = parse(connectSchema, req.body);
    if (body.companyId && !await one(db, 'SELECT id FROM companies WHERE id = ?', body.companyId)) throw ApiError.notFound('Company');
    if (!PROVIDERS.find((p) => p.code === body.provider)!.baseUrl && !String(body.config?.baseUrl ?? '').trim()) throw ApiError.badRequest('Validation failed', { baseUrl: 'Enter the address of your own server' });
    const credentials = validateCredentials(body.provider, body.credentials ?? {});
    const id = newId('int');
    const name = body.name?.trim() || PROVIDERS.find((p) => p.code === body.provider)!.name;
    const created = nowIso();
    await tx(db, async () => {
      await db.prepare(
        `INSERT INTO integrations (id, name, provider, company_id, status, config, credentials, schedule, last_run_at, last_error, next_run, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      ).run(id, name, body.provider, body.companyId ?? null, 'active', JSON.stringify(body.config ?? {}), encryptCredentials(credentials), body.schedule ?? 'daily', created);
      await logActivity(db, { actorUserId: req.user!.id, action: 'created integration', title: name });
    });
    return rep.code(201).send(await listed(await getRow(db, id)));
  });

  app.get('/api/admin/integrations/:id', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    const runs = (await all<RecordRow>(db, 'SELECT * FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT 20', row.id)).map(runJson);
    return { ...await listed(row), runs };
  });

  app.put('/api/admin/integrations/:id', async (req) => tx(db, async () => {
    const { id } = req.params as { id: string };
    const row = await getRow(db, id);
    const body = parse(updateSchema, req.body);
    if (body.companyId && !await one(db, 'SELECT id FROM companies WHERE id = ?', body.companyId)) throw ApiError.notFound('Company');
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
    await sqlRun(db, `UPDATE integrations SET name = ?, provider = ?, company_id = ?, status = ?, config = ?, credentials = ?, schedule = ?, last_error = ?, next_run = ? WHERE id = ?`,
      next.name, next.provider, next.company_id, next.status, next.config, next.credentials, next.schedule, next.last_error, next.next_run, id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'updated integration', title: next.name });
    return await listed(await getRow(db, id));
  }));

  app.delete('/api/admin/integrations/:id', async (req) => tx(db, async () => {
    const { id } = req.params as { id: string };
    const existing = await getRow(db, id);
    await db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'deleted integration', title: existing.name });
    forgetVault(id);
    return { ok: true };
  }));

  app.post('/api/admin/integrations/:id/test', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    const missing = missingCredentials(row.provider, contextFor(row).credentials);
    let result: { ok: boolean; message: string };
    if (missing.length) result = { ok: false, message: `Missing ${missing.join(', ')}` };
    else {
      try {
        const said = await adapterFor(row.provider).test(contextFor(row));
        result = { ok: true, message: typeof said === 'string' ? said : 'Connected' };
      } catch (e) {
        result = { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    }
    await tx(db, async () => {
      // Testing never resumes a paused connection.
      const status = row.status === 'paused' ? 'paused' : result.ok ? 'active' : 'error';
      await db.prepare('UPDATE integrations SET status = ?, last_error = ? WHERE id = ?').run(status, result.ok ? null : result.message, row.id);
      await logActivity(db, { actorUserId: req.user!.id, action: 'tested integration', title: row.name });
    });
    return result;
  });

  /** With `wait: false` the answer comes at once, and GET on the same address tells how it goes. */
  app.post('/api/admin/integrations/:id/sync', async (req, reply) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    const body = parse(z.object({ sync: z.string().optional(), wait: z.boolean().default(true) }), req.body ?? {});
    if (!body.wait) return reply.code(202).send(startSyncs(db, row, req.user!.id, body.sync));
    return { runs: await runSyncs(db, row, req.user!.id, body.sync) };
  });

  app.get('/api/admin/integrations/:id/sync', async (req) => startedSync((await getRow(db, (req.params as { id: string }).id)).id));

  /* Bitwarden collections and folders or NinjaOne organizations, and the client each belongs to. */
  const listSources = async (row: IntegrationRow) => ({ items: await sourcesJson(db, row.id, row.provider === 'tempstick') });
  app.get('/api/admin/integrations/:id/sources', async (req) => listSources(await getRow(db, (req.params as { id: string }).id)));

  app.put('/api/admin/integrations/:id/sources', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    const body = parse(z.object({ items: z.array(z.object({ kind: z.enum(['collection', 'folder', 'organization']), id: z.string(), companyId: z.string().min(1).nullable(), create: z.boolean().optional(), home: z.boolean().optional() })).max(5000) }), req.body);
    await mapSources(db, row.id, body.items, req.user!);
    await logActivity(db, { actorUserId: req.user!.id, action: 'changed the client mapping of', title: row.name });
    return await listSources(row);
  });

  /* What there is to choose from: the custom fields NinjaOne has. */
  const ninja = async (req: { params: unknown }) => { const row = await getRow(db, (req.params as { id: string }).id); if (row.provider !== 'ninjaone') throw ApiError.badRequest('Only a NinjaOne connection has this'); return row; };
  app.get('/api/admin/integrations/:id/custom-fields', async (req) => ({
    items: customFieldList(await ninjaGet(contextFor(await ninja(req)), '/v2/device-custom-fields', { scopes: 'all' }).catch(asProblem)).filter((f) => f.readable).map(({ values: _, ...f }) => f).sort((a, b) => a.label.localeCompare(b.label)),
  }));

  app.get('/api/admin/integrations/:id/templates', async (req) => {
    const row = await ninja(req), ctx = contextFor(row), [items, writes] = await Promise.all([templateList(ctx, await wanted(db, row)), mayWrite(ctx)]).catch(asProblem);
    return { items, writes };
  });

  /* Where the documents of each template go: by their names, or as somebody decided. The next sync moves them. */
  const detailed = async (row: IntegrationRow) => templatesWithFields(contextFor(row), await wanted(db, row), wantsSecrets(row)).catch(asProblem);
  app.get('/api/admin/integrations/:id/mapping', async (req) => { const row = await ninja(req); return await mappingJson(db, row.id, await detailed(row)); });
  app.put('/api/admin/integrations/:id/mapping', async (req) => {
    const row = await ninja(req), body = parse(z.object({ manual: z.boolean(), templates: z.array(z.object({ id: z.string().max(40), to: z.string().min(1).max(100), device: z.boolean().default(false), fields: z.record(z.string().max(200), z.string().max(100)).default({}), secret: z.array(z.string().max(200)).max(500).default([]) })).max(500).default([]) }), req.body), templates = await detailed(row);
    await saveMapping(db, row.id, templates, body);
    await logActivity(db, { actorUserId: req.user!.id, action: 'changed where documents go for', title: row.name });
    return await mappingJson(db, row.id, templates);
  });

  /* Passwords are only shown to a person, so an administrator signs in to NinjaOne: off to them, and back here. */
  app.put('/api/admin/integrations/:id/signin', async (req) => {
    const body = parse(z.object({ address: z.string().trim().regex(/^https?:\/\/[^\s?#]+$/, 'The address of Atlas starts with https://'), clientId: z.string().trim().max(300).optional(), clientSecret: z.string().trim().max(500).optional() }), req.body);
    try { return { url: beginSignIn(await ninja(req), req.user!.id, body.address, body) }; } catch (e) { if (e instanceof ConnectError) throw ApiError.badRequest(e.message); throw e; }
  });
  app.delete('/api/admin/integrations/:id/signin', async (req) => tx(db, async () => { const row = await ninja(req); await signOut(db, row); await logActivity(db, { actorUserId: req.user!.id, action: 'ended the NinjaOne sign-in of', title: row.name }); return await listed(await getRow(db, row.id)); }));
  app.get('/api/admin/integrations/signin', async (req, reply) => {
    try {
      const row = await getRow(db, await finishSignIn(db, req.user!.id, req.query as Record<string, string>));
      await logActivity(db, { actorUserId: req.user!.id, action: 'signed in to NinjaOne for', title: row.name });
      return reply.redirect('/#/admin/integrations/signed-in');
    } catch (e) {
      if (!(e instanceof SignInError)) throw e;
      return reply.redirect(`/#/admin/integrations/signin-${e.reason}`);
    }
  });

  /* What the next sync of passwords or documentation would do, with these settings instead of the saved ones. */
  app.post('/api/admin/integrations/:id/preview', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    if (row.provider !== 'bitwarden' && row.provider !== 'ninjaone') throw ApiError.badRequest('This connection has no preview');
    const missing = missingCredentials(row.provider, contextFor(row).credentials);
    if (missing.length) throw ApiError.badRequest(`“${row.name}” has no credentials yet. Enter them under Admin, Integrations, Edit`);
    const body = parse(z.object({ push: z.boolean().optional(), sendNew: z.boolean().optional() }), req.body ?? {});
    if (row.provider === 'ninjaone') try { return await previewDocs(db, row, docsProvider(db, row)); } catch (e) {
      if (e instanceof ConnectError) throw new ApiError(502, 'provider', e.message);
      throw e;
    }
    try { return await previewPasswords(db, { ...row, status: 'active', config: JSON.stringify({ ...contextFor(row).config, ...body }) }); } catch (e) {
      if (e instanceof ConnectError) throw new ApiError(502, 'bitwarden', e.message);
      throw e;
    }
  });

  app.get('/api/admin/integrations/:id/objects', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    const q = req.query as { kind?: string; limit?: string };
    const limit = Math.min(500, Math.max(1, Number(q.limit ?? 200) || 200));
    const items = q.kind
      ? await all<RecordRow>(db, 'SELECT * FROM integration_objects WHERE integration_id = ? AND kind = ? ORDER BY name LIMIT ?', row.id, q.kind, limit)
      : await all<RecordRow>(db, 'SELECT * FROM integration_objects WHERE integration_id = ? ORDER BY kind, name LIMIT ?', row.id, limit);
    return {
      items: items.map((o) => ({ id: o.id, kind: o.kind, externalId: o.external_id, companyId: o.company_id, name: o.name, firstSeenAt: o.first_seen_at, lastSeenAt: o.last_seen_at, data: JSON.parse(String(o.data)) })),
    };
  });

  app.get('/api/admin/integrations/:id/runs', async (req) => {
    const row = await getRow(db, (req.params as { id: string }).id);
    return { items: (await all<RecordRow>(db, 'SELECT * FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT 50', row.id)).map(runJson) };
  });
};

export default integrations;
