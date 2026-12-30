/* Companies (/api/companies). A company is a record table (RECORD_TABLES.company). */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse, refuseStale } from '../http.js';
import { requirePasswordAccess } from '../identity/access.js';
import { logActivity, RECORD_TABLES, RECORD_TYPES, removeRecordMeta } from '../records.js';
import type { SessionUser } from '../auth.js';
import { keepInlineImages } from '../lib/files.js';
import { tableExists } from '../lib/record-lookup.js';

export interface CompanyRow {
  id: string;
  company_id: string | null;
  name: string;
  type: string;
  id_number: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  fax: string;
  website: string;
  notes: string;
  archived: number;
  nickname: string;
  parent_id: string | null;
  address2: string;
  country: string;
  portal_notes: string;
  logo: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

const text = z.string().trim().default('');
export const companyInput = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  type: text.default('Client'),
  idNumber: text,
  address: text,
  city: text,
  state: text,
  zip: text,
  phone: text,
  fax: text,
  website: text,
  notes: text,
  nickname: text,
  parentId: z.string().nullable().default(null),
  address2: text,
  country: text,
  portalNotes: text,
  archived: z.boolean().optional(),
});
export type CompanyInput = z.infer<typeof companyInput>;
/** PUT bodies may omit fields; the existing values are kept. */
export const companyPatch = z.object({
  name: z.string().trim().min(1, 'Name is required').optional(),
  type: text.optional(),
  idNumber: text.optional(),
  address: text.optional(),
  city: text.optional(),
  state: text.optional(),
  zip: text.optional(),
  phone: text.optional(),
  fax: text.optional(),
  website: text.optional(),
  notes: text.optional(),
  nickname: text.optional(),
  parentId: z.string().nullable().optional(),
  address2: text.optional(),
  country: text.optional(),
  portalNotes: text.optional(),
  archived: z.boolean().optional(),
});

export const COMPANY_COLS = 'id, company_id, name, type, id_number, address, city, state, zip, phone, fax, website, notes, archived, created_at, updated_at, created_by, nickname, parent_id, address2, country, portal_notes, logo';

export function companyJson(db: DB, row: CompanyRow) {
  const flags = db.prepare('SELECT id, flag_type_id AS flagTypeId, description FROM flags WHERE record_type = ? AND record_id = ? ORDER BY created_at DESC')
    .all('company', row.id);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    idNumber: row.id_number,
    address: row.address,
    city: row.city,
    state: row.state,
    zip: row.zip,
    phone: row.phone,
    fax: row.fax,
    website: row.website,
    notes: row.notes,
    archived: !!row.archived,
    nickname: row.nickname,
    parent: row.parent_id,
    address2: row.address2,
    country: row.country,
    portalNotes: row.portal_notes,
    logo: row.logo ? `/api/files/${row.logo}` : null,
    created: row.created_at,
    updated: row.updated_at,
    createdBy: row.created_by,
    flags,
  };
}

