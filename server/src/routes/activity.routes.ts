/* Slice A — the workspace activity log (`db.activity`), newest first. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all } from '../db.js';
import { parse } from '../http.js';
import { recordFilter } from '../identity/access.js';
import { activityOut, type ActivityRow } from '../identity/shared.js';

const querySchema = z.object({
  action: z.string().trim().max(80).optional(),
  type: z.string().trim().max(40).optional(),
  companyId: z.string().trim().max(80).optional(),
  q: z.string().trim().max(120).optional(),
});

const activity: RoutePlugin = (app, ctx) => {
  app.get('/api/activity', async (req) => {
    const q = parse(querySchema, req.query);
    const where: string[] = [];
    const args: string[] = [];
    if (q.action) { where.push('action = ?'); args.push(q.action); }
    if (q.type) { where.push('record_type = ?'); args.push(q.type); }
    if (q.companyId) { where.push('company_id = ?'); args.push(q.companyId); }
    if (q.q) { where.push("title LIKE ? ESCAPE '\\'"); args.push(`%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`); }
    const rows = await all<ActivityRow>(
      ctx.db,
      `SELECT id, actor_name, action, title, record_type, record_id, company_id, created_at FROM activity_log
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC`,
      ...args,
    );
    const visible = await recordFilter(ctx.db, req.user!);
    return { items: rows.filter((r) => visible(r.record_type, r.record_id, r.company_id)).map(activityOut) };
  });
};

export default activity;
