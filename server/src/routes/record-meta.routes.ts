/* Record meta over RECORD_TYPES: flags, flag types, favorites, recents, relations, lookup, documentation quality. */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { recordFilter } from '../identity/access.js';
import { filterSeq, flatMapSeq, mapSeq } from '../lib/seq.js';
import { logActivity, RECORD_TYPES, type RecordType } from '../records.js';
import { recordInfo, requireAdmin, requireRecord, tableExists } from '../lib/record-lookup.js';

const typeSchema = z.enum(RECORD_TYPES as [RecordType, ...RecordType[]], { errorMap: () => ({ message: 'Unknown record type' }) });
const ref = z.object({ type: typeSchema, id: z.string().min(1) });

interface FlagRow {
  id: string;
  record_type: RecordType;
  record_id: string;
  flag_type_id: string;
  description: string;
  created_by: string | null;
  created_at: string;
  flag_name: string;
  color: string;
}

async function flagJson(db: DB, f: FlagRow) {
  const info = await recordInfo(db, f.record_type, f.record_id);
  return {
    id: f.id,
    type: f.record_type,
    recordId: f.record_id,
    flagTypeId: f.flag_type_id,
    flagName: f.flag_name,
    color: f.color,
    description: f.description,
    createdBy: f.created_by,
    createdAt: f.created_at,
    recordName: info?.name ?? '',
    companyId: info?.companyId ?? null,
    companyName: info?.companyName ?? '',
  };
}