export function getCompany(db: DB, id: string): CompanyRow {
  const row = one<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies WHERE id = ?`, id);
  if (!row) throw ApiError.notFound('Company');
  return row;
}

/** Deletes a company and everything scoped to it: record meta for each record, then rows in every table with a company_id. */
export function deleteCompanyCascade(db: DB, id: string): void {
  for (const type of RECORD_TYPES) {
    if (type === 'company') continue;
    const table = RECORD_TABLES[type];
    if (!tableExists(db, table)) continue;
    for (const r of all<{ id: string }>(db, `SELECT id FROM ${JSON.stringify(table)} WHERE company_id = ?`, id)) removeRecordMeta(db, type, r.id);
  }
  removeRecordMeta(db, 'company', id);

  const tables = all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map((t) => t.name)
    .filter((t) => !t.startsWith('_') && t !== 'activity_log' && (db.prepare(`PRAGMA table_info(${JSON.stringify(t)})`).all() as { name: string }[]).some((c) => c.name === 'company_id'));
  const pending = new Set(tables);
  // Child rows may reference parents in other tables; repeat until every table is cleared.
  for (let pass = 0; pass < 6 && pending.size; pass++) {
    for (const t of [...pending]) {
      try {
        run(db, `DELETE FROM ${JSON.stringify(t)} WHERE company_id = ?`, id);
        pending.delete(t);
      } catch {
        /* retried on the next pass, once its parents are gone */
      }
    }
  }
  if (pending.size) throw new ApiError(409, 'conflict', 'Could not delete every record that belongs to this company');
}

const archiveBody = z.object({ archived: z.boolean() });
const bulkBody = z.object({ ids: z.array(z.string().min(1)).min(1, 'Choose at least one company'), archived: z.boolean() });

function setArchived(db: DB, user: SessionUser, row: CompanyRow, archived: boolean) {
  tx(db, () => {
    run(db, 'UPDATE companies SET archived = ?, updated_at = ? WHERE id = ?', archived ? 1 : 0, nowIso(), row.id);
    logActivity(db, {
      actorUserId: user.id, actorName: user.name, action: archived ? 'archived' : 'restored', title: row.name,
      record: { type: 'company', id: row.id }, companyId: row.id,
    });
  });
}

/** Both texts at once, so that the clean-up of pictures sees what each of them still shows. */
function saveTexts(db: DB, id: string, notes: string, portal: string, by: string): void {
  run(db, 'UPDATE companies SET notes = ?, portal_notes = ? WHERE id = ?', notes, portal, id);
  const n = keepInlineImages(db, notes, 'company', id, by);
  run(db, 'UPDATE companies SET notes = ? WHERE id = ?', n, id);
  run(db, 'UPDATE companies SET portal_notes = ? WHERE id = ?', keepInlineImages(db, portal, 'company', id, by), id);
}

/** Adds a client. Runs inside a transaction of the caller. */
export function insertCompany(db: DB, user: SessionUser, id: string, body: CompanyInput): void {
  const now = nowIso();
  db.prepare(
    `INSERT INTO companies (${COMPANY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(id, id, body.name, body.type || 'Client', body.idNumber, body.address, body.city, body.state, body.zip, body.phone, body.fax, body.website, '', body.archived ? 1 : 0, now, now, user.name, body.nickname, body.parentId, body.address2, body.country, '');
  saveTexts(db, id, body.notes, body.portalNotes, user.name);
  logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'created', title: body.name, record: { type: 'company', id }, companyId: id });
}

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const LARGE = { bodyLimit: 40 * 1024 * 1024 };
  const checkParent = (id: string, parentId: string | null) => {
    for (let at = parentId, i = 0; at; i++) {
      if (at === id || i > 50) throw ApiError.badRequest('Validation failed', { parentId: 'A client cannot be its own parent' });
      const p = one<{ parent_id: string | null }>(db, 'SELECT parent_id FROM companies WHERE id = ?', at);
      if (!p) throw ApiError.badRequest('Validation failed', { parentId: 'Unknown parent client' });
      at = p.parent_id;
    }
  };
  app.get('/api/companies', async (req) => {
    const q = parse(z.object({ archived: z.enum(['true', 'false', 'all']).default('false') }), req.query);
    const where = q.archived === 'all' ? '' : q.archived === 'true' ? 'WHERE archived = 1' : 'WHERE archived = 0';
    const rows = all<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies ${where} ORDER BY name COLLATE NOCASE`);
    return { items: rows.filter((r) => !req.user!.scope || r.id === req.user!.scope).map((r) => companyJson(db, r)) };
  });

  app.post('/api/companies', LARGE, async (req, rep: FastifyReply) => {
    const body = parse(companyInput, req.body);
    const id = newId('cmp');
    checkParent(id, body.parentId);
    tx(db, () => insertCompany(db, req.user!, id, body));
    return rep.code(201).send(companyJson(db, getCompany(db, id)));
  });

  app.get('/api/companies/:id', async (req) => companyJson(db, getCompany(db, (req.params as { id: string }).id)));

  app.put('/api/companies/:id', LARGE, async (req) => {
    const { id } = req.params as { id: string };
    const { seen, ...body } = parse(companyPatch.extend({ seen: z.string().optional() }), req.body);
    if (Object.keys(body).length === 0) throw ApiError.badRequest('Nothing to update');
    const user = req.user!;
    const row = getCompany(db, id);
    const next = { ...row, name: body.name ?? row.name, type: body.type ?? row.type, id_number: body.idNumber ?? row.id_number, address: body.address ?? row.address, city: body.city ?? row.city,
      state: body.state ?? row.state, zip: body.zip ?? row.zip, phone: body.phone ?? row.phone, fax: body.fax ?? row.fax, website: body.website ?? row.website, nickname: body.nickname ?? row.nickname, parent_id: body.parentId === undefined ? row.parent_id : body.parentId, address2: body.address2 ?? row.address2, country: body.country ?? row.country,
      archived: body.archived === undefined ? row.archived : body.archived ? 1 : 0 };
    checkParent(id, next.parent_id);
    if (body.notes !== undefined) refuseStale('notes', seen, row.notes, body.notes);
    if (body.portalNotes !== undefined) refuseStale('portalNotes', seen, row.portal_notes, body.portalNotes);
    tx(db, () => {
      db.prepare(
        'UPDATE companies SET name = ?, type = ?, id_number = ?, address = ?, city = ?, state = ?, zip = ?, phone = ?, fax = ?, website = ?, nickname = ?, parent_id = ?, address2 = ?, country = ?, archived = ?, updated_at = ? WHERE id = ?',
      ).run(next.name, next.type, next.id_number, next.address, next.city, next.state, next.zip, next.phone, next.fax, next.website, next.nickname, next.parent_id, next.address2, next.country, next.archived, nowIso(), id);
      if (body.notes !== undefined || body.portalNotes !== undefined) saveTexts(db, id, body.notes ?? row.notes, body.portalNotes ?? row.portal_notes, user.name);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'updated', title: next.name, record: { type: 'company', id }, companyId: id });
    });
    return companyJson(db, getCompany(db, id));
  });

  app.post('/api/companies/:id/archive', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(archiveBody, req.body);
    const row = getCompany(db, id);
    setArchived(db, req.user!, row, body.archived);
    return companyJson(db, getCompany(db, id));
  });

  app.post('/api/companies/bulk', async (req) => {
    const body = parse(bulkBody, req.body);
    const user = req.user!;
    let updated = 0;
    for (const id of body.ids) {
      const row = one<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies WHERE id = ?`, id);
      if (!row) continue;
      setArchived(db, user, row, body.archived);
      updated++;
    }
    return { updated };
  });

  app.delete('/api/companies/:id', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const user = req.user!;
    const row = getCompany(db, id);
    if (user.role !== 'admin') throw ApiError.forbidden('Only an administrator can delete a client for good, because its assets go with it. Archive it instead');
    if (one(db, 'SELECT id FROM passwords WHERE company_id = ? LIMIT 1', id)) requirePasswordAccess(db, user, id); // they go with the client
    tx(db, () => {
      deleteCompanyCascade(db, id);
      run(db, 'DELETE FROM companies WHERE id = ?', id);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'deleted', title: row.name, companyId: id });
    });
    return rep.code(204).send();
  });
};

export default routes;
