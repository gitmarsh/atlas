/* Racks (slice C): a numbered run of units per company. Units hold either an asset or a reservation
   label. An asset lives in at most one rack (it may span several units of that rack). */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
import { ApiError, parse } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { assetName, companyName, conflict, creatorName, log, meta, requireCompany, requireAsset, params } from '../slices/shared.js';

export interface RackRow { id: string; company_id: string; name: string; height: number; start: number; role: string; description: string; serial: string; asset_tag: string; width: number; max_watts: number; descending: number; created_at: string; updated_at: string; created_by: string | null }
interface UnitRow { unit: number; asset_id: string | null; label: string | null; watts: number }

export const MAX_HEIGHT = 200;

const text = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`).default('');
const rackSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  height: z.number().int().min(1, 'Height must be at least 1U').max(MAX_HEIGHT, `Height must be at most ${MAX_HEIGHT}U`),
  start: z.number().int().min(1, 'The starting unit must be at least 1').default(1),
  role: text(200),
  description: text(5000),
  serial: text(200),
  assetTag: text(200),
  /** Inches between the rails. */
  width: z.union([z.literal(10), z.literal(19), z.literal(21), z.literal(23)], { errorMap: () => ({ message: 'Choose 10, 19, 21 or 23 inches' }) }).default(19),
  maxWatts: z.number().int().min(0).max(1_000_000).default(0),
  /** Unit 1 is at the top. */
  descending: z.boolean().default(false),
});
const rackUpdate = rackSchema.partial();
const unitEntry = z.object({ assetId: z.string().trim().min(1).optional(), label: z.string().trim().min(1, 'Reservation label cannot be empty').max(200, 'Keep it under 200 characters').optional(), watts: z.number().int().min(0).max(100_000).optional() }).strict();
const unitsSchema = z.object({ units: z.record(z.string(), unitEntry) });

function units(db: RequestContext['db'], rackId: string): UnitRow[] {
  return all<UnitRow>(db, 'SELECT unit, asset_id, label, watts FROM rack_units WHERE rack_id = ? ORDER BY unit', rackId);
}

type Mounted = ({ assetId: string } | { label: string }) & { watts?: number };
/** Figures of a rack: how much of its height and of its power is spoken for. */
export function rackFigures(db: RequestContext['db'], r: RackRow) {
  const occupied = units(db, r.id), draw = occupied.reduce((n, u) => n + u.watts, 0);
  return { occupied, utilization: Math.round((occupied.length / r.height) * 100), draw, power: r.max_watts ? Math.round((draw / r.max_watts) * 100) : null };
}
export const rackDetails = (r: RackRow) => ({ role: r.role, description: r.description, serial: r.serial, assetTag: r.asset_tag, width: r.width, maxWatts: r.max_watts, descending: r.descending === 1 });

function present(db: RequestContext['db'], r: RackRow, withCompany: boolean) {
  const { occupied, ...figures } = rackFigures(db, r), map: Record<string, Mounted> = {};
  for (const u of occupied) map[String(u.unit)] = { ...(u.asset_id ? { assetId: u.asset_id } : { label: u.label ?? '' }), ...(u.watts ? { watts: u.watts } : {}) };
  return {
    id: r.id, company: r.company_id, name: r.name, height: r.height, start: r.start, ...rackDetails(r), units: map, ...figures,
    ...(withCompany ? { companyName: companyName(db, r.company_id) } : {}),
    ...meta(r, creatorName(db, r.created_by)),
  };
}

function load(db: RequestContext['db'], id: string): RackRow {
  const row = db.prepare('SELECT * FROM racks WHERE id = ?').get(id) as RackRow | undefined;
  if (!row) throw ApiError.notFound('Rack');
  return row;
}

function sameCompany(db: RequestContext['db'], rack: RackRow, assetId: string) {
  // Only enforced once assets exist; the asset's company must match the rack's.
  const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'assets'").get();
  if (!row) return;
  const c = db.prepare('SELECT company_id FROM assets WHERE id = ?').get(assetId) as { company_id: string | null } | undefined;
  if (c && c.company_id !== rack.company_id) throw ApiError.badRequest('Validation failed', { units: 'The asset belongs to another company' });
}

const racks: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/companies/:cid/racks', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const rows = all<RackRow>(db, 'SELECT * FROM racks WHERE archived_at IS NULL AND company_id = ? ORDER BY name COLLATE NOCASE', company.id);
    return { items: rows.map((r) => present(db, r, false)) };
  });

  app.get('/api/global/racks', async () => {
    const rows = all<RackRow>(db, 'SELECT * FROM racks WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE');
    return { items: rows.map((r) => present(db, r, true)) };
  });

  app.post('/api/companies/:cid/racks', async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
    const body = parse(rackSchema, req.body);
    const id = newId('rack');
    const now = nowIso();
    const row: RackRow = { id, company_id: company.id, name: body.name, height: body.height, start: body.start, role: body.role, description: body.description, serial: body.serial, asset_tag: body.assetTag, width: body.width, max_watts: body.maxWatts, descending: body.descending ? 1 : 0, created_at: now, updated_at: now, created_by: req.user!.id };
    tx(db, () => {
      db.prepare('INSERT INTO racks (id, company_id, name, height, start, role, description, serial, asset_tag, width, max_watts, descending, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.height, row.start, row.role, row.description, row.serial, row.asset_tag, row.width, row.max_watts, row.descending, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, record: { type: 'rack', id }, companyId: company.id });
    });
    return reply.code(201).send(present(db, row, false));
  });

  app.get('/api/racks/:id', async (req) => {
    const row = load(db, params(req).id);
    const out = present(db, row, true);
    const names: Record<string, string | null> = {};
    for (const u of units(db, row.id)) if (u.asset_id) names[String(u.unit)] = assetName(db, u.asset_id);
    return { ...out, assetNames: names };
  });

  app.put('/api/racks/:id', async (req) => {
    const body = parse(rackUpdate, req.body);
    const row = load(db, params(req).id);
    const next: RackRow = { ...row, name: body.name ?? row.name, height: body.height ?? row.height, start: body.start ?? row.start, role: body.role ?? row.role, description: body.description ?? row.description, serial: body.serial ?? row.serial, asset_tag: body.assetTag ?? row.asset_tag,
      width: body.width ?? row.width, max_watts: body.maxWatts ?? row.max_watts, descending: body.descending === undefined ? row.descending : body.descending ? 1 : 0, updated_at: nowIso() };
    const top = next.start + next.height - 1;
    tx(db, () => {
      db.prepare('UPDATE racks SET name = ?, height = ?, start = ?, role = ?, description = ?, serial = ?, asset_tag = ?, width = ?, max_watts = ?, descending = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.height, next.start, next.role, next.description, next.serial, next.asset_tag, next.width, next.max_watts, next.descending, next.updated_at, next.id);
      // Units that fall outside the resized rack are emptied.
      db.prepare('DELETE FROM rack_units WHERE rack_id = ? AND (unit < ? OR unit > ?)').run(row.id, next.start, top);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'rack', id: next.id }, companyId: next.company_id });
    });
    return present(db, next, true);
  });

  app.delete('/api/racks/:id', async (req) => {
    const row = load(db, params(req).id);
    tx(db, () => {
      db.prepare('DELETE FROM racks WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'rack', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'rack', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /* Replaces the whole unit map: keys are unit numbers, values an assetId or a reservation label. */
  app.put('/api/racks/:id/units', async (req) => {
    const body = parse(unitsSchema, req.body);
    const row = load(db, params(req).id);
    const top = row.start + row.height - 1;
    const next: UnitRow[] = [];
    for (const [key, value] of Object.entries(body.units)) {
      const unit = Number(key);
      if (!Number.isInteger(unit) || unit < row.start || unit > top) {
        throw ApiError.badRequest('Validation failed', { units: `Unit ${key} is outside ${row.start}-${top}` });
      }
      if (!!value.assetId === !!value.label) {
        throw ApiError.badRequest('Validation failed', { units: `Unit ${key} needs either an assetId or a label` });
      }
      requireAsset(db, value.assetId ?? null);
      if (value.assetId) {
        sameCompany(db, row, value.assetId);
        const other = db.prepare('SELECT rack_id FROM rack_units WHERE asset_id = ? AND rack_id <> ?').get(value.assetId, row.id) as { rack_id: string } | undefined;
        if (other) throw conflict('This asset is already mounted in another rack');
      }
      next.push({ unit, asset_id: value.assetId ?? null, label: value.label ?? null, watts: value.watts ?? 0 });
    }
    tx(db, () => {
      db.prepare('DELETE FROM rack_units WHERE rack_id = ?').run(row.id);
      const ins = db.prepare('INSERT INTO rack_units (rack_id, unit, asset_id, label, watts) VALUES (?, ?, ?, ?, ?)');
      for (const u of next) ins.run(row.id, u.unit, u.asset_id, u.label, u.watts);
      db.prepare('UPDATE racks SET updated_at = ? WHERE id = ?').run(nowIso(), row.id);
      log(db, req, { action: 'updated units of', title: row.name, record: { type: 'rack', id: row.id }, companyId: row.company_id });
    });
    return present(db, load(db, row.id), true);
  });
};

export default racks;
