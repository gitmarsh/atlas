/* What a network looks like to the page and the API, with the figures worked out from its subnets and addresses. */
import { all, type DB } from '../db.js';
import { allocation, ipAddress, ipNumber, parseCidr, utilization, type CidrInfo } from './cidr.js';

export interface NetworkRow {
  id: string; company_id: string; name: string; cidr: string; description: string; vlan: string; notes: string; assigned: number;
  parent_id: string | null; status: string; role: string; created_at: string; updated_at: string; created_by: string | null;
  /** What a connection says about it (integrations/network-sync.ts), as JSON. */
  details?: string;
}
export interface AddressRow { id: string; network_id: string; address: string; number: number; name: string; status: string; mac: string; notes: string; asset_id: string | null; created_at: string; updated_at: string }

export const addressJson = (a: AddressRow) => ({ id: a.id, network: a.network_id, address: a.address, name: a.name, status: a.status, mac: a.mac, notes: a.notes, asset: a.asset_id });
export const byAddress = (a: { cidr: string }, b: { cidr: string }) => { const x = parseCidr(a.cidr), y = parseCidr(b.cidr); return (x?.network ?? 0) - (y?.network ?? 0) || (x?.bits ?? 0) - (y?.bits ?? 0); };
export const rangeOf = (cidr: string) => { const i = parseCidr(cidr)!; return { from: i.network, to: i.network + i.total - 1 }; };

/** The addresses that assets of this client name in their fields, like "192.168.1.5" or "https://10.0.0.1:443". */
async function namedByAssets(db: DB, companyId: string): Promise<number[]> {
  const values = await all<{ value: string }>(db, "SELECT f.value FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.company_id = ? AND a.archived_at IS NULL AND f.value ~ '[0-9][.][0-9].*[.][0-9].*[.][0-9]' AND f.value NOT ILIKE 'v1:%'", companyId);
  return values.flatMap((v) => v.value.match(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]|\/\d)/g) ?? []).map((a) => ipNumber(a)).filter((n): n is number => n !== null);
}

/** `named`: hand over one map for a whole list, so that the assets of a client are looked through once. */
export async function networkJson(db: DB, r: NetworkRow, named = new Map<string, number[]>()) {
  if (!named.has(r.company_id)) named.set(r.company_id, await namedByAssets(db, r.company_id));
  const info = parseCidr(r.cidr) as CidrInfo;
  const children = (await all<NetworkRow>(db, 'SELECT * FROM networks WHERE parent_id = ?', r.id)).sort(byAddress);
  const addresses = await all<AddressRow>(db, 'SELECT * FROM ip_addresses WHERE network_id = ? ORDER BY number', r.id);
  const { assigned, firstFree } = allocation(info, r.assigned, [...children.map((c) => rangeOf(c.cidr)), ...addresses.map((a) => ({ from: a.number, to: a.number }))], named.get(r.company_id)!);
  return {
    id: r.id, company: r.company_id, name: r.name, cidr: r.cidr, description: r.description, vlan: r.vlan, notes: r.notes, parent: r.parent_id, status: r.status, role: r.role, details: JSON.parse(r.details ?? '{}') as Record<string, unknown>,
    tracked: r.assigned, assigned, available: Math.max(0, info.usable - assigned), utilization: utilization(assigned, info.usable), firstFree,
    mask: info.mask, wildcard: info.wildcard, maskBits: info.bits, usable: info.usable,
    subnets: children.length, subnetItems: children.map((c) => ({ id: c.id, cidr: c.cidr, name: c.name, description: c.description })), addresses: addresses.map(addressJson),
  };
}
export const maskedCidr = (cidr: string) => { const i = parseCidr(cidr)!; return `${ipAddress(i.network)}/${i.bits}`; };
