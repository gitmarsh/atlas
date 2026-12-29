/* Slice A — Admin > Integrations (active connections: list + delete; the catalogue is static seed data). */
import type { FastifyInstance } from 'fastify';
import { loadSeed } from '../seed/load-seed.js';
import type { RoutePlugin } from '../app.js';
import { all, one, tx } from '../db.js';
import { ApiError } from '../http.js';
import { logActivity } from '../records.js';
import { requireAdmin } from '../identity/shared.js';

interface IntegrationRow { id: string; name: string; next_run: string | null }

let catalogCache: { name: string; desc: string; cat: string }[] | null = null;
function catalog(): { name: string; desc: string; cat: string }[] {
  if (!catalogCache) catalogCache = (loadSeed().SEED_MORE.catalog as { name: string; desc: string; cat: string }[]) ?? [];
  return catalogCache;
}

const integrations: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  app.get('/api/admin/integrations', async () => ({
    items: all<IntegrationRow>(db, 'SELECT id, name, next_run FROM integrations ORDER BY name').map((r) => ({ id: r.id, name: r.name, next: r.next_run })),
    catalog: catalog(),
  }));

  app.delete('/api/admin/integrations/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = one<IntegrationRow>(db, 'SELECT id, name FROM integrations WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('Integration');
    tx(db, () => {
      db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
      logActivity(db, { actorUserId: req.user!.id, action: 'deleted integration', title: existing.name });
    });
    return { ok: true };
  });
};

export default integrations;
