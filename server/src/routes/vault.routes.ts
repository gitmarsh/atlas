/* My Vault (slice C): per-user secrets with no company. Only the owner sees an entry (403 for anyone else);
   the secret is encrypted at rest and returned only by /reveal. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
import { ApiError, parse } from '../http.js';
import { mapSeq } from '../lib/seq.js';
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
  folder: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

const optionalText = z.string().trim().max(2000, 'Keep it under 2000 characters').optional();
/** Notes of other password managers can be long: recovery codes, keys, instructions. */
const longText = z.string().trim().max(20_000, 'Keep it under 20,000 characters').optional();
const optionalUrl = z.string().trim().url('Enter a full URL starting with http:// or https://').max(2000).optional();
const entrySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  username: optionalText,
  password: z.string().max(2000, 'Keep it under 2000 characters').optional(),
  url: z.union([z.literal(''), optionalUrl]).optional(),
  notes: longText,
  folder: z.string().trim().max(120, 'Keep it under 120 characters').optional(),
});
const importSchema = z.object({ items: z.array(z.object({ name: z.string().trim().max(200), username: z.string().trim().max(2000).default(''), password: z.string().max(2000).default(''), url: z.string().trim().max(2000).default(''), notes: z.string().trim().max(20_000).default(''), folder: z.string().trim().max(120).default('') })).min(1, 'No entries were found').max(5000, 'At most 5000 entries at once') });
/** Other password managers also export "example.com" and "androidapp://…"; what is no web address is kept in the notes. */
function webAddress(raw: string): { url: string; rest: string } {
  const url = /^https?:\/\//i.test(raw) ? raw : /^[\w-]+(\.[\w-]+)+([:/]\S*)?$/.test(raw) ? `https://${raw}` : '';
  return url && URL.canParse(url) ? { url, rest: '' } : { url: '', rest: raw };
}

async function present(db: RequestContext['db'], r: VaultRow) {
  return {
    id: r.id,
    name: r.name,
    username: r.username,
    url: r.url,
    notes: r.notes,
    folder: r.folder,
    hasPassword: r.secret !== '',
    ...meta(r, await creatorName(db, r.created_by)),
  };
}

async function load(db: RequestContext['db'], id: string, userId: string): Promise<VaultRow> {
  const row = await db.prepare('SELECT * FROM vault WHERE id = ?').get(id) as VaultRow | undefined;
  if (!row) throw ApiError.notFound('Vault entry');
  if (row.user_id !== userId) throw ApiError.forbidden('This vault entry belongs to another user');
  return row;
}

const vault: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/vault', async (req) => {
    const rows = await all<VaultRow>(db, 'SELECT * FROM vault WHERE user_id = ? ORDER BY name COLLATE NOCASE', req.user!.id);
    return { items: await mapSeq(rows, (r) => present(db, r)) };
  });

  app.get('/api/vault/:id', async (req) => present(db, await load(db, params(req).id, req.user!.id)));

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
      folder: body.folder ?? '',
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    await tx(db, async () => {
      await db.prepare('INSERT INTO vault (id, company_id, name, user_id, username, secret, url, notes, folder, created_at, updated_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.name, row.user_id, row.username, row.secret, row.url, row.notes, row.folder, row.created_at, row.updated_at, row.created_by);
      await log(db, req, { action: 'created', title: row.name, record: { type: 'vault', id } });
    });
    return reply.code(201).send(await present(db, row));
  });

  /* Everything with its passwords, for a file. Posted, so that no cache or history keeps it. */
  app.post('/api/vault/export', async (req, reply) => {
    const rows = await all<VaultRow>(db, 'SELECT * FROM vault WHERE user_id = ? ORDER BY name COLLATE NOCASE', req.user!.id);
    await log(db, req, { action: 'exported', title: 'My Vault' });
    return reply.header('Cache-Control', 'no-store').send({ items: rows.map((r) => ({ folder: r.folder, name: r.name, username: r.username, password: decryptSecret(r.secret), url: r.url, notes: r.notes })) });
  });

  /* An entry that is there already, alike in everything, is left out, so a file can be read twice. */
  app.post('/api/vault/import', { bodyLimit: 8 * 1024 * 1024 }, async (req) => tx(db, async () => {
    const { items } = parse(importSchema, req.body), me = req.user!.id, now = nowIso(), key = (x: { name: string; username: string; url: string; notes: string; folder: string }, password: string) => JSON.stringify([x.name, x.username, x.url, x.notes, x.folder, password]);
    const have = new Set((await all<VaultRow>(db, 'SELECT * FROM vault WHERE user_id = ?', me)).map((r) => key(r, decryptSecret(r.secret))));
    let added = 0, same = 0;
    for (const i of items) {
      const { url, rest } = webAddress(i.url), row = { name: i.name || (url ? new URL(url).hostname : i.username) || 'Entry', username: i.username, url, notes: [i.notes, rest].filter(Boolean).join('\n'), folder: i.folder }, k = key(row, i.password);
      if (have.has(k)) { same++; continue; }
      have.add(k); added++;
      await db.prepare('INSERT INTO vault (id, company_id, name, user_id, username, secret, url, notes, folder, created_at, updated_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId('vt'), row.name, me, row.username, encryptSecret(i.password), url, row.notes, row.folder, now, now, me);
    }
    if (added) await log(db, req, { action: `imported ${added} entries into`, title: 'My Vault' });
    return { added, same };
  }));

  app.put('/api/vault/:id', async (req) => tx(db, async () => {
    const body = parse(entrySchema.partial(), req.body);
    const row = await load(db, params(req).id, req.user!.id);
    const next: VaultRow = {
      ...row,
      name: body.name ?? row.name,
      username: body.username ?? row.username,
      secret: body.password !== undefined ? encryptSecret(body.password) : row.secret,
      url: body.url ?? row.url,
      notes: body.notes ?? row.notes,
      folder: body.folder ?? row.folder,
      updated_at: nowIso(),
    };
    await db.prepare('UPDATE vault SET name = ?, username = ?, secret = ?, url = ?, notes = ?, folder = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.username, next.secret, next.url, next.notes, next.folder, next.updated_at, next.id);
    await log(db, req, { action: 'updated', title: next.name, record: { type: 'vault', id: next.id } });
    return await present(db, next);
  }));

  app.delete('/api/vault/:id', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id, req.user!.id);
    await db.prepare('DELETE FROM vault WHERE id = ?').run(row.id);
    await removeRecordMeta(db, 'vault', row.id);
    await log(db, req, { action: 'deleted', title: row.name, record: { type: 'vault', id: row.id } });
    return { ok: true };
  }));

  app.get('/api/vault/:id/reveal', async (req) => {
    const row = await load(db, params(req).id, req.user!.id);
    const password = decryptSecret(row.secret);
    await tx(db, () => log(db, req, { action: 'revealed', title: row.name, record: { type: 'vault', id: row.id } }));
    return { password };
  });
};

export default vault;
