/* Slice A — Admin > Lists (`db.lists`: a named list with an item count; labels are not stored in phase 1). */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, newId, nowIso, one, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../identity/shared.js';

interface ListRow { id: string; name: string; items: number; created_at: string }

const listSchema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(120), items: z.number().int().min(0).max(1_000_000).default(0) });
const listPatch = listSchema.partial();
const bulkSchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) });

const out = (r: ListRow) => ({ id: r.id, name: r.name, items: r.items, created: r.created_at.slice(0, 10) });

const lists: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  app.get('/api/admin/lists', async () => ({ items: all<ListRow>(db, 'SELECT id, name, items, created_at FROM lists ORDER BY name').map(out) }));

  app.post('/api/admin/lists', async (req) => {
    const body = parse(listSchema, req.body);
    const id = newId('list');
    tx(db, () => {
      db.prepare('INSERT INTO lists (id, name, items, created_at) VALUES (?, ?, ?, ?)').run(id, body.name, body.items, nowIso());
      logActivity(db, { actorUserId: req.user!.id, action: 'created list', title: body.name });
    });
    return out(one<ListRow>(db, 'SELECT id, name, items, created_at FROM lists WHERE id = ?', id)!);
  });

  app.put('/api/admin/lists/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = one<ListRow>(db, 'SELECT id, name, items, created_at FROM lists WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('List');
    const body = parse(listPatch, req.body);
    tx(db, () => {
      db.prepare('UPDATE lists SET name = ?, items = ? WHERE id = ?').run(body.name ?? existing.name, body.items ?? existing.items, id);
      logActivity(db, { actorUserId: req.user!.id, action: 'updated list', title: body.name ?? existing.name });
    });
    return out({ ...existing, name: body.name ?? existing.name, items: body.items ?? existing.items });
  });

  app.delete('/api/admin/lists/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = one<ListRow>(db, 'SELECT id, name FROM lists WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('List');
    tx(db, () => {
      db.prepare('DELETE FROM lists WHERE id = ?').run(id);
      logActivity(db, { actorUserId: req.user!.id, action: 'deleted list', title: existing.name });
    });
    return { ok: true };
  });

  app.post('/api/admin/lists/bulk-delete', async (req) => {
    const { ids } = parse(bulkSchema, req.body);
    const deleted = tx(db, () => {
      const rows = all<ListRow>(db, `SELECT id, name FROM lists WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
      for (const r of rows) {
        db.prepare('DELETE FROM lists WHERE id = ?').run(r.id);
        logActivity(db, { actorUserId: req.user!.id, action: 'deleted list', title: r.name });
      }
      return rows.length;
    });
    return { ok: true, deleted };
  });
};

export default lists;
