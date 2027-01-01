/* Admin > Lists: named choices for drop-down fields, IPAM and racks. */
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { eachSeq, mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../identity/shared.js';
import type { LayoutField } from '../lib/asset-fields.js';

interface ListRow { id: string; name: string; created_at: string; builtin: number }
interface ItemRow { id: string; name: string }

const itemSchema = z.object({ id: z.string().optional(), name: z.string().trim().min(1, 'An item needs a name').max(200) });
const listSchema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(120), entries: z.array(itemSchema).max(1000).default([]) });
const listPatch = z.object({ name: listSchema.shape.name, entries: z.array(itemSchema).max(1000) }).partial();
const bulkSchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) });

export async function listJson(db: DB, r: ListRow) {
  const entries = (await all<ItemRow>(db, 'SELECT id, name FROM list_items WHERE list_id = ? ORDER BY position', r.id)).map((i) => ({ id: i.id, name: i.name }));
  return { id: r.id, name: r.name, items: entries.length, entries, builtin: r.builtin === 1, created: r.created_at.slice(0, 10) };
}
export const allLists = async (db: DB) => await mapSeq((await all<ListRow>(db, 'SELECT id, name, created_at, builtin FROM lists ORDER BY name COLLATE NOCASE')), (l) => listJson(db, l));

/** The layout fields that offer this list. */
async function usedBy(db: DB, listId: string): Promise<{ layout: string; field: LayoutField }[]> {
  return (await all<{ name: string; fields: string }>(db, 'SELECT name, fields FROM asset_layouts')).flatMap((l) => (JSON.parse(l.fields) as LayoutField[]).filter((f) => f.type === 'list' && f.listId === listId).map((field) => ({ layout: l.name, field })));
}

/** Replaces the items. A renamed item is renamed wherever it was chosen, too. */
async function setItems(db: DB, listId: string, entries: { id?: string; name: string }[]): Promise<void> {
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name.toLowerCase())) throw ApiError.badRequest('Validation failed', { entries: `“${e.name}” is in the list twice` });
    seen.add(e.name.toLowerCase());
  }
  const before = new Map((await all<ItemRow>(db, 'SELECT id, name FROM list_items WHERE list_id = ?', listId)).map((i) => [i.id, i.name]));
  const fields = (await usedBy(db, listId)).map((u) => u.field.id);
  await run(db, 'DELETE FROM list_items WHERE list_id = ?', listId);
  await eachSeq(entries, async (e, i) => {
    const old = e.id ? before.get(e.id) : undefined;
    await run(db, 'INSERT INTO list_items (id, list_id, name, position) VALUES (?, ?, ?, ?)', old === undefined ? newId('itm') : e.id!, listId, e.name, i);
    if (old === undefined || old === e.name) return;
    for (const f of fields) await run(db, 'UPDATE asset_fields SET value = ? WHERE field_id = ? AND value = ?', e.name, f, old);
    if (listId === 'list-ipam-status') { await run(db, 'UPDATE networks SET status = ? WHERE status = ?', e.name, old); await run(db, 'UPDATE ip_addresses SET status = ? WHERE status = ?', e.name, old); }
    if (listId === 'list-ipam-role') await run(db, 'UPDATE networks SET role = ? WHERE role = ?', e.name, old);
    if (listId === 'list-rack-role') await run(db, 'UPDATE racks SET role = ? WHERE role = ?', e.name, old);
    if (listId === 'list-website-purpose') await run(db, "UPDATE websites SET info = jsonb_set(info::jsonb, '{purpose}', to_jsonb(?::text))::text WHERE info::jsonb ->> 'purpose' = ?", e.name, old);
    if (listId === 'list-script-category') await run(db, 'UPDATE scripts SET category = ? WHERE category = ?', e.name, old);
    if (listId === 'list-ai-category') await run(db, 'UPDATE ai_assets SET category = ? WHERE category = ?', e.name, old);
  });
}

const lists: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;
  const load = async (id: string): Promise<ListRow> => {
    const row = await one<ListRow>(db, 'SELECT id, name, created_at, builtin FROM lists WHERE id = ?', id);
    if (!row) throw ApiError.notFound('List');
    return row;
  };
  const refuseIfUsed = async (l: ListRow) => {
    if (l.builtin) throw new ApiError(409, 'conflict', `Atlas itself uses “${l.name}”. You can change its items`);
    const use = (await usedBy(db, l.id))[0];
    if (use) throw new ApiError(409, 'conflict', `The field “${use.field.label}” of ${use.layout} uses “${l.name}”`);
  };
  const remove = async (l: ListRow, userId: string) => {
    await run(db, 'DELETE FROM lists WHERE id = ?', l.id);
    await logActivity(db, { actorUserId: userId, action: 'deleted list', title: l.name });
  };

  app.get('/api/admin/lists', async () => ({ items: await allLists(db) }));

  app.post('/api/admin/lists', async (req) => tx(db, async () => {
    const body = parse(listSchema, req.body), id = newId('list');
    await run(db, 'INSERT INTO lists (id, name, created_at) VALUES (?, ?, ?)', id, body.name, nowIso());
    await setItems(db, id, body.entries);
    await logActivity(db, { actorUserId: req.user!.id, action: 'created list', title: body.name });
    return await listJson(db, await load(id));
  }));

  app.put('/api/admin/lists/:id', async (req) => tx(db, async () => {
    const list = await load((req.params as { id: string }).id), body = parse(listPatch, req.body);
    if (body.name) await run(db, 'UPDATE lists SET name = ? WHERE id = ?', body.name, list.id);
    if (body.entries) await setItems(db, list.id, body.entries);
    await logActivity(db, { actorUserId: req.user!.id, action: 'updated list', title: body.name ?? list.name });
    return await listJson(db, await load(list.id));
  }));

  app.delete('/api/admin/lists/:id', async (req) => tx(db, async () => {
    const list = await load((req.params as { id: string }).id);
    await refuseIfUsed(list);
    await remove(list, req.user!.id);
    return { ok: true };
  }));

  app.post('/api/admin/lists/bulk-delete', async (req) => tx(db, async () => {
    const { ids } = parse(bulkSchema, req.body);
    const rows = await all<ListRow>(db, `SELECT id, name, created_at, builtin FROM lists WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
    await eachSeq(rows, refuseIfUsed);
    await eachSeq(rows, async (l) => await remove(l, req.user!.id));
    return { ok: true, deleted: rows.length };
  }));
};

export default lists;
