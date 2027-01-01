/* Asset layouts: read at /api/asset-layouts, managed by admins at /api/admin/asset-layouts. */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../lib/record-lookup.js';
import { layoutSchema, parseDateValue, type Layout, type LayoutField } from '../lib/asset-fields.js';
import { encryptSecret } from '../slices/crypto.js';

export interface LayoutRow {
  id: string;
  name: string;
  icon: string;
  desc: string;
  position: number;
  list_columns: string;
  fields: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  category: string;
  singular: string;
}

export const COLS = 'id, name, icon, "desc", position, list_columns, fields, created_at, updated_at, created_by, category, singular';

export function layoutJson(row: LayoutRow, assetCount?: number) {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    desc: row.desc,
    category: row.category,
    singular: row.singular,
    listColumns: JSON.parse(row.list_columns) as string[],
    fields: JSON.parse(row.fields),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(assetCount === undefined ? {} : { assetCount }),
  };
}

export async function getLayout(db: DB, id: string): Promise<LayoutRow> {
  const row = await one<LayoutRow>(db, `SELECT ${COLS} FROM asset_layouts WHERE id = ?`, id);
  if (!row) throw ApiError.notFound('Asset layout');
  return row;
}

/** The parsed fields of a layout, for validating and templating assets. */
export async function layoutFields(db: DB, id: string): Promise<Layout> {
  const row = await getLayout(db, id);
  return {
    id: row.id, name: row.name, icon: row.icon, desc: row.desc,
    listColumns: JSON.parse(row.list_columns), fields: JSON.parse(row.fields), createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** The fields of a layout, parsed once per change: a list of thousands of assets asks for every row. */
const parsed = new WeakMap<DB, Map<string, { json: string; fields: LayoutField[] }>>();
export async function fieldsOf(db: DB, layoutId: string): Promise<LayoutField[]> {
  const json = (await one<{ fields: string }>(db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId))?.fields ?? '[]';
  let cache = parsed.get(db);
  if (!cache) parsed.set(db, (cache = new Map()));
  let hit = cache.get(layoutId);
  if (!hit || hit.json !== json) cache.set(layoutId, (hit = { json, fields: JSON.parse(json) as LayoutField[] }));
  return hit.fields;
}

async function checkFields(db: DB, fields: LayoutField[], before: LayoutField[] = []): Promise<void> {
  for (const f of fields) {
    if (f.type === 'list' && !await one(db, 'SELECT id FROM lists WHERE id = ?', f.listId ?? '')) throw ApiError.badRequest('Validation failed', { fields: `Choose a list for “${f.label}”` });
    if (f.type !== 'secret' && before.some((b) => b.id === f.id && b.type === 'secret')) throw ApiError.badRequest('Validation failed', { fields: `“${f.label}” holds secrets and has to stay secret. Remove it and add another field instead` });
  }
}
/** Values typed before a field became secret are encrypted along with the change. */
export async function encryptNewSecrets(db: DB, fields: LayoutField[], before: LayoutField[]): Promise<void> {
  for (const f of fields.filter((f) => f.type === 'secret' && before.some((b) => b.id === f.id && b.type !== 'secret'))) {
    for (const r of await all<{ id: string; value: string }>(db, "SELECT id, value FROM asset_fields WHERE field_id = ? AND value <> ''", f.id)) await run(db, 'UPDATE asset_fields SET value = ?, html = NULL, href = NULL, expiry_date = NULL WHERE id = ?', encryptSecret(r.value), r.id);
  }
}

/** A field that counts as an expiration from now on, or no longer, or is gone: Expirations follow at once. */
export async function followExpiry(db: DB, layoutId: string, fields: LayoutField[], before: LayoutField[]): Promise<void> {
  const counts = (list: LayoutField[], id: string) => list.some((f) => f.id === id && f.expiry);
  for (const id of new Set([...fields, ...before].map((f) => f.id))) {
    if (counts(fields, id) === counts(before, id)) continue;
    for (const r of await all<{ id: string; value: string }>(db, "SELECT f.id, f.value FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.layout_id = ? AND f.field_id = ? AND f.value <> ''", layoutId, id)) await run(db, 'UPDATE asset_fields SET expiry_date = ? WHERE id = ?', counts(fields, id) ? parseDateValue(r.value) : null, r.id);
  }
}

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const list = async () => {
    const rows = await all<LayoutRow>(db, `SELECT ${COLS} FROM asset_layouts ORDER BY name COLLATE NOCASE`);
    const counts = new Map<string, number>();
    for (const c of await all<{ layout_id: string; n: number }>(db, 'SELECT layout_id, COUNT(*) n FROM assets GROUP BY layout_id')) counts.set(c.layout_id, c.n);
    return { items: rows.map((r) => layoutJson(r, counts.get(r.id) ?? 0)) };
  };

  app.get('/api/asset-layouts', async () => list());
  app.get('/api/admin/asset-layouts', async (req) => { requireAdmin(req); return await list(); });

  app.post('/api/admin/asset-layouts', async (req, rep: FastifyReply) => {
    requireAdmin(req);
    const body = parse(layoutSchema, req.body);
    ensureUniqueLabels(body.fields.map((f) => f.label));
    await checkFields(db, body.fields);
    const user = req.user!;
    const id = newId('lay');
    const now = nowIso();
    const pos = (await one<{ p: number }>(db, 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM asset_layouts'))!.p;
    await tx(db, async () => {
      await db.prepare('INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, created_at, updated_at, created_by, category, singular) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.name, body.icon || 'circle', body.desc, pos, JSON.stringify(body.listColumns), JSON.stringify(body.fields), now, now, user.name, body.category ?? '', body.singular ?? '');
      await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'created', title: body.name });
    });
    return rep.code(201).send(layoutJson(await getLayout(db, id), 0));
  });

  app.get('/api/admin/asset-layouts/:id', async (req) => { requireAdmin(req); return layoutJson(await getLayout(db, (req.params as { id: string }).id)); });

  app.put('/api/admin/asset-layouts/:id', async (req) => tx(db, async () => {
    requireAdmin(req);
    const { id } = req.params as { id: string };
    const body = parse(layoutSchema, req.body);
    ensureUniqueLabels(body.fields.map((f) => f.label));
    ensureUniqueIds(body.fields.map((f) => f.id));
    const user = req.user!;
    const before = JSON.parse((await getLayout(db, id)).fields) as LayoutField[];
    await checkFields(db, body.fields, before);
    await encryptNewSecrets(db, body.fields, before);
    await db.prepare('UPDATE asset_layouts SET name = ?, icon = ?, "desc" = ?, list_columns = ?, fields = ?, updated_at = ?, category = COALESCE(?, category), singular = COALESCE(?, singular) WHERE id = ?')
      .run(body.name, body.icon || 'circle', body.desc, JSON.stringify(body.listColumns), JSON.stringify(body.fields), nowIso(), body.category ?? null, body.singular ?? null, id);
    await followExpiry(db, id, body.fields, before);
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'updated', title: body.name });
    return layoutJson(await getLayout(db, id));
  }));

  app.delete('/api/admin/asset-layouts/:id', async (req, rep: FastifyReply) => {
    requireAdmin(req);
    const { id } = req.params as { id: string };
    const row = await getLayout(db, id);
    const used = (await one<{ n: number }>(db, 'SELECT COUNT(*) n FROM assets WHERE layout_id = ?', id))!.n;
    if (used > 0) throw new ApiError(409, 'conflict', `${used} asset${used === 1 ? '' : 's'} still use this layout`);
    await tx(db, async () => {
      await run(db, 'DELETE FROM asset_layouts WHERE id = ?', id);
      await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'deleted', title: row.name });
    });
    return rep.code(204).send();
  });
};

function ensureUniqueLabels(labels: string[]) {
  const seen = new Set<string>();
  for (const l of labels) {
    const key = l.toLowerCase();
    if (seen.has(key)) throw ApiError.badRequest('Field labels must be unique', { fields: 'Two fields have the same label' });
    seen.add(key);
  }
}

function ensureUniqueIds(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw ApiError.badRequest('Field ids must be unique', { fields: 'Two fields share an id' });
}

export default routes;
