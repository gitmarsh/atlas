/* IPAM (slice C): networks (IPv4 CIDR blocks), their subnets, and VLANs per company.
   utilization / assigned / firstFree come from src/slices/cidr.ts: assigned = manually tracked addresses
   plus every address of each subnet; firstFree is the next address after those. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
import { ApiError, parse } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { contains, firstFree, ipAddress, parseCidr, utilization, type CidrInfo } from '../slices/cidr.js';
import { companyName, creatorName, log, meta, requireCompany, params, query } from '../slices/shared.js';

interface NetworkRow {
  id: string;
  company_id: string;
  name: string;
  cidr: string;
  description: string;
  vlan: string;
  notes: string;
  assigned: number;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}
interface SubnetRow { id: string; network_id: string; cidr: string; name: string; description: string; created_at: string; created_by: string | null }
interface VlanRow { id: string; company_id: string; name: string; tag: number; description: string; notes: string; created_at: string; updated_at: string; created_by: string | null }

const nameSchema = z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters');
const cidrSchema = z.string().trim().min(1, 'CIDR is required').max(64)
  .refine((v) => parseCidr(v) !== null, 'Enter an IPv4 CIDR range like 192.168.1.0/24');
const notesSchema = z.string().trim().max(5000, 'Keep it under 5000 characters').default('');

const networkCreate = z.object({
  cidr: cidrSchema,
  name: nameSchema,
  description: notesSchema,
  vlan: z.string().trim().max(50, 'Keep it under 50 characters').default(''),
  notes: notesSchema,
  assigned: z.number().int().min(0).max(4294967295).default(0),
});
const networkUpdate = networkCreate.partial();
const subnetCreate = z.object({
  cidr: cidrSchema,
  name: z.string().trim().max(200, 'Keep it under 200 characters').default(''),
  description: notesSchema,
});
const vlanCreate = z.object({
  name: nameSchema,
  tag: z.number().int().min(1, 'VLAN tags run from 1 to 4094').max(4094, 'VLAN tags run from 1 to 4094'),
  description: notesSchema,
  notes: notesSchema,
});
const vlanUpdate = vlanCreate.partial();

function subnets(db: RequestContext['db'], networkId: string): SubnetRow[] {
  return all<SubnetRow>(db, 'SELECT * FROM network_subnets WHERE network_id = ? ORDER BY cidr', networkId);
}

function present(db: RequestContext['db'], r: NetworkRow, withCompany: boolean) {
  const info = parseCidr(r.cidr) as CidrInfo;
  const subs = subnets(db, r.id);
  const subnetAssigned = subs.reduce((n, s) => n + (parseCidr(s.cidr)?.total ?? 0), 0);
  const assigned = Math.min(r.assigned + subnetAssigned, info.total);
  const available = Math.max(0, info.usable - assigned);
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    cidr: r.cidr,
    description: r.description,
    vlan: r.vlan,
    notes: r.notes,
    tracked: r.assigned,
    assigned,
    available,
    utilization: utilization(assigned, info.usable),
    firstFree: firstFree(info, assigned),
    mask: info.mask,
    wildcard: info.wildcard,
    maskBits: info.bits,
    usable: info.usable,
    subnets: subs.length,
    ...(withCompany ? { companyName: companyName(db, r.company_id) } : {}),
    ...meta(r, creatorName(db, r.created_by)),
  };
}

function presentSubnet(s: SubnetRow, createdBy: string | null) {
  return { id: s.id, network: s.network_id, cidr: s.cidr, name: s.name, description: s.description, created: s.created_at, createdBy };
}

function presentVlan(db: RequestContext['db'], v: VlanRow, withCompany: boolean) {
  return {
    id: v.id,
    company: v.company_id,
    name: v.name,
    tag: v.tag,
    description: v.description,
    notes: v.notes,
    ...(withCompany ? { companyName: companyName(db, v.company_id) } : {}),
    ...meta(v, creatorName(db, v.created_by)),
  };
}

function load(db: RequestContext['db'], id: string): NetworkRow {
  const row = db.prepare('SELECT * FROM networks WHERE id = ?').get(id) as NetworkRow | undefined;
  if (!row) throw ApiError.notFound('Network');
  return row;
}
function loadVlan(db: RequestContext['db'], id: string): VlanRow {
  const row = db.prepare('SELECT * FROM vlans WHERE id = ?').get(id) as VlanRow | undefined;
  if (!row) throw ApiError.notFound('VLAN');
  return row;
}

/** Networks and subnets are stored with host bits masked off ("192.168.1.5/24" -> "192.168.1.0/24"). */
function normalise(cidr: string): string {
  const info = parseCidr(cidr)!;
  return `${ipAddress(info.network)}/${info.bits}`;
}

