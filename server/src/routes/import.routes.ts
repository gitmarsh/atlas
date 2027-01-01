/* Admin > Import: bringing another documentation system over. The key stays in memory while the import runs and is not stored. */
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, run } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requireAdmin } from '../identity/shared.js';
import { DocumentationImport, importState, startImport, stopImport } from '../import/documentation.js';

const schema = z.object({ url: z.string().trim().max(300).regex(/^https?:\/\/[^\s/?#@]+\/?$/, 'Enter the address of the system, like https://docs.example.com'), key: z.string().trim().min(8, 'Enter the API key').max(300), files: z.boolean().default(true) });
const routes: RoutePlugin = async (app, ctx) => {
  requireAdmin(app);
  const { db } = ctx;
  await run(db, "UPDATE import_runs SET status = 'error', error = 'Interrupted by a server restart. Start it again, it goes on where it was' WHERE status = 'running'");
  const by = (req: { user: { id: string; name: string } | null }) => ({ id: req.user!.id, name: req.user!.name });
  const refused = (e: Error) => { throw ApiError.badRequest(e.message); };
  app.get('/api/admin/import/documentation', async () => ({ ...importState(), runs: (await all<{ source: string; started_at: string; finished_at: string | null; status: string; counts: string; notes: string; error: string }>(db, 'SELECT * FROM import_runs ORDER BY id DESC LIMIT 5')).map((r) => ({ source: r.source, at: r.started_at, finished: r.finished_at, status: r.status, counts: JSON.parse(r.counts) as object, notes: JSON.parse(r.notes) as string[], error: r.error })) }));
  app.post('/api/admin/import/documentation/check', async (req) => DocumentationImport.check({ ...parse(schema, req.body), by: by(req) }).catch(refused));
  app.post('/api/admin/import/documentation', async (req) => {
    const o = { ...parse(schema, req.body), by: by(req) };
    if (importState().running) throw new ApiError(409, 'conflict', 'An import is already running');
    await DocumentationImport.check(o).catch(refused);
    void startImport(db, o).catch((e: Error) => console.error('Import:', e.message));
    return importState();
  });
  app.post('/api/admin/import/documentation/stop', async () => { stopImport(); return { ok: true }; });
};
export default routes;