const FLAG_SQL = `SELECT f.id, f.record_type, f.record_id, f.flag_type_id, f.description, f.created_by, f.created_at, t.name AS flag_name, t.color
  FROM flags f JOIN flag_types t ON t.id = f.flag_type_id`;

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  /* ---------- flags ---------- */
  app.get('/api/flags', async (req) => {
    const q = parse(z.object({ type: typeSchema.optional(), recordId: z.string().min(1).optional() }), req.query);
    const where: string[] = [];
    const args: string[] = [];
    if (q.type) { where.push('f.record_type = ?'); args.push(q.type); }
    if (q.recordId) { where.push('f.record_id = ?'); args.push(q.recordId); }
    const rows = await all<FlagRow>(db, `${FLAG_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY f.created_at DESC`, ...args);
    const visible = await recordFilter(db, req.user!);
    return { items: await mapSeq((await filterSeq(rows, async (f) => await recordInfo(db, f.record_type, f.record_id) && visible(f.record_type, f.record_id))), (f) => flagJson(db, f)) };
  });

  app.get('/api/flags/review', async (req) => {
    const visible = await recordFilter(db, req.user!);
    const rows = await all<FlagRow>(db, `${FLAG_SQL} ORDER BY f.created_at DESC`);
    return { items: await mapSeq((await filterSeq(rows, async (f) => await recordInfo(db, f.record_type, f.record_id) && visible(f.record_type, f.record_id))), (f) => flagJson(db, f)) };
  });

  app.post('/api/flags', async (req, rep: FastifyReply) => {
    const body = parse(z.object({ type: typeSchema, recordId: z.string().min(1), flagTypeId: z.string().min(1), description: z.string().trim().default('') }), req.body);
    const info = await requireRecord(db, req.user!, body.type, body.recordId);
    if (!await one(db, 'SELECT id FROM flag_types WHERE id = ?', body.flagTypeId)) throw ApiError.badRequest('Unknown flag type', { flagTypeId: 'Unknown flag type' });
    const user = req.user!;
    const id = newId('flg');
    await tx(db, async () => {
      await db.prepare('INSERT INTO flags (id, record_type, record_id, flag_type_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.type, body.recordId, body.flagTypeId, body.description, user.name, nowIso());
      await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'flagged', title: info.name, record: { type: info.type, id: info.id }, companyId: info.companyId });
    });
    return rep.code(201).send(await flagJson(db, (await one<FlagRow>(db, `${FLAG_SQL} WHERE f.id = ?`, id))!));
  });

  app.put('/api/flags/:id', async (req) => tx(db, async () => {
    const { id } = req.params as { id: string };
    const row = await one<FlagRow>(db, `${FLAG_SQL} WHERE f.id = ?`, id);
    if (!row || !(await recordFilter(db, req.user!))(row.record_type, row.record_id)) throw ApiError.notFound('Flag');
    const body = parse(z.object({ flagTypeId: z.string().min(1), description: z.string().trim() }).partial(), req.body);
    if (body.flagTypeId && !await one(db, 'SELECT id FROM flag_types WHERE id = ?', body.flagTypeId)) throw ApiError.badRequest('Unknown flag type', { flagTypeId: 'Unknown flag type' });
    await run(db, 'UPDATE flags SET flag_type_id = ?, description = ? WHERE id = ?', body.flagTypeId ?? row.flag_type_id, body.description ?? row.description, id);
    return await flagJson(db, (await one<FlagRow>(db, `${FLAG_SQL} WHERE f.id = ?`, id))!);
  }));

  /** Flags taken off lately, so that it can be undone with everything it said. In memory: a restart forgets them. */
  const removed = new Map<string, { at: number; row: Record<string, string | null> }>();
  app.delete('/api/flags/:id', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const row = await one<FlagRow>(db, `${FLAG_SQL} WHERE f.id = ?`, id);
    if (!row || !(await recordFilter(db, req.user!))(row.record_type, row.record_id)) throw ApiError.notFound('Flag');
    const info = await recordInfo(db, row.record_type, row.record_id);
    const user = req.user!;
    for (const [k, v] of removed) if (Date.now() - v.at > 600_000 || removed.size > 200) removed.delete(k);
    removed.set(id, { at: Date.now(), row: (await one<Record<string, string | null>>(db, 'SELECT * FROM flags WHERE id = ?', id))! });
    await tx(db, async () => {
      await run(db, 'DELETE FROM flags WHERE id = ?', id);
      if (info) await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'unflagged', title: info.name, record: { type: info.type, id: info.id }, companyId: info.companyId });
    });
    return rep.code(204).send();
  });

  app.post('/api/flags/:id/restore', async (req) => tx(db, async () => {
    const { id } = req.params as { id: string }, r = removed.get(id)?.row;
    if (!r || !(await recordFilter(db, req.user!))(r.record_type!, r.record_id!) || !await recordInfo(db, r.record_type as RecordType, r.record_id!) || !await one(db, 'SELECT id FROM flag_types WHERE id = ?', r.flag_type_id!)) throw ApiError.notFound('Flag');
    await run(db, 'INSERT OR IGNORE INTO flags (id, record_type, record_id, flag_type_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, r.record_type!, r.record_id!, r.flag_type_id!, r.description!, r.created_by!, r.created_at!);
    removed.delete(id);
    return await flagJson(db, (await one<FlagRow>(db, `${FLAG_SQL} WHERE f.id = ?`, id))!);
  }));

  /* ---------- flag types (admin) ---------- */
  const flagTypeInput = z.object({ name: z.string().trim().min(1, 'Name is required'), color: z.string().trim().regex(/^[a-z][a-z0-9-]*$/, 'Use a lower-case color name') });

  app.get('/api/admin/flag-types', async (req) => {
    requireAdmin(req);
    const used = new Map<string, number>();
    for (const r of await all<{ flag_type_id: string; n: number }>(db, 'SELECT flag_type_id, COUNT(*) n FROM flags GROUP BY flag_type_id')) used.set(r.flag_type_id, r.n);
    return {
      items: (await all<{ id: string; name: string; color: string; position: number }>(db, 'SELECT id, name, color, position FROM flag_types ORDER BY position, name')).map((t) => ({ ...t, inUse: used.get(t.id) ?? 0 })),
    };
  });

  app.post('/api/admin/flag-types', async (req, rep: FastifyReply) => {
    requireAdmin(req);
    const body = parse(flagTypeInput, req.body);
    const id = newId('ft');
    const pos = (await one<{ p: number }>(db, 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM flag_types'))!.p;
    await db.prepare('INSERT INTO flag_types (id, name, color, position) VALUES (?, ?, ?, ?)').run(id, body.name, body.color, pos);
    return rep.code(201).send({ item: { id, name: body.name, color: body.color, position: pos, inUse: 0 } });
  });

  app.put('/api/admin/flag-types/:id', async (req) => tx(db, async () => {
    requireAdmin(req);
    const { id } = req.params as { id: string };
    const body = parse(flagTypeInput, req.body);
    if (!await run(db, 'UPDATE flag_types SET name = ?, color = ? WHERE id = ?', body.name, body.color, id)) throw ApiError.notFound('Flag type');
    const t = (await one<{ id: string; name: string; color: string; position: number }>(db, 'SELECT id, name, color, position FROM flag_types WHERE id = ?', id))!;
    return { item: { ...t, inUse: (await one<{ n: number }>(db, 'SELECT COUNT(*) n FROM flags WHERE flag_type_id = ?', id))!.n } };
  }));

  app.delete('/api/admin/flag-types/:id', async (req, rep: FastifyReply) => {
    requireAdmin(req);
    const { id } = req.params as { id: string };
    if (!await one(db, 'SELECT id FROM flag_types WHERE id = ?', id)) throw ApiError.notFound('Flag type');
    const used = (await one<{ n: number }>(db, 'SELECT COUNT(*) n FROM flags WHERE flag_type_id = ?', id))!.n;
    if (used) throw new ApiError(409, 'conflict', `${used} flag${used === 1 ? '' : 's'} use this flag type; remove them first`);
    await run(db, 'DELETE FROM flag_types WHERE id = ?', id);
    return rep.code(204).send();
  });

  /* ---------- favorites ---------- */
  app.get('/api/favorites', async (req) => {
    const rows = await all<{ record_type: RecordType; record_id: string; created_at: string }>(db, 'SELECT record_type, record_id, created_at FROM favorites WHERE user_id = ? ORDER BY created_at DESC', req.user!.id);
    const visible = await recordFilter(db, req.user!);
    const items = await flatMapSeq(rows, async (r) => {
      const info = await recordInfo(db, r.record_type, r.record_id);
      return info && visible(info.type, info.id) ? [{ type: info.type, id: info.id, name: info.name, companyName: info.type === 'company' ? '' : info.companyName, createdAt: r.created_at }] : [];
    });
    return { items };
  });

  app.post('/api/favorites/:type/:id', async (req) => tx(db, async () => {
    const { type, id } = req.params as { type: string; id: string };
    const parsed = parse(z.object({ type: typeSchema, id: z.string().min(1) }), { type, id });
    await requireRecord(db, req.user!, parsed.type, parsed.id);
    const userId = req.user!.id;
    const exists = await one(db, 'SELECT 1 FROM favorites WHERE user_id = ? AND record_type = ? AND record_id = ?', userId, parsed.type, parsed.id);
    if (exists) await run(db, 'DELETE FROM favorites WHERE user_id = ? AND record_type = ? AND record_id = ?', userId, parsed.type, parsed.id);
    else await db.prepare('INSERT INTO favorites (user_id, record_type, record_id, created_at) VALUES (?, ?, ?, ?)').run(userId, parsed.type, parsed.id, nowIso());
    return { on: !exists };
  }));

  /* ---------- recents ---------- */
  app.get('/api/recents', async (req) => {
    const rows = await all<{ record_type: RecordType; record_id: string; visits: number; updated_at: string }>(db, 'SELECT record_type, record_id, visits, updated_at FROM recents WHERE user_id = ? ORDER BY updated_at DESC LIMIT 10', req.user!.id);
    const visible = await recordFilter(db, req.user!);
    const items = await flatMapSeq(rows, async (r) => {
      const info = await recordInfo(db, r.record_type, r.record_id);
      return info && visible(info.type, info.id) ? [{ type: info.type, id: info.id, name: info.name, companyName: info.type === 'company' ? '' : info.companyName, visits: r.visits, updatedAt: r.updated_at }] : [];
    });
    return { items };
  });

  app.post('/api/recents', async (req) => tx(db, async () => {
    const body = parse(ref, req.body);
    await requireRecord(db, req.user!, body.type, body.id);
    const userId = req.user!.id;
    const now = nowIso();
    const changed = await run(db, 'UPDATE recents SET visits = visits + 1, updated_at = ? WHERE user_id = ? AND record_type = ? AND record_id = ?', now, userId, body.type, body.id);
    if (!changed) await db.prepare('INSERT INTO recents (user_id, record_type, record_id, visits, updated_at) VALUES (?, ?, ?, 1, ?)').run(userId, body.type, body.id, now);
    const row = (await one<{ visits: number }>(db, 'SELECT visits FROM recents WHERE user_id = ? AND record_type = ? AND record_id = ?', userId, body.type, body.id))!;
    return { type: body.type, id: body.id, visits: row.visits };
  }));

  /* ---------- relations ---------- */
  app.get('/api/relations/:type/:id', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const parsed = parse(z.object({ type: typeSchema, id: z.string().min(1) }), { type, id });
    await requireRecord(db, req.user!, parsed.type, parsed.id);
    const rows = await all<{ id: string; a_type: RecordType; a_id: string; b_type: RecordType; b_id: string }>(
      db,
      'SELECT id, a_type, a_id, b_type, b_id FROM relations WHERE (a_type = ? AND a_id = ?) OR (b_type = ? AND b_id = ?) ORDER BY created_at DESC',
      parsed.type, parsed.id, parsed.type, parsed.id,
    );
    const visible = await recordFilter(db, req.user!);
    const items = await flatMapSeq(rows, async (r) => {
      const [t, i] = r.a_type === parsed.type && r.a_id === parsed.id ? [r.b_type, r.b_id] : [r.a_type, r.a_id];
      const info = await recordInfo(db, t, i);
      return info && visible(info.type, info.id) ? [{ relationId: r.id, type: info.type, id: info.id, name: info.name, companyId: info.companyId, companyName: info.type === 'company' ? '' : info.companyName }] : [];
    });
    return { items };
  });

  app.post('/api/relations', async (req, rep: FastifyReply) => {
    const body = parse(z.object({ a: ref, b: ref }), req.body);
    const a = await requireRecord(db, req.user!, body.a.type, body.a.id);
    const b = await requireRecord(db, req.user!, body.b.type, body.b.id);
    if (a.type === b.type && a.id === b.id) throw ApiError.badRequest('A record cannot relate to itself', { b: 'Choose a different record' });
    const id = newId('rel');
    const now = nowIso();
    await tx(db, async () => {
      const dup = await one(db, 'SELECT id FROM relations WHERE (a_type = ? AND a_id = ? AND b_type = ? AND b_id = ?) OR (a_type = ? AND a_id = ? AND b_type = ? AND b_id = ?)', a.type, a.id, b.type, b.id, b.type, b.id, a.type, a.id);
      if (dup) throw new ApiError(409, 'conflict', 'These records are already related');
      try {
        await db.prepare('INSERT INTO relations (id, a_type, a_id, b_type, b_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, a.type, a.id, b.type, b.id, now);
      } catch (e) {
        if ((e as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) throw new ApiError(409, 'conflict', 'These records are already related');
        throw e;
      }
      // The title names both records, so the entry belongs to the one fewer people may see.
      const subject = b.type === 'password' || b.type === 'vault' ? b : a;
      await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'related', title: `${a.name} ↔ ${b.name}`, record: { type: subject.type, id: subject.id }, companyId: subject.companyId });
    });
    return rep.code(201).send({ item: { id, a: { type: a.type, id: a.id, name: a.name }, b: { type: b.type, id: b.id, name: b.name } } });
  });

  app.delete('/api/relations/:id', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const rel = await one<{ a_type: string; a_id: string; b_type: string; b_id: string }>(db, 'SELECT a_type, a_id, b_type, b_id FROM relations WHERE id = ?', id);
    const visible = await recordFilter(db, req.user!);
    if (!rel || !visible(rel.a_type, rel.a_id) || !visible(rel.b_type, rel.b_id)) throw ApiError.notFound('Relation');
    await run(db, 'DELETE FROM relations WHERE id = ?', id);
    return rep.code(204).send();
  });

  /* ---------- lookup ---------- */
  app.get('/api/records/:type/:id', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const parsed = parse(z.object({ type: typeSchema, id: z.string().min(1) }), { type, id });
    const info = await requireRecord(db, req.user!, parsed.type, parsed.id);
    return { type: info.type, id: info.id, name: info.name, companyId: info.companyId, companyName: info.companyName };
  });

  /* ---------- documentation quality ---------- */
  app.get('/api/global/documentation-quality', async () => {
    if (!await tableExists(db, 'companies')) return { layouts: [], items: [] };
    const layouts = await all<{ id: string; name: string }>(db, 'SELECT id, name FROM asset_layouts ORDER BY name COLLATE NOCASE');
    const counts = await all<{ company_id: string; layout_id: string; n: number }>(db, 'SELECT company_id, layout_id, COUNT(*) n FROM assets WHERE archived_at IS NULL GROUP BY company_id, layout_id');
    const byCompany = new Map<string, Map<string, number>>();
    for (const c of counts) {
      const m = byCompany.get(c.company_id) ?? new Map<string, number>();
      m.set(c.layout_id, c.n);
      byCompany.set(c.company_id, m);
    }
    const companies = await all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies WHERE archived = 0 ORDER BY name COLLATE NOCASE');
    return {
      layouts,
      items: companies.map((c) => {
        const m = byCompany.get(c.id) ?? new Map<string, number>();
        const perLayout = Object.fromEntries(layouts.map((l) => [l.id, m.get(l.id) ?? 0]));
        return { companyId: c.id, name: c.name, counts: perLayout, total: Object.values(perLayout).reduce((s, n) => s + n, 0) };
      }),
    };
  });
};

export default routes;
