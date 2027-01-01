/* Websites (slice C). Atlas checks the ones with `monitor` itself (automation/monitor.ts); results of another monitor can
   come in through PUT (status, checked, expiry dates). */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { findWebsites } from '../automation/find-websites.js';
import { checkSite, uptime, type Details } from '../automation/monitor.js';
import { mapSeq } from '../lib/seq.js';
import { foundOf, infoSchema, mergeInfo, type SiteInfo } from '../lib/site-facts.js';
import { newId, nowIso, tx, all, one, run } from '../db.js';
import { ApiError, parse } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { companyName, creatorName, log, meta, requireCompany, params, query } from '../slices/shared.js';

interface WebsiteRow {
  id: string;
  company_id: string;
  name: string;
  notes: string;
  status: string;
  monitored_at: string | null;
  checked_at: string | null;
  domain_expires: string | null;
  ssl_expires: string | null;
  monitor: number;
  state: string;
  details: string;
  info: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

const url = z.string().trim().min(1, 'URL is required').regex(/^https?:\/\/\S+$/i, 'Enter a full address starting with http:// or https://').max(2000, 'Keep it under 2000 characters');
const notes = z.string().trim().max(5000, 'Keep it under 5000 characters').default('');
const timestamp = z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }).nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-08-12').nullable();

const createSchema = z.object({ name: url, notes, monitor: z.boolean().default(false), info: infoSchema.optional() });
const updateSchema = z.object({
  name: url.optional(),
  notes: notes.optional(),
  monitor: z.boolean().optional(),
  status: z.string().trim().max(200, 'Keep it under 200 characters').optional(),
  monitored: timestamp.optional(),
  checked: timestamp.optional(),
  domainExpires: date.optional(),
  sslExpires: date.optional(),
  info: infoSchema.optional(),
});

async function present(db: RequestContext['db'], r: WebsiteRow, withCompany: boolean) {
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    notes: r.notes,
    status: r.status,
    monitored: r.monitored_at,
    checked: r.checked_at,
    domainExpires: r.domain_expires,
    sslExpires: r.ssl_expires,
    monitor: r.monitor === 1,
    state: r.state,
    info: JSON.parse(r.info) as SiteInfo,
    found: foundOf(r.name, JSON.parse(r.details) as Details),
    ...(withCompany ? { companyName: await companyName(db, r.company_id) } : {}),
    ...meta(r, await creatorName(db, r.created_by)),
  };
}

async function load(db: RequestContext['db'], id: string): Promise<WebsiteRow> {
  const row = await db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as WebsiteRow | undefined;
  if (!row) throw ApiError.notFound('Website');
  return row;
}

const websites: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/companies/:cid/websites', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const rows = await all<WebsiteRow>(db, 'SELECT * FROM websites WHERE archived_at IS NULL AND company_id = ? ORDER BY name COLLATE NOCASE', company.id);
    return { items: await mapSeq(rows, (r) => present(db, r, false)) };
  });

  app.get('/api/global/websites', async () => {
    const rows = await all<WebsiteRow>(db, 'SELECT * FROM websites WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE');
    return { items: await mapSeq(rows, (r) => present(db, r, true)) };
  });

  app.post('/api/companies/:cid/websites', async (req, reply) => {
    const company = await requireCompany(db, params(req).cid);
    const body = parse(createSchema, req.body);
    const id = newId('web');
    const now = nowIso();
    const row: WebsiteRow = {
      id,
      company_id: company.id,
      name: body.name,
      notes: body.notes,
      status: '',
      monitored_at: null,
      checked_at: null,
      domain_expires: null,
      ssl_expires: null,
      monitor: body.monitor ? 1 : 0,
      state: '',
      details: '{}',
      info: JSON.stringify(mergeInfo({}, body.info)),
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    await tx(db, async () => {
      await db.prepare('INSERT INTO websites (id, company_id, name, notes, status, monitored_at, checked_at, domain_expires, ssl_expires, monitor, info, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.notes, row.status, row.monitored_at, row.checked_at, row.domain_expires, row.ssl_expires, row.monitor, row.info, row.created_at, row.updated_at, row.created_by);
      await log(db, req, { action: 'created', title: row.name, record: { type: 'website', id }, companyId: company.id });
    });
    return reply.code(201).send(await present(db, row, false));
  });

  app.get('/api/websites/:id', async (req) => present(db, await load(db, params(req).id), true));

  app.put('/api/websites/:id', async (req) => tx(db, async () => {
    const body = parse(updateSchema, req.body);
    const row = await load(db, params(req).id);
    const next: WebsiteRow = {
      ...row,
      name: body.name ?? row.name,
      notes: body.notes ?? row.notes,
      status: body.status ?? row.status,
      monitored_at: body.monitored !== undefined ? body.monitored : row.monitored_at,
      checked_at: body.checked !== undefined ? body.checked : row.checked_at,
      domain_expires: body.domainExpires !== undefined ? body.domainExpires : row.domain_expires,
      ssl_expires: body.sslExpires !== undefined ? body.sslExpires : row.ssl_expires,
      monitor: body.monitor === undefined ? row.monitor : body.monitor ? 1 : 0,
      info: JSON.stringify(mergeInfo(JSON.parse(row.info) as SiteInfo, body.info)),
      details: body.name && body.name !== row.name ? '{}' : row.details,
      updated_at: nowIso(),
    };
    // What was measured belongs to the old address.
    if (next.name !== row.name) { await run(db, "UPDATE websites SET state = '', fails = 0, details = '{}', details_at = NULL, domain_at = NULL WHERE id = ?", row.id); await run(db, 'DELETE FROM website_checks WHERE website_id = ?', row.id); }
    await db.prepare('UPDATE websites SET info = ?, monitor = ?, name = ?, notes = ?, status = ?, monitored_at = ?, checked_at = ?, domain_expires = ?, ssl_expires = ?, updated_at = ? WHERE id = ?')
      .run(next.info, next.monitor, next.name, next.notes, next.status, next.monitored_at, next.checked_at, next.domain_expires, next.ssl_expires, next.updated_at, next.id);
    await log(db, req, { action: 'updated', title: next.name, record: { type: 'website', id: next.id }, companyId: next.company_id });
    return await present(db, next, true);
  }));

  app.get('/api/websites/:id/uptime', async (req) => uptime(db, (await load(db, params(req).id)).id));

  /** Looks for websites at the domains of the clients now, also at those that did not answer lately. */
  app.post('/api/websites/find', async (req) => {
    const body = parse(z.object({ companyId: z.string().min(1).optional() }), req.body ?? {});
    return await findWebsites(db, undefined, { company: body.companyId && (await requireCompany(db, body.companyId)).id, again: true });
  });

  /** A check by hand, with everything there is to know. */
  app.post('/api/websites/:id/check', async (req) => {
    const row = await load(db, params(req).id);
    await checkSite(db, row.id, undefined, true);
    return { ...await present(db, await load(db, row.id), true), details: JSON.parse((await load(db, row.id)).details) };
  });

  app.delete('/api/websites/:id', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    await db.prepare('DELETE FROM websites WHERE id = ?').run(row.id);
    await removeRecordMeta(db, 'website', row.id);
    await log(db, req, { action: 'deleted', title: row.name, record: { type: 'website', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));
};

export default websites;
