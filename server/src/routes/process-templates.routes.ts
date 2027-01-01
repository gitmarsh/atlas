/* Process templates: checklists an administrator prepares; a new process can start from one. */
import type { FastifyInstance } from 'fastify';
import type { RequestContext } from '../app.js';
import { newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requireAdmin } from '../identity/shared.js';
import { logActivity } from '../records.js';
import { processSchema } from './processes.routes.js';

export interface TemplateRow { id: string; name: string; description: string; tasks: string; created_at: string; updated_at: string }
export const templateJson = (t: TemplateRow) => ({ id: t.id, name: t.name, desc: t.description, tasks: JSON.parse(t.tasks), created: t.created_at, updated: t.updated_at });

const templates: (app: FastifyInstance, ctx: RequestContext) => void = (app, { db }) => {
  requireAdmin(app);
  const load = async (id: string): Promise<TemplateRow> => {
    const row = await one<TemplateRow>(db, 'SELECT * FROM process_templates WHERE id = ?', id);
    if (!row) throw ApiError.notFound('Process template');
    return row;
  };
  const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

  app.post('/api/admin/process-templates', async (req, reply) => {
    const body = parse(processSchema, req.body), id = newId('tpl'), now = nowIso();
    await tx(db, async () => {
      await run(db, 'INSERT INTO process_templates (id, name, description, tasks, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', id, body.name, body.desc, JSON.stringify(body.tasks), now, now, req.user!.id);
      await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'created process template', title: body.name });
    });
    return reply.code(201).send(templateJson(await load(id)));
  });
  app.put('/api/admin/process-templates/:id', async (req) => tx(db, async () => {
    const row = await load(idOf(req)), body = parse(processSchema, req.body);
    await run(db, 'UPDATE process_templates SET name = ?, description = ?, tasks = ?, updated_at = ? WHERE id = ?', body.name, body.desc, JSON.stringify(body.tasks), nowIso(), row.id);
    await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'updated process template', title: body.name });
    return templateJson(await load(row.id));
  }));
  app.delete('/api/admin/process-templates/:id', async (req) => tx(db, async () => {
    const row = await load(idOf(req));
    await run(db, 'DELETE FROM process_templates WHERE id = ?', row.id);
    await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'deleted process template', title: row.name });
    return { ok: true };
  }));
};

export default templates;
