/* Companies (/api/companies). A company is a record table (RECORD_TABLES.company). */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse, refuseStale } from '../http.js';
import { requirePasswordAccess } from '../identity/access.js';
import { filterSeq, mapSeq } from '../lib/seq.js';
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

export async function companyJson(db: DB, row: CompanyRow) {
  const flags = await db.prepare('SELECT id, flag_type_id AS flagTypeId, description FROM flags WHERE record_type = ? AND record_id = ? ORDER BY created_at DESC')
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

export async function getCompany(db: DB, id: string): Promise<CompanyRow> {
  const row = await one<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies WHERE id = ?`, id);
  if (!row) throw ApiError.notFound('Company');
  return row;
}

/** Deletes a company and everything scoped to it: record meta for each record, then rows in every table with a company_id. */
export async function deleteCompanyCascade(db: DB, id: string): Promise<void> {
  for (const type of RECORD_TYPES) {
    if (type === 'company') continue;
    const table = RECORD_TABLES[type];
    if (!await tableExists(db, table)) continue;
    for (const r of await all<{ id: string }>(db, `SELECT id FROM ${JSON.stringify(table)} WHERE company_id = ?`, id)) await removeRecordMeta(db, type, r.id);
  }
  await removeRecordMeta(db, 'company', id);

  const tables = await filterSeq((await all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"))
    .map((t) => t.name), async (t) => !t.startsWith('_') && t !== 'activity_log' && (await db.prepare(`PRAGMA table_info(${JSON.stringify(t)})`).all() as { name: string }[]).some((c) => c.name === 'company_id'));
  const pending = new Set(tables);
  // Child rows may reference parents in other tables; repeat until every table is cleared.
  for (let pass = 0; pass < 6 && pending.size; pass++) {
    for (const t of [...pending]) {
      try {
        await run(db, `DELETE FROM ${JSON.stringify(t)} WHERE company_id = ?`, id);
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

async function setArchived(db: DB, user: SessionUser, row: CompanyRow, archived: boolean) {
  await tx(db, async () => {
    await run(db, 'UPDATE companies SET archived = ?, updated_at = ? WHERE id = ?', archived ? 1 : 0, nowIso(), row.id);
    await logActivity(db, {
      actorUserId: user.id, actorName: user.name, action: archived ? 'archived' : 'restored', title: row.name,
      record: { type: 'company', id: row.id }, companyId: row.id,
    });
  });
}

/** Both texts at once, so that the clean-up of pictures sees what each of them still shows. */
async function saveTexts(db: DB, id: string, notes: string, portal: string, by: string): Promise<void> {
  await run(db, 'UPDATE companies SET notes = ?, portal_notes = ? WHERE id = ?', notes, portal, id);
  const n = await keepInlineImages(db, notes, 'company', id, by);
  await run(db, 'UPDATE companies SET notes = ? WHERE id = ?', n, id);
  await run(db, 'UPDATE companies SET portal_notes = ? WHERE id = ?', await keepInlineImages(db, portal, 'company', id, by), id);
}

/** Adds a client. Runs inside a transaction of the caller. */
export async function insertCompany(db: DB, user: SessionUser, id: string, body: CompanyInput): Promise<void> {
  const now = nowIso();
  await db.prepare(
    `INSERT INTO companies (${COMPANY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(id, id, body.name, body.type || 'Client', body.idNumber, body.address, body.city, body.state, body.zip, body.phone, body.fax, body.website, '', body.archived ? 1 : 0, now, now, user.name, body.nickname, body.parentId, body.address2, body.country, '');
  await saveTexts(db, id, body.notes, body.portalNotes, user.name);
  await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'created', title: body.name, record: { type: 'company', id }, companyId: id });
}

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const LARGE = { bodyLimit: 40 * 1024 * 1024 };
  const checkParent = async (id: string, parentId: string | null) => {
    for (let at = parentId, i = 0; at; i++) {
      if (at === id || i > 50) throw ApiError.badRequest('Validation failed', { parentId: 'A client cannot be its own parent' });
      const p = await one<{ parent_id: string | null }>(db, 'SELECT parent_id FROM companies WHERE id = ?', at);
      if (!p) throw ApiError.badRequest('Validation failed', { parentId: 'Unknown parent client' });
      at = p.parent_id;
    }
  };
  app.get('/api/companies', async (req) => {
    const q = parse(z.object({ archived: z.enum(['true', 'false', 'all']).default('false') }), req.query);
    const where = q.archived === 'all' ? '' : q.archived === 'true' ? 'WHERE archived = 1' : 'WHERE archived = 0';
    const rows = await all<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies ${where} ORDER BY name COLLATE NOCASE`);
    return { items: await mapSeq(rows.filter((r) => !req.user!.scope || r.id === req.user!.scope), (r) => companyJson(db, r)) };
  });

  app.post('/api/companies', LARGE, async (req, rep: FastifyReply) => {
    const body = parse(companyInput, req.body);
    const id = newId('cmp');
    await checkParent(id, body.parentId);
    await tx(db, () => insertCompany(db, req.user!, id, body));
    return rep.code(201).send(await companyJson(db, await getCompany(db, id)));
  });

  app.get('/api/companies/:id', async (req) => companyJson(db, await getCompany(db, (req.params as { id: string }).id)));

  app.put('/api/companies/:id', LARGE, async (req) => tx(db, async () => {
    const { id } = req.params as { id: string };
    const { seen, ...body } = parse(companyPatch.extend({ seen: z.string().optional() }), req.body);
    if (Object.keys(body).length === 0) throw ApiError.badRequest('Nothing to update');
    const user = req.user!;
    const row = await getCompany(db, id);
    const next = { ...row, name: body.name ?? row.name, type: body.type ?? row.type, id_number: body.idNumber ?? row.id_number, address: body.address ?? row.address, city: body.city ?? row.city,
      state: body.state ?? row.state, zip: body.zip ?? row.zip, phone: body.phone ?? row.phone, fax: body.fax ?? row.fax, website: body.website ?? row.website, nickname: body.nickname ?? row.nickname, parent_id: body.parentId === undefined ? row.parent_id : body.parentId, address2: body.address2 ?? row.address2, country: body.country ?? row.country,
      archived: body.archived === undefined ? row.archived : body.archived ? 1 : 0 };
    await checkParent(id, next.parent_id);
    if (body.notes !== undefined) refuseStale('notes', seen, row.notes, body.notes);
    if (body.portalNotes !== undefined) refuseStale('portalNotes', seen, row.portal_notes, body.portalNotes);
    await db.prepare(
      'UPDATE companies SET name = ?, type = ?, id_number = ?, address = ?, city = ?, state = ?, zip = ?, phone = ?, fax = ?, website = ?, nickname = ?, parent_id = ?, address2 = ?, country = ?, archived = ?, updated_at = ? WHERE id = ?',
    ).run(next.name, next.type, next.id_number, next.address, next.city, next.state, next.zip, next.phone, next.fax, next.website, next.nickname, next.parent_id, next.address2, next.country, next.archived, nowIso(), id);
    if (body.notes !== undefined || body.portalNotes !== undefined) await saveTexts(db, id, body.notes ?? row.notes, body.portalNotes ?? row.portal_notes, user.name);
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'updated', title: next.name, record: { type: 'company', id }, companyId: id });
    return await companyJson(db, await getCompany(db, id));
  }));

  app.post('/api/companies/:id/archive', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(archiveBody, req.body);
    const row = await getCompany(db, id);
    await setArchived(db, req.user!, row, body.archived);
    return await companyJson(db, await getCompany(db, id));
  });

  app.post('/api/companies/bulk', async (req) => {
    const body = parse(bulkBody, req.body);
    const user = req.user!;
    let updated = 0;
    for (const id of body.ids) {
      const row = await one<CompanyRow>(db, `SELECT ${COMPANY_COLS} FROM companies WHERE id = ?`, id);
      if (!row) continue;
      await setArchived(db, user, row, body.archived);
      updated++;
    }
    return { updated };
  });

  app.delete('/api/companies/:id', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const user = req.user!;
    const row = await getCompany(db, id);
    if (user.role !== 'admin') throw ApiError.forbidden('Only an administrator can delete a client for good, because its assets go with it. Archive it instead');
    if (await one(db, 'SELECT id FROM passwords WHERE company_id = ? LIMIT 1', id)) await requirePasswordAccess(db, user, id); // they go with the client
    await tx(db, async () => {
      await deleteCompanyCascade(db, id);
      await run(db, 'DELETE FROM companies WHERE id = ?', id);
      await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'deleted', title: row.name, companyId: id });
    });
    return rep.code(204).send();
  });
};

export default routes;
