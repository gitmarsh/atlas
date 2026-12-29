/* What a network looks like to the page and the API, with the figures worked out from its subnets and addresses. */
import { all, type DB } from '../db.js';
import { allocation, ipAddress, parseCidr, utilization, type CidrInfo } from './cidr.js';

export interface NetworkRow {
  id: string; company_id: string; name: string; cidr: string; description: string; vlan: string; notes: string; assigned: number;
  parent_id: string | null; status: string; role: string; created_at: string; updated_at: string; created_by: string | null;
}
export interface AddressRow { id: string; network_id: string; address: string; number: number; name: string; status: string; mac: string; notes: string; asset_id: string | null; created_at: string; updated_at: string }

export const addressJson = (a: AddressRow) => ({ id: a.id, network: a.network_id, address: a.address, name: a.name, status: a.status, mac: a.mac, notes: a.notes, asset: a.asset_id });
export const byAddress = (a: { cidr: string }, b: { cidr: string }) => { const x = parseCidr(a.cidr), y = parseCidr(b.cidr); return (x?.network ?? 0) - (y?.network ?? 0) || (x?.bits ?? 0) - (y?.bits ?? 0); };
export const rangeOf = (cidr: string) => { const i = parseCidr(cidr)!; return { from: i.network, to: i.network + i.total - 1 }; };

export function networkJson(db: DB, r: NetworkRow) {
  const info = parseCidr(r.cidr) as CidrInfo;
  const children = all<NetworkRow>(db, 'SELECT * FROM networks WHERE parent_id = ?', r.id).sort(byAddress);
  const addresses = all<AddressRow>(db, 'SELECT * FROM ip_addresses WHERE network_id = ? ORDER BY number', r.id);
  const { assigned, firstFree } = allocation(info, r.assigned, [...children.map((c) => rangeOf(c.cidr)), ...addresses.map((a) => ({ from: a.number, to: a.number }))]);
  return {
    id: r.id, company: r.company_id, name: r.name, cidr: r.cidr, description: r.description, vlan: r.vlan, notes: r.notes, parent: r.parent_id, status: r.status, role: r.role,
    tracked: r.assigned, assigned, available: Math.max(0, info.usable - assigned), utilization: utilization(assigned, info.usable), firstFree,
    mask: info.mask, wildcard: info.wildcard, maskBits: info.bits, usable: info.usable,
    subnets: children.length, subnetItems: children.map((c) => ({ id: c.id, cidr: c.cidr, name: c.name, description: c.description })), addresses: addresses.map(addressJson),
  };
}
export const maskedCidr = (cidr: string) => { const i = parseCidr(cidr)!; return `${ipAddress(i.network)}/${i.bits}`; };
