/* What works the same for every kind of record: the Museum (archive), moving to another client, gold standards; and
   the leaderboard. */
import { flatMapSeq, mapSeq } from '../lib/seq.js';
import { holdsSecrets, leaveClient } from '../slices/moving.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requirePasswordAccess, type RecordFilter } from '../identity/access.js';
import { requireRecord, type RecordInfo } from '../lib/record-lookup.js';
import { logActivity, RECORD_TABLES, RECORD_TYPES, type RecordType } from '../records.js';
import { docJson, refuseCopy } from '../integrations/doc-links.js';
import { requireCompany } from '../slices/shared.js';

/** Kinds with `archived_at`. Articles and clients had their own column before; vault entries are private. */
const DATED = ['asset', 'password', 'process', 'website', 'network', 'rack', 'script', 'ai'] as const;
type Dated = (typeof DATED)[number];
const isDated = (t: string): t is Dated => (DATED as readonly string[]).includes(t);

/** Archived records of the kinds above, for the Museum; the lists leave them out. */
export async function museum(db: DB, visible: RecordFilter) {
  return (await flatMapSeq(DATED, async (type) => (await all<{ id: string; name: string; company: string | null; at: string; layout?: string }>(db, `SELECT id, name, company_id AS company, archived_at AS at${type === 'asset' ? ', layout_id AS layout' : ''} FROM ${RECORD_TABLES[type]} WHERE archived_at IS NOT NULL`))
    .filter((r) => visible(type, r.id, r.company)).map((r) => ({ type, ...r })))).sort((a, b) => (a.at < b.at ? 1 : -1));
}

