/* IPAM (slice C): networks (IPv4 CIDR blocks) that can sit inside one another, their addresses, VLANs and VLAN zones.
   The figures come from src/slices/networks.ts. A "subnet" is a network with a parent. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one, run } from '../db.js';
import { ApiError, parse } from '../http.js';
import { mapSeq } from '../lib/seq.js';
import { removeRecordMeta } from '../records.js';
import { contains, ipAddress, ipNumber, parseCidr } from '../slices/cidr.js';
import { addressJson, byAddress, maskedCidr, networkJson, type AddressRow, type NetworkRow } from '../slices/networks.js';
import { companyName, conflict, creatorName, log, meta, requireCompany, params } from '../slices/shared.js';

interface VlanRow { id: string; company_id: string; name: string; tag: number; description: string; notes: string; zone_id: string | null; created_at: string; updated_at: string; created_by: string | null }
interface ZoneRow { id: string; company_id: string; name: string; description: string; first: number; last: number; created_at: string; updated_at: string; created_by: string | null }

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
  parentId: z.string().nullable().default(null),
  status: z.string().trim().max(200).default(''),
  role: z.string().trim().max(200).default(''),
});
const networkUpdate = networkCreate.partial();
const addressSchema = z.object({
  address: z.string().trim().refine((v) => ipNumber(v) !== null, 'Enter an IPv4 address like 192.168.1.10'),
  name: z.string().trim().max(200).default(''),
  status: z.string().trim().max(200).default(''),
  mac: z.string().trim().max(50).default(''),
  notes: notesSchema,
  assetId: z.string().nullable().default(null),
});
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
  zoneId: z.string().nullable().default(null),
});
const vlanUpdate = vlanCreate.partial();
const tagNumber = z.number().int().min(1, 'VLAN IDs run from 1 to 4094').max(4094, 'VLAN IDs run from 1 to 4094');
const zoneSchema = z.object({ name: nameSchema, description: notesSchema, first: tagNumber, last: tagNumber });

async function present(db: RequestContext['db'], r: NetworkRow, withCompany: boolean, named?: Map<string, number[]>) {
  return { ...await networkJson(db, r, named), ...(withCompany ? { companyName: await companyName(db, r.company_id) } : {}), ...meta(r, await creatorName(db, r.created_by)) };
}
/** A subnet as the endpoints under its parent show it. */
async function presentSubnet(db: RequestContext['db'], s: NetworkRow) {
  return { id: s.id, network: s.parent_id, cidr: s.cidr, name: s.name, description: s.description, created: s.created_at, createdBy: await creatorName(db, s.created_by) };
}
const childrenOf = async (db: RequestContext['db'], id: string) => (await all<NetworkRow>(db, 'SELECT * FROM networks WHERE parent_id = ?', id)).sort(byAddress);

async function presentVlan(db: RequestContext['db'], v: VlanRow, withCompany: boolean) {
  return {
    id: v.id,
    company: v.company_id,
    name: v.name,
    tag: v.tag,
    description: v.description,
    notes: v.notes,
    zone: v.zone_id,
    ...(withCompany ? { companyName: await companyName(db, v.company_id) } : {}),
    ...meta(v, await creatorName(db, v.created_by)),
  };
}

async function load(db: RequestContext['db'], id: string): Promise<NetworkRow> {
  const row = await db.prepare('SELECT * FROM networks WHERE id = ?').get(id) as NetworkRow | undefined;
  if (!row) throw ApiError.notFound('Network');
  return row;
}
async function loadVlan(db: RequestContext['db'], id: string): Promise<VlanRow> {
  const row = await db.prepare('SELECT * FROM vlans WHERE id = ?').get(id) as VlanRow | undefined;
  if (!row) throw ApiError.notFound('VLAN');
  return row;
}

function badCidr(field: string, message: string): ApiError {
  return ApiError.badRequest('Validation failed', { [field]: message });
}