function badCidr(field: string, message: string): ApiError {
  return ApiError.badRequest('Validation failed', { [field]: message });
}

const ipam: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  /* ---- networks ---- */

  app.get('/api/companies/:cid/networks', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const rows = all<NetworkRow>(db, 'SELECT * FROM networks WHERE company_id = ? ORDER BY cidr', company.id);
    return { items: rows.map((r) => present(db, r, false)) };
  });

  app.get('/api/global/networks', async () => {
    const rows = all<NetworkRow>(db, 'SELECT * FROM networks ORDER BY cidr');
    return { items: rows.map((r) => present(db, r, true)) };
  });

  app.post('/api/companies/:cid/networks', async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
    const body = parse(networkCreate, req.body);
    const id = newId('net');
    const now = nowIso();
    const row: NetworkRow = {
      id,
      company_id: company.id,
      name: body.name,
      cidr: normalise(body.cidr),
      description: body.description,
      vlan: body.vlan,
      notes: body.notes,
      assigned: body.assigned,
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    tx(db, () => {
      db.prepare('INSERT INTO networks (id, company_id, name, cidr, description, vlan, notes, assigned, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.cidr, row.description, row.vlan, row.notes, row.assigned, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, record: { type: 'network', id }, companyId: company.id });
    });
    return reply.code(201).send(present(db, row, false));
  });


  app.get('/api/networks/:id', async (req) => {
    const row = load(db, params(req).id);
    const subs = subnets(db, row.id);
    return {
      ...present(db, row, true),
      subnetItems: subs.map((s) => presentSubnet(s, creatorName(db, s.created_by))),
    };
  });

  app.put('/api/networks/:id', async (req) => {
    const body = parse(networkUpdate, req.body);
    const row = load(db, params(req).id);
    if (body.cidr !== undefined && normalise(body.cidr) !== row.cidr) {
      const next = parseCidr(body.cidr)!;
      for (const s of subnets(db, row.id)) {
        const inner = parseCidr(s.cidr)!;
        if (!contains(next, inner)) throw badCidr('cidr', `Subnet ${s.cidr} lies outside the new range; move or delete it first`);
      }
    }
    const next: NetworkRow = {
      ...row,
      name: body.name ?? row.name,
      cidr: body.cidr !== undefined ? normalise(body.cidr) : row.cidr,
      description: body.description ?? row.description,
      vlan: body.vlan ?? row.vlan,
      notes: body.notes ?? row.notes,
      assigned: body.assigned ?? row.assigned,
      updated_at: nowIso(),
    };
    tx(db, () => {
      db.prepare('UPDATE networks SET name = ?, cidr = ?, description = ?, vlan = ?, notes = ?, assigned = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.cidr, next.description, next.vlan, next.notes, next.assigned, next.updated_at, next.id);
      log(db, req, { action: 'updated', title: next.name, companyId: next.company_id });
    });
    return present(db, next, true);
  });

  app.delete('/api/networks/:id', async (req) => {
    const row = load(db, params(req).id);
    tx(db, () => {
      db.prepare('DELETE FROM network_subnets WHERE network_id = ?').run(row.id);
      db.prepare('DELETE FROM networks WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'network', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'network', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /* ---- subnets ---- */

  app.get('/api/networks/:id/subnets', async (req) => {
    const row = load(db, params(req).id);
    return { items: subnets(db, row.id).map((s) => presentSubnet(s, creatorName(db, s.created_by))) };
  });

  app.post('/api/networks/:id/subnets', async (req, reply) => {
    const row = load(db, params(req).id);
    const body = parse(subnetCreate, req.body);
    const parent = parseCidr(row.cidr)!;
    const inner = parseCidr(body.cidr)!;
    if (!contains(parent, inner)) throw badCidr('cidr', 'The subnet must lie inside the parent network');
    const id = newId('sn');
    const sub: SubnetRow = { id, network_id: row.id, cidr: normalise(body.cidr), name: body.name, description: body.description, created_at: nowIso(), created_by: req.user!.id };
    tx(db, () => {
      db.prepare('INSERT INTO network_subnets (id, network_id, cidr, name, description, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(sub.id, sub.network_id, sub.cidr, sub.name, sub.description, sub.created_at, sub.created_by);
      db.prepare('UPDATE networks SET updated_at = ? WHERE id = ?').run(sub.created_at, row.id);
      log(db, req, { action: 'added a subnet to', title: row.name, record: { type: 'network', id: row.id }, companyId: row.company_id });
    });
    return reply.code(201).send(presentSubnet(sub, req.user!.name));
  });

  app.delete('/api/networks/:id/subnets/:sid', async (req) => {
    const row = load(db, params(req).id);
    const sub = db.prepare('SELECT * FROM network_subnets WHERE id = ? AND network_id = ?').get(params(req).sid, row.id) as SubnetRow | undefined;
    if (!sub) throw ApiError.notFound('Subnet');
    tx(db, () => {
      db.prepare('DELETE FROM network_subnets WHERE id = ?').run(sub.id);
      db.prepare('UPDATE networks SET updated_at = ? WHERE id = ?').run(nowIso(), row.id);
      log(db, req, { action: 'removed a subnet from', title: row.name, record: { type: 'network', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /* ---- VLANs ---- */

  app.get('/api/companies/:cid/vlans', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const rows = all<VlanRow>(db, 'SELECT * FROM vlans WHERE company_id = ? ORDER BY tag', company.id);
    return { items: rows.map((v) => presentVlan(db, v, false)) };
  });

  app.post('/api/companies/:cid/vlans', async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
    const body = parse(vlanCreate, req.body);
    if (db.prepare('SELECT 1 FROM vlans WHERE company_id = ? AND tag = ?').get(company.id, body.tag)) {
      throw ApiError.badRequest('Validation failed', { tag: `VLAN ${body.tag} already exists for this company` });
    }
    const id = newId('vlan');
    const now = nowIso();
    const row: VlanRow = { id, company_id: company.id, name: body.name, tag: body.tag, description: body.description, notes: body.notes, created_at: now, updated_at: now, created_by: req.user!.id };
    tx(db, () => {
      db.prepare('INSERT INTO vlans (id, company_id, name, tag, description, notes, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.tag, row.description, row.notes, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, companyId: company.id });
    });
    return reply.code(201).send(presentVlan(db, row, false));
  });

  app.get('/api/vlans/:id', async (req) => presentVlan(db, loadVlan(db, params(req).id), true));

  app.put('/api/vlans/:id', async (req) => {
    const body = parse(vlanUpdate, req.body);
    const row = loadVlan(db, params(req).id);
    const tag = body.tag ?? row.tag;
    if (db.prepare('SELECT 1 FROM vlans WHERE company_id = ? AND tag = ? AND id <> ?').get(row.company_id, tag, row.id)) {
      throw ApiError.badRequest('Validation failed', { tag: `VLAN ${tag} already exists for this company` });
    }
    const next: VlanRow = { ...row, name: body.name ?? row.name, tag, description: body.description ?? row.description, notes: body.notes ?? row.notes, updated_at: nowIso() };
    tx(db, () => {
      db.prepare('UPDATE vlans SET name = ?, tag = ?, description = ?, notes = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.tag, next.description, next.notes, next.updated_at, next.id);
      log(db, req, { action: 'updated', title: next.name, companyId: next.company_id });
    });
    return presentVlan(db, next, true);
  });

  app.delete('/api/vlans/:id', async (req) => {
    const row = loadVlan(db, params(req).id);
    tx(db, () => {
      db.prepare('DELETE FROM vlans WHERE id = ?').run(row.id);
      log(db, req, { action: 'deleted', title: row.name, companyId: row.company_id });
    });
    return { ok: true };
  });
};

export default ipam;
