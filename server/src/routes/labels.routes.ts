/* Labels: coloured words on records, for sorting and finding. Everyone may put them on, administrators define them. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requireAdmin, requireRecord } from '../lib/record-lookup.js';
import { logActivity, RECORD_TYPES, type RecordType } from '../records.js';

interface LabelRow { id: string; name: string; color: string; created_at: string }
const labelSchema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(40, 'Keep it under 40 characters'), color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a colour') });

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const load = (id: string): LabelRow => {
    const row = one<LabelRow>(db, 'SELECT * FROM labels WHERE id = ?', id);
    if (!row) throw ApiError.notFound('Label');
    return row;
  };
  const out = (l: LabelRow) => ({ id: l.id, name: l.name, color: l.color, created: l.created_at.slice(0, 10) });
  const free = (name: string, except = '') => {
    if (one(db, 'SELECT id FROM labels WHERE name = ? COLLATE NOCASE AND id <> ?', name, except)) throw new ApiError(409, 'conflict', `There already is a label “${name}”`);
  };

  app.get('/api/labels', async () => ({ items: all<LabelRow>(db, 'SELECT * FROM labels ORDER BY name COLLATE NOCASE').map(out) }));

  app.post('/api/admin/labels', async (req, rep) => {
    requireAdmin(req);
    const body = parse(labelSchema, req.body), id = newId('lbl');
    free(body.name);
    run(db, 'INSERT INTO labels (id, name, color, created_at) VALUES (?, ?, ?, ?)', id, body.name, body.color.toLowerCase(), nowIso());
    return rep.code(201).send(out(load(id)));
  });
  app.put('/api/admin/labels/:id', async (req) => {
    requireAdmin(req);
    const l = load((req.params as { id: string }).id), body = parse(labelSchema, req.body);
    free(body.name, l.id);
    run(db, 'UPDATE labels SET name = ?, color = ? WHERE id = ?', body.name, body.color.toLowerCase(), l.id);
    return out(load(l.id));
  });
  app.delete('/api/admin/labels/:id', async (req) => {
    requireAdmin(req);
    run(db, 'DELETE FROM labels WHERE id = ?', load((req.params as { id: string }).id).id);
    return { ok: true };
  });

  /** Replaces the labels of one record. */
  app.put('/api/records/:type/:id/labels', async (req) => {
    const p = parse(z.object({ type: z.enum(RECORD_TYPES as [RecordType, ...RecordType[]]), id: z.string().min(1) }), req.params);
    const { labelIds } = parse(z.object({ labelIds: z.array(z.string()).max(50) }), req.body);
    const info = requireRecord(db, req.user!, p.type, p.id), ids = [...new Set(labelIds)];
    ids.forEach(load);
    tx(db, () => {
      run(db, 'DELETE FROM record_labels WHERE record_type = ? AND record_id = ?', p.type, p.id);
      for (const id of ids) run(db, 'INSERT INTO record_labels (label_id, record_type, record_id) VALUES (?, ?, ?)', id, p.type, p.id);
      logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'labelled', title: info.name, record: { type: info.type, id: info.id }, companyId: info.companyId });
    });
    return { labelIds: ids };
  });
};

export default routes;
