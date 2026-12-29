/* My Vault (slice C): per-user secrets with no company. Only the owner sees an entry (403 for anyone else);
   the secret is encrypted at rest and returned only by /reveal. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
import { ApiError, parse } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { creatorName, log, meta, params, query } from '../slices/shared.js';

interface VaultRow {
  id: string;
  user_id: string;
  name: string;
  username: string;
  secret: string;
  url: string;
  notes: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

const optionalText = z.string().trim().max(2000, 'Keep it under 2000 characters').optional();
const optionalUrl = z.string().trim().url('Enter a full URL starting with http:// or https://').max(2000).optional();
const entrySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  username: optionalText,
  password: z.string().max(2000, 'Keep it under 2000 characters').optional(),
  url: z.union([z.literal(''), optionalUrl]).optional(),
  notes: optionalText,
});

function present(db: RequestContext['db'], r: VaultRow) {
  return {
    id: r.id,
    name: r.name,
    username: r.username,
    url: r.url,
    notes: r.notes,
    hasPassword: r.secret !== '',
    ...meta(r, creatorName(db, r.created_by)),
  };
}

function load(db: RequestContext['db'], id: string, userId: string): VaultRow {
  const row = db.prepare('SELECT * FROM vault WHERE id = ?').get(id) as VaultRow | undefined;
  if (!row) throw ApiError.notFound('Vault entry');
  if (row.user_id !== userId) throw ApiError.forbidden('This vault entry belongs to another user');
  return row;
}

const vault: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/vault', async (req) => {
    const rows = all<VaultRow>(db, 'SELECT * FROM vault WHERE user_id = ? ORDER BY name COLLATE NOCASE', req.user!.id);
    return { items: rows.map((r) => present(db, r)) };
  });

  app.get('/api/vault/:id', async (req) => present(db, load(db, params(req).id, req.user!.id)));

  app.post('/api/vault', async (req, reply) => {
    const body = parse(entrySchema, req.body);
    const id = newId('vt');
    const now = nowIso();
    const row: VaultRow = {
      id,
      user_id: req.user!.id,
      name: body.name,
      username: body.username ?? '',
      secret: encryptSecret(body.password ?? ''),
      url: body.url ?? '',
      notes: body.notes ?? '',
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    tx(db, () => {
      db.prepare('INSERT INTO vault (id, company_id, name, user_id, username, secret, url, notes, created_at, updated_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.name, row.user_id, row.username, row.secret, row.url, row.notes, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, record: { type: 'vault', id } });
    });
    return reply.code(201).send(present(db, row));
  });

  app.put('/api/vault/:id', async (req) => {
    const body = parse(entrySchema.partial(), req.body);
    const row = load(db, params(req).id, req.user!.id);
    const next: VaultRow = {
      ...row,
      name: body.name ?? row.name,
      username: body.username ?? row.username,
      secret: body.password !== undefined ? encryptSecret(body.password) : row.secret,
      url: body.url ?? row.url,
      notes: body.notes ?? row.notes,
      updated_at: nowIso(),
    };
    tx(db, () => {
      db.prepare('UPDATE vault SET name = ?, username = ?, secret = ?, url = ?, notes = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.username, next.secret, next.url, next.notes, next.updated_at, next.id);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'vault', id: next.id } });
    });
    return present(db, next);
  });

  app.delete('/api/vault/:id', async (req) => {
    const row = load(db, params(req).id, req.user!.id);
    tx(db, () => {
      db.prepare('DELETE FROM vault WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'vault', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'vault', id: row.id } });
    });
    return { ok: true };
  });

  app.get('/api/vault/:id/reveal', async (req) => {
    const row = load(db, params(req).id, req.user!.id);
    const password = decryptSecret(row.secret);
    tx(db, () => log(db, req, { action: 'revealed', title: row.name, record: { type: 'vault', id: row.id } }));
    return { password };
  });
};

export default vault;