const refs = z.array(z.object({ type: z.enum(RECORD_TYPES as [RecordType, ...RecordType[]]), id: z.string().min(1) })).min(1).max(500);

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const log = (req: FastifyRequest, action: string, r: RecordInfo, companyId = r.companyId) => logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action, title: r.name, record: { type: r.type, id: r.id }, companyId });
  const target = async (req: FastifyRequest) => { const p = parse(refs.element, req.params); return await requireRecord(db, req.user!, p.type, p.id); };

  /* ---------- museum ---------- */

  app.post('/api/records/archive', async (req) => tx(db, async () => {
    const body = parse(z.object({ items: refs, archived: z.boolean() }), req.body), records = await mapSeq(body.items, (i) => requireRecord(db, req.user!, i.type, i.id));
    if (records.some((r) => r.type === 'vault')) throw ApiError.badRequest('Vault entries cannot be archived');
    for (const r of records) await refuseCopy(db, r.type, r.id, true);
    for (const r of records) {
      if (isDated(r.type)) await run(db, `UPDATE ${RECORD_TABLES[r.type]} SET archived_at = ? WHERE id = ?`, body.archived ? nowIso() : null, r.id);
      else await run(db, `UPDATE ${RECORD_TABLES[r.type]} SET archived = ?, updated_at = ? WHERE id = ?`, body.archived ? 1 : 0, nowIso(), r.id);
      await log(req, body.archived ? 'archived' : 'restored', r);
    }
    return { changed: records.length };
  }));

  /* ---------- another client ---------- */

  app.post('/api/records/:type/:id/move', async (req) => tx(db, async () => {
    const r = await target(req), { companyId } = parse(z.object({ companyId: z.string().nullable() }), req.body);
    if (r.type === 'company' || r.type === 'vault') throw ApiError.badRequest('This cannot be moved');
    if (!companyId && r.type !== 'article' && r.type !== 'script' && r.type !== 'ai') throw ApiError.badRequest('Validation failed', { companyId: 'Choose a client' });
    const to = companyId ? await requireCompany(db, companyId) : null;
    if (companyId === r.companyId) return { ok: true };
    const link = r.type === 'asset' ? await one<{ name: string }>(db, 'SELECT i.name FROM asset_links l JOIN integrations i ON i.id = l.integration_id WHERE l.asset_id = ?', r.id)
      : r.type === 'password' ? await one<{ name: string }>(db, 'SELECT i.name FROM password_links l JOIN integrations i ON i.id = l.integration_id WHERE l.password_id = ?', r.id) : null;
    const doc = r.type === 'article' || r.type === 'asset' ? await docJson(db, r.type, r.id) : null;
    if (doc) throw new ApiError(409, 'conflict', `${doc.name} decides which client this belongs to. Change it there or in the connection`);
    if (link) throw new ApiError(409, 'conflict', `${link.name} decides which client this belongs to. Change it there or in the connection`);
    if (r.type === 'password') await requirePasswordAccess(db, req.user!, companyId!);
    // Whoever moves an asset with secret fields could read them at the new client, so both have to be open to them.
    if (r.type === 'asset' && await holdsSecrets(db, r.id)) for (const c of [r.companyId!, companyId!]) await requirePasswordAccess(db, req.user!, c);
    if (r.type === 'rack' && await one(db, 'SELECT 1 FROM rack_units WHERE rack_id = ? AND asset_id IS NOT NULL', r.id)) throw new ApiError(409, 'conflict', 'Take the devices out of the rack first. They belong to the old client');
    const move = (table: string, id: string) => run(db, `UPDATE ${table} SET company_id = ?, updated_at = ? WHERE id = ?`, companyId, nowIso(), id);
    if (r.type === 'network') {
      // With everything inside it, and out of the network it was part of.
      const tree = [r.id];
      for (const id of tree) tree.push(...(await all<{ id: string }>(db, 'SELECT id FROM networks WHERE parent_id = ?', id)).map((n) => n.id));
      for (const id of tree) { await move('networks', id); await run(db, 'UPDATE ip_addresses SET asset_id = NULL WHERE network_id = ?', id); }
      await run(db, 'UPDATE networks SET parent_id = NULL WHERE id = ?', r.id);
    } else await move(RECORD_TABLES[r.type], r.id);
    await leaveClient(db, r.type, r.id);
    await log(req, `moved to ${to?.name ?? (r.type === 'script' ? 'the script library' : r.type === 'ai' ? 'the AI library' : 'the Knowledge Base')}`, r, companyId);
    return { ok: true };
  }));

  /* ---------- gold standards: records that show how it should be done ---------- */

  app.put('/api/records/:type/:id/gold', async (req) => tx(db, async () => {
    const r = await target(req), { on, note } = parse(z.object({ on: z.boolean(), note: z.string().trim().max(500).default('') }), req.body);
    if (r.type === 'vault') throw ApiError.badRequest('Vault entries are private');
    await run(db, 'DELETE FROM gold_standards WHERE record_type = ? AND record_id = ?', r.type, r.id);
    if (on) await run(db, 'INSERT INTO gold_standards (record_type, record_id, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)', r.type, r.id, note, req.user!.name, nowIso());
    await log(req, on ? 'made a gold standard of' : 'no longer a gold standard:', r);
    return { ok: true };
  }));

  /* ---------- leaderboard ---------- */

  app.get('/api/leaderboard', async (req) => {
    const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(3650).default(30) }), req.query);
    const rows = await all<{ id: string; name: string; action: string; n: number }>(db, `SELECT u.id, u.name, a.action, COUNT(*) n FROM activity_log a JOIN users u ON u.id = a.actor_user_id WHERE a.created_at >= ? AND a.record_type IS NOT NULL GROUP BY u.id, a.action`, new Date(Date.now() - days * 86400e3).toISOString());
    const by = new Map<string, { id: string; name: string; created: number; updated: number; other: number; points: number }>();
    for (const r of rows) {
      const u = by.get(r.id) ?? { id: r.id, name: r.name, created: 0, updated: 0, other: 0, points: 0 };
      // Writing counts, looking at things does not.
      if (r.action === 'created') { u.created += r.n; u.points += 5 * r.n; } else if (r.action === 'updated') { u.updated += r.n; u.points += 2 * r.n; } else if (/^(commented|related|flagged|unflagged|labelled|completed a task|added )/.test(r.action)) { u.other += r.n; u.points += r.n; }
      by.set(r.id, u);
    }
    return { items: [...by.values()].filter((u) => u.points).sort((a, b) => b.points - a.points) };
  });
};

export default routes;