const ipam: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  /* ---- networks ---- */

  app.get('/api/companies/:cid/networks', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const rows = await all<NetworkRow>(db, 'SELECT * FROM networks WHERE archived_at IS NULL AND company_id = ? ORDER BY cidr', company.id), named = new Map<string, number[]>();
    return { items: await mapSeq(rows, (r) => present(db, r, false, named)) };
  });

  app.get('/api/global/networks', async () => {
    const rows = await all<NetworkRow>(db, 'SELECT * FROM networks WHERE archived_at IS NULL ORDER BY cidr'), named = new Map<string, number[]>();
    return { items: await mapSeq(rows, (r) => present(db, r, true, named)) };
  });

  /** The parent has to belong to the same client and contain the range; being strictly larger, it rules out circles. */
  const checkParent = async (companyId: string, cidr: string, parentId: string | null): Promise<void> => {
    if (!parentId) return;
    const p = await one<NetworkRow>(db, 'SELECT * FROM networks WHERE id = ? AND company_id = ?', parentId, companyId);
    if (!p) throw badCidr('parentId', 'Unknown parent network');
    const outer = parseCidr(p.cidr)!, inner = parseCidr(cidr)!;
    if (inner.bits <= outer.bits || !contains(outer, inner)) throw badCidr('cidr', `The subnet must lie inside the parent network ${p.cidr}`);
  };
  const create = async (req: Parameters<typeof log>[1], companyId: string, body: z.infer<typeof networkCreate>): Promise<NetworkRow> => {
    await checkParent(companyId, body.cidr, body.parentId);
    const now = nowIso();
    const row: NetworkRow = { id: newId('net'), company_id: companyId, name: body.name, cidr: maskedCidr(body.cidr), description: body.description, vlan: body.vlan, notes: body.notes, assigned: body.assigned,
      parent_id: body.parentId, status: body.status, role: body.role, created_at: now, updated_at: now, created_by: req.user!.id };
    await tx(db, async () => {
      await run(db, 'INSERT INTO networks (id, company_id, name, cidr, description, vlan, notes, assigned, parent_id, status, role, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        row.id, row.company_id, row.name, row.cidr, row.description, row.vlan, row.notes, row.assigned, row.parent_id, row.status, row.role, now, now, row.created_by);
      await log(db, req, { action: 'created', title: row.name, record: { type: 'network', id: row.id }, companyId });
    });
    return row;
  };
  /** Deletes a network and everything inside it. */
  const removeTree = async (id: string): Promise<void> => {
    for (const c of await childrenOf(db, id)) await removeTree(c.id);
    await run(db, 'DELETE FROM networks WHERE id = ?', id);
    await removeRecordMeta(db, 'network', id);
  };

  app.post('/api/companies/:cid/networks', async (req, reply) => {
    const company = await requireCompany(db, params(req).cid);
    return reply.code(201).send(await present(db, await create(req, company.id, parse(networkCreate, req.body)), false));
  });

  app.get('/api/networks/:id', async (req) => {
    const row = await load(db, params(req).id);
    return { ...await present(db, row, true), subnetItems: await mapSeq((await childrenOf(db, row.id)), (s) => presentSubnet(db, s)) };
  });

  app.put('/api/networks/:id', async (req) => tx(db, async () => {
    const body = parse(networkUpdate, req.body), row = await load(db, params(req).id);
    const next: NetworkRow = {
      ...row, name: body.name ?? row.name, cidr: body.cidr !== undefined ? maskedCidr(body.cidr) : row.cidr, description: body.description ?? row.description, vlan: body.vlan ?? row.vlan, notes: body.notes ?? row.notes,
      assigned: body.assigned ?? row.assigned, parent_id: body.parentId === undefined ? row.parent_id : body.parentId, status: body.status ?? row.status, role: body.role ?? row.role, updated_at: nowIso(),
    };
    if (next.cidr !== row.cidr) {
      const outer = parseCidr(next.cidr)!;
      for (const s of await childrenOf(db, row.id)) if (!contains(outer, parseCidr(s.cidr)!)) throw badCidr('cidr', `Subnet ${s.cidr} lies outside the new range; move or delete it first`);
      const lost = (await all<AddressRow>(db, 'SELECT * FROM ip_addresses WHERE network_id = ?', row.id)).find((a) => !contains(outer, parseCidr(`${a.address}/32`)!));
      if (lost) throw badCidr('cidr', `Address ${lost.address} lies outside the new range; delete it first`);
    }
    await checkParent(row.company_id, next.cidr, next.parent_id);
    await run(db, 'UPDATE networks SET name = ?, cidr = ?, description = ?, vlan = ?, notes = ?, assigned = ?, parent_id = ?, status = ?, role = ?, updated_at = ? WHERE id = ?',
      next.name, next.cidr, next.description, next.vlan, next.notes, next.assigned, next.parent_id, next.status, next.role, next.updated_at, next.id);
    await log(db, req, { action: 'updated', title: next.name, record: { type: 'network', id: next.id }, companyId: next.company_id });
    return await present(db, next, true);
  }));

  app.delete('/api/networks/:id', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    await removeTree(row.id);
    await log(db, req, { action: 'deleted', title: row.name, record: { type: 'network', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));

  /* ---- subnets, seen from their parent ---- */

  app.get('/api/networks/:id/subnets', async (req) => ({ items: await mapSeq((await childrenOf(db, (await load(db, params(req).id)).id)), (s) => presentSubnet(db, s)) }));

  app.post('/api/networks/:id/subnets', async (req, reply) => {
    const row = await load(db, params(req).id), body = parse(subnetCreate, req.body);
    return reply.code(201).send(await presentSubnet(db, await create(req, row.company_id, parse(networkCreate, { ...body, name: body.name || maskedCidr(body.cidr), parentId: row.id }))));
  });

  app.delete('/api/networks/:id/subnets/:sid', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id), sub = await one<NetworkRow>(db, 'SELECT * FROM networks WHERE id = ? AND parent_id = ?', params(req).sid, row.id);
    if (!sub) throw ApiError.notFound('Subnet');
    await removeTree(sub.id);
    await log(db, req, { action: 'removed a subnet from', title: row.name, record: { type: 'network', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));

  /* ---- addresses ---- */

  const loadAddress = async (id: string): Promise<AddressRow & { company_id: string }> => {
    const row = await one<AddressRow & { company_id: string }>(db, 'SELECT a.*, n.company_id FROM ip_addresses a JOIN networks n ON n.id = a.network_id WHERE a.id = ?', id);
    if (!row) throw ApiError.notFound('Address');
    return row;
  };
  /** The innermost network around the address, starting from `top`. */
  const home = async (top: NetworkRow, address: string): Promise<NetworkRow> => {
    const single = parseCidr(`${address}/32`)!;
    if (!contains(parseCidr(top.cidr)!, single)) throw badCidr('address', `${address} is not in ${top.cidr}`);
    const inner = (await childrenOf(db, top.id)).find((c) => contains(parseCidr(c.cidr)!, single));
    return inner ? await home(inner, address) : top;
  };
  const checkAddress = async (body: z.infer<typeof addressSchema>, net: NetworkRow, except = ''): Promise<number> => {
    const number = ipNumber(body.address)!;
    if (await one(db, 'SELECT id FROM ip_addresses WHERE network_id = ? AND number = ? AND id <> ?', net.id, number, except)) throw conflict(`${ipAddress(number)} is already listed in ${net.name}`);
    if (body.assetId && !await one(db, 'SELECT id FROM assets WHERE id = ? AND company_id = ?', body.assetId, net.company_id)) throw badCidr('assetId', 'This client has no such asset');
    return number;
  };

  app.post('/api/networks/:id/addresses', async (req, reply) => {
    const body = parse(addressSchema, req.body), net = await home(await load(db, params(req).id), body.address), number = await checkAddress(body, net), id = newId('ip'), now = nowIso();
    await tx(db, async () => {
      await run(db, 'INSERT INTO ip_addresses (id, network_id, address, number, name, status, mac, notes, asset_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, net.id, ipAddress(number), number, body.name, body.status, body.mac, body.notes, body.assetId, now, now);
      await log(db, req, { action: `added ${ipAddress(number)} to`, title: net.name, record: { type: 'network', id: net.id }, companyId: net.company_id });
    });
    return reply.code(201).send(addressJson(await loadAddress(id)));
  });

  app.put('/api/addresses/:id', async (req) => tx(db, async () => {
    const row = await loadAddress(params(req).id), body = parse(addressSchema, { ...addressJson(row), assetId: row.asset_id, ...(req.body as object) });
    const net = await home(await load(db, row.network_id), body.address), number = await checkAddress(body, net, row.id);
    await run(db, 'UPDATE ip_addresses SET network_id = ?, address = ?, number = ?, name = ?, status = ?, mac = ?, notes = ?, asset_id = ?, updated_at = ? WHERE id = ?', net.id, ipAddress(number), number, body.name, body.status, body.mac, body.notes, body.assetId, nowIso(), row.id);
    await log(db, req, { action: `updated ${ipAddress(number)} in`, title: net.name, record: { type: 'network', id: net.id }, companyId: net.company_id });
    return addressJson(await loadAddress(row.id));
  }));

  app.delete('/api/addresses/:id', async (req) => tx(db, async () => {
    const row = await loadAddress(params(req).id), net = await load(db, row.network_id);
    await run(db, 'DELETE FROM ip_addresses WHERE id = ?', row.id);
    await log(db, req, { action: `removed ${row.address} from`, title: net.name, record: { type: 'network', id: net.id }, companyId: net.company_id });
    return { ok: true };
  }));

  /* ---- VLANs ---- */

  /** The zone has to belong to the client and cover the ID. */
  const checkZone = async (companyId: string, tag: number, zoneId: string | null): Promise<void> => {
    if (!zoneId) return;
    const zn = await one<ZoneRow>(db, 'SELECT * FROM vlan_zones WHERE id = ? AND company_id = ?', zoneId, companyId);
    if (!zn) throw badCidr('zoneId', 'Unknown zone');
    if (tag < zn.first || tag > zn.last) throw badCidr('tag', `${zn.name} covers VLAN IDs ${zn.first} to ${zn.last}`);
  };

  app.get('/api/companies/:cid/vlans', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const rows = await all<VlanRow>(db, 'SELECT * FROM vlans WHERE company_id = ? ORDER BY tag', company.id);
    return { items: await mapSeq(rows, (v) => presentVlan(db, v, false)) };
  });

  app.post('/api/companies/:cid/vlans', async (req, reply) => {
    const company = await requireCompany(db, params(req).cid);
    const body = parse(vlanCreate, req.body);
    if (await db.prepare('SELECT 1 FROM vlans WHERE company_id = ? AND tag = ?').get(company.id, body.tag)) {
      throw ApiError.badRequest('Validation failed', { tag: `VLAN ${body.tag} already exists for this company` });
    }
    await checkZone(company.id, body.tag, body.zoneId);
    const id = newId('vlan');
    const now = nowIso();
    const row: VlanRow = { id, company_id: company.id, name: body.name, tag: body.tag, description: body.description, notes: body.notes, zone_id: body.zoneId, created_at: now, updated_at: now, created_by: req.user!.id };
    await tx(db, async () => {
      await db.prepare('INSERT INTO vlans (id, company_id, name, tag, description, notes, zone_id, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.tag, row.description, row.notes, row.zone_id, row.created_at, row.updated_at, row.created_by);
      await log(db, req, { action: 'created', title: row.name, companyId: company.id });
    });
    return reply.code(201).send(await presentVlan(db, row, false));
  });

  app.get('/api/vlans/:id', async (req) => presentVlan(db, await loadVlan(db, params(req).id), true));

  app.put('/api/vlans/:id', async (req) => tx(db, async () => {
    const body = parse(vlanUpdate, req.body);
    const row = await loadVlan(db, params(req).id);
    const tag = body.tag ?? row.tag;
    if (await db.prepare('SELECT 1 FROM vlans WHERE company_id = ? AND tag = ? AND id <> ?').get(row.company_id, tag, row.id)) {
      throw ApiError.badRequest('Validation failed', { tag: `VLAN ${tag} already exists for this company` });
    }
    const next: VlanRow = { ...row, name: body.name ?? row.name, tag, description: body.description ?? row.description, notes: body.notes ?? row.notes, zone_id: body.zoneId === undefined ? row.zone_id : body.zoneId, updated_at: nowIso() };
    await checkZone(next.company_id, next.tag, next.zone_id);
    await db.prepare('UPDATE vlans SET name = ?, tag = ?, description = ?, notes = ?, zone_id = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.tag, next.description, next.notes, next.zone_id, next.updated_at, next.id);
    await log(db, req, { action: 'updated', title: next.name, companyId: next.company_id });
    return await presentVlan(db, next, true);
  }));

  app.delete('/api/vlans/:id', async (req) => tx(db, async () => {
    const row = await loadVlan(db, params(req).id);
    await db.prepare('DELETE FROM vlans WHERE id = ?').run(row.id);
    await log(db, req, { action: 'deleted', title: row.name, companyId: row.company_id });
    return { ok: true };
  }));

  /* ---- VLAN zones ---- */

  const zoneJson = async (zn: ZoneRow) => ({ id: zn.id, company: zn.company_id, name: zn.name, description: zn.description, first: zn.first, last: zn.last, ...meta(zn, await creatorName(db, zn.created_by)) });
  const loadZone = async (id: string): Promise<ZoneRow> => {
    const row = await one<ZoneRow>(db, 'SELECT * FROM vlan_zones WHERE id = ?', id);
    if (!row) throw ApiError.notFound('VLAN zone');
    return row;
  };
  const checkRange = async (body: { first: number; last: number }, companyId: string, except = ''): Promise<void> => {
    if (body.last < body.first) throw badCidr('last', 'The last VLAN ID comes before the first');
    const other = await one<ZoneRow>(db, 'SELECT * FROM vlan_zones WHERE company_id = ? AND id <> ? AND first <= ? AND last >= ?', companyId, except, body.last, body.first);
    if (other) throw badCidr('first', `This overlaps ${other.name} (${other.first} to ${other.last})`);
  };

  app.get('/api/companies/:cid/vlan-zones', async (req) => ({ items: await mapSeq((await all<ZoneRow>(db, 'SELECT * FROM vlan_zones WHERE company_id = ? ORDER BY first', (await requireCompany(db, params(req).cid)).id)), zoneJson) }));

  app.post('/api/companies/:cid/vlan-zones', async (req, reply) => {
    const company = await requireCompany(db, params(req).cid), body = parse(zoneSchema, req.body), id = newId('zone'), now = nowIso();
    await checkRange(body, company.id);
    await tx(db, async () => {
      await run(db, 'INSERT INTO vlan_zones (id, company_id, name, description, first, last, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, company.id, body.name, body.description, body.first, body.last, now, now, req.user!.id);
      await log(db, req, { action: 'created', title: body.name, companyId: company.id });
    });
    return reply.code(201).send(await zoneJson(await loadZone(id)));
  });

  app.put('/api/vlan-zones/:id', async (req) => tx(db, async () => {
    const row = await loadZone(params(req).id), body = parse(zoneSchema, { ...row, ...(req.body as object) });
    await checkRange(body, row.company_id, row.id);
    const out = await one<VlanRow>(db, 'SELECT * FROM vlans WHERE zone_id = ? AND (tag < ? OR tag > ?)', row.id, body.first, body.last);
    if (out) throw badCidr('first', `VLAN ${out.tag} (${out.name}) is in this zone and would fall outside`);
    await run(db, 'UPDATE vlan_zones SET name = ?, description = ?, first = ?, last = ?, updated_at = ? WHERE id = ?', body.name, body.description, body.first, body.last, nowIso(), row.id);
    await log(db, req, { action: 'updated', title: body.name, companyId: row.company_id });
    return await zoneJson(await loadZone(row.id));
  }));

  app.delete('/api/vlan-zones/:id', async (req) => tx(db, async () => {
    const row = await loadZone(params(req).id);
    await run(db, 'DELETE FROM vlan_zones WHERE id = ?', row.id);
    await log(db, req, { action: 'deleted', title: row.name, companyId: row.company_id });
    return { ok: true };
  }));
};

export default ipam;
