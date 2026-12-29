/* Websites (slice C): monitored site records per company. No live checks in phase 1; monitoring
   results arrive through PUT (status / checked / expiry dates) and are stored as given. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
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
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

const url = z.string().trim().min(1, 'URL is required').regex(/^https?:\/\/\S+$/i, 'Enter a full address starting with http:// or https://').max(2000, 'Keep it under 2000 characters');
const notes = z.string().trim().max(5000, 'Keep it under 5000 characters').default('');
const timestamp = z.string().datetime({ offset: true, message: 'Use an ISO 8601 timestamp' }).nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-08-12').nullable();

const createSchema = z.object({ name: url, notes });
const updateSchema = z.object({
  name: url.optional(),
  notes: notes.optional(),
  status: z.string().trim().max(200, 'Keep it under 200 characters').optional(),
  monitored: timestamp.optional(),
  checked: timestamp.optional(),
  domainExpires: date.optional(),
  sslExpires: date.optional(),
});

function present(db: RequestContext['db'], r: WebsiteRow, withCompany: boolean) {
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
    ...(withCompany ? { companyName: companyName(db, r.company_id) } : {}),
    ...meta(r, creatorName(db, r.created_by)),
  };
}

function load(db: RequestContext['db'], id: string): WebsiteRow {
  const row = db.prepare('SELECT * FROM websites WHERE id = ?').get(id) as WebsiteRow | undefined;
  if (!row) throw ApiError.notFound('Website');
  return row;
}

const websites: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/companies/:cid/websites', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const rows = all<WebsiteRow>(db, 'SELECT * FROM websites WHERE company_id = ? ORDER BY name COLLATE NOCASE', company.id);
    return { items: rows.map((r) => present(db, r, false)) };
  });

  app.get('/api/global/websites', async () => {
    const rows = all<WebsiteRow>(db, 'SELECT * FROM websites ORDER BY name COLLATE NOCASE');
    return { items: rows.map((r) => present(db, r, true)) };
  });

  app.post('/api/companies/:cid/websites', async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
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
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    tx(db, () => {
      db.prepare('INSERT INTO websites (id, company_id, name, notes, status, monitored_at, checked_at, domain_expires, ssl_expires, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.notes, row.status, row.monitored_at, row.checked_at, row.domain_expires, row.ssl_expires, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, record: { type: 'website', id }, companyId: company.id });
    });
    return reply.code(201).send(present(db, row, false));
  });

  app.get('/api/websites/:id', async (req) => present(db, load(db, params(req).id), true));

  app.put('/api/websites/:id', async (req) => {
    const body = parse(updateSchema, req.body);
    const row = load(db, params(req).id);
    const next: WebsiteRow = {
      ...row,
      name: body.name ?? row.name,
      notes: body.notes ?? row.notes,
      status: body.status ?? row.status,
      monitored_at: body.monitored !== undefined ? body.monitored : row.monitored_at,
      checked_at: body.checked !== undefined ? body.checked : row.checked_at,
      domain_expires: body.domainExpires !== undefined ? body.domainExpires : row.domain_expires,
      ssl_expires: body.sslExpires !== undefined ? body.sslExpires : row.ssl_expires,
      updated_at: nowIso(),
    };
    tx(db, () => {
      db.prepare('UPDATE websites SET name = ?, notes = ?, status = ?, monitored_at = ?, checked_at = ?, domain_expires = ?, ssl_expires = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.notes, next.status, next.monitored_at, next.checked_at, next.domain_expires, next.ssl_expires, next.updated_at, next.id);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'website', id: next.id }, companyId: next.company_id });
    });
    return present(db, next, true);
  });

  app.delete('/api/websites/:id', async (req) => {
    const row = load(db, params(req).id);
    tx(db, () => {
      db.prepare('DELETE FROM websites WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'website', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'website', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });
};

export default websites;
