/* The subnets of Azure's virtual networks as networks, with the machines in them. The virtual network is the site; there are no VLANs.
   Atlas documents IPv4 only, so IPv6 ranges are left out. */
import type { DB } from '../../db.js';
import { contains, ipAddress, parseCidr } from '../../slices/cidr.js';
import { syncNetworks, type Net, type NetAddress } from '../network-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { ConnectError } from '../types.js';
import { text, type Row } from './assets.js';
import { list, low, nameOf, subId, subscriptions } from './azure.js';

const NET = '2024-05-01';

function subnets(vnet: Row, sourceId: string, nics: Row[]): Net[] {
  const p = (vnet.properties ?? {}) as Row, dns = (p.dhcpOptions?.dnsServers ?? []) as string[], out: Net[] = [];
  for (const s of (p.subnets ?? []) as Row[]) {
    const q = (s.properties ?? {}) as Row, ranges = [...new Set([...((q.addressPrefixes ?? []) as string[]), text(q.addressPrefix)])].filter((c) => parseCidr(c));
    const inside = nics.flatMap((n) => ((n.properties?.ipConfigurations ?? []) as Row[]).filter((c) => low(c.properties?.subnet?.id) === low(s.id)).map((c): NetAddress => {
      const vm = text(n.properties?.virtualMachine?.id); return { address: text(c.properties?.privateIPAddress), name: vm ? nameOf(vm) : text(n.name), status: 'Active', mac: low(n.properties?.macAddress).replace(/-/g, ':'), device: vm ? low(vm) : undefined };
    }));
    for (const cidr of ranges) {
      const r = parseCidr(cidr)!, ip = (n: number) => ipAddress(r.network + n);
      out.push({ id: `${low(vnet.id)}:${low(s.name)}${ranges.length > 1 ? `:${cidr}` : ''}`, sourceId, name: text(s.name), cidr,
        // Azure keeps the first four addresses and the last one of every subnet; the second is the gateway.
        details: { from: 'Azure', site: text(vnet.name), url: '', gateway: ip(1), dhcp: 'Azure gives out addresses', dns: dns.join(', ') || 'From Azure', reserved: [`${ip(1)} to ${ip(3)} (Azure)`] },
        addresses: [{ address: ip(1), name: 'Gateway', status: 'Active', mac: '' }, ...inside.filter((a) => { const at = parseCidr(`${a.address}/32`); return at && contains(r, at); })] });
    }
  }
  return out;
}

export async function syncAzureNetworks(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), found: Net[] = [], notes: string[] = [], unread = new Set<string>();
  for (const s of await subscriptions(ctx)) {
    try {
      const vnets = await list(ctx, `${s.id}/providers/Microsoft.Network/virtualNetworks`, NET); if (!vnets.length) continue;
      const nics = await list(ctx, `${s.id}/providers/Microsoft.Network/networkInterfaces`, NET);
      for (const v of vnets) found.push(...subnets(v, subId(s), nics));
    } catch (e) {
      if (!(e instanceof ConnectError)) throw e;
      unread.add(subId(s)); notes.push(`networks of ${text(s.displayName) || subId(s)} unavailable (${e.message})`);
    }
  }
  found.sort((a, b) => a.id.localeCompare(b.id));
  const res = await syncNetworks(db, row, 'Azure', found, (l) => unread.has(l.source_id));
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}
