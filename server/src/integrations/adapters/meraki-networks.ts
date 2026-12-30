/* The subnets of Meraki security appliances: VLANs, the single LAN of a site without VLANs, and static routes to what is
   behind another router. With them the gateway, the Meraki devices and the DHCP reservations in each. */
import { parseCidr } from '../../slices/cidr.js';
import type { DB } from '../../db.js';
import type { Net, NetAddress } from '../network-sync.js';
import { syncNetworks } from '../network-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { ConnectError, type ConnectContext } from '../types.js';
import { text, type Row } from './assets.js';
import { get, list } from './meraki.js';

const AT_ONCE = 4; // Meraki allows ten questions a second for each organization
const WIDEST_ROUTE = 16; // "10.0.0.0/8" is a direction, not a network
const DNS: Record<string, string> = { upstream_dns: 'From the internet provider', google_dns: 'Google', opendns: 'OpenDNS' };
const lines = (v: unknown): string => (Array.isArray(v) ? v.map(text) : text(v).split(/\s*[\n,]\s*/)).filter(Boolean).join(', ');

function dhcpOf(v: Row): string {
  const how = text(v.dhcpHandling);
  if (/^run/i.test(how)) return `Meraki gives out addresses${text(v.dhcpLeaseTime) ? `, for ${text(v.dhcpLeaseTime)}` : ''}`;
  if (/^relay/i.test(how)) return `Passed on to ${lines(v.dhcpRelayServerIps) || 'another server'}`;
  return how ? 'Not from Meraki' : '';
}
const reservations = (v: Row): NetAddress[] => Object.entries((v.fixedIpAssignments ?? {}) as Record<string, Row>).map(([mac, a]) => ({ address: text(a.ip), name: text(a.name), status: 'Reserved', mac }));

/** An answer that says "not here" (400) is null; anything else goes wrong for the whole site. */
const ask = (ctx: ConnectContext, path: string) => get(ctx, path).catch((e: unknown) => { if (e instanceof ConnectError && e.status === 400) return null; throw e; });

async function siteNets(ctx: ConnectContext, net: Row, sourceId: string, devices: Row[]): Promise<Net[]> {
  const base = `/networks/${encodeURIComponent(String(net.id))}/appliance`, site = text(net.name) || String(net.id), out: Net[] = [];
  const [vlans, routes] = await Promise.all([ask(ctx, `${base}/vlans`), ask(ctx, `${base}/staticRoutes`)]), lan = vlans ? null : ((await ask(ctx, `${base}/singleLan`)) as Row | null);
  const box = devices.filter((d) => d.productType === 'appliance'), add = (id: string, name: string, v: Row, gateway: string, more: Partial<Net> = {}, own = true) => {
    if (!parseCidr(text(v.subnet))) return;
    const ranges = ((v.reservedIpRanges ?? []) as Row[]).map((r) => `${text(r.start)} to ${text(r.end)}${text(r.comment) ? ` (${text(r.comment)})` : ''}`);
    out.push({ id: `${net.id}:${id}`, sourceId, name, cidr: text(v.subnet), ...more,
      details: { from: 'Meraki', site, url: /^https:/.test(text(net.url)) ? text(net.url) : '', gateway, dhcp: dhcpOf(v), dns: DNS[text(v.dnsNameservers)] ?? (lines(v.dnsCustomNameservers) || lines(v.dnsNameservers)), reserved: ranges },
      // A spare appliance shares the gateway, so with two of them it belongs to neither.
      addresses: [...(own && gateway ? [{ address: gateway, name: 'Gateway', status: 'Active' as const, mac: '', device: box.length === 1 ? String(box[0]!.serial) : undefined }] : []),
        ...devices.filter((d) => text(d.lanIp)).map((d): NetAddress => ({ address: text(d.lanIp), name: text(d.name) || text(d.model), status: 'Active', mac: text(d.mac), device: String(d.serial) })), ...reservations(v)] });
  };
  for (const v of (vlans ?? []) as Row[]) add(`vlan:${v.id}`, text(v.name) || `VLAN ${v.id}`, v, text(v.applianceIp), { vlan: { tag: Number(v.id), name: text(v.name) || `VLAN ${v.id}` } });
  if (lan) add('lan', 'LAN', lan, text(lan.applianceIp));
  for (const r of (routes ?? []) as Row[]) if (r.enabled !== false && (parseCidr(text(r.subnet))?.bits ?? 0) >= WIDEST_ROUTE) add(`route:${r.id}`, text(r.name) || text(r.subnet), r, text(r.gatewayIp), {}, false);
  return out;
}

export async function syncMerakiNetworks(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), orgs = await list(ctx, '/organizations', 'id'), single = orgs.length === 1, found: Net[] = [], notes: string[] = [], read = new Set<string>(), unread = new Set<string>();
  let refused: ConnectError | null = null;
  for (const org of orgs) {
    let nets: Row[], devices: Row[];
    try { [nets, devices] = await Promise.all([list(ctx, `/organizations/${org.id}/networks`, 'id'), list(ctx, `/organizations/${org.id}/devices`, 'serial')]); } catch (e) {
      if (!(e instanceof ConnectError) || (e.status !== 403 && e.status !== 404)) throw e;
      refused = e; notes.push(`${text(org.name) || org.id} was left out (${e.message})`); continue;
    }
    for (const x of [org, ...nets]) read.add(String(x.id));
    const sites = nets.filter((n) => ((n.productTypes ?? []) as string[]).includes('appliance'));
    for (let i = 0; i < sites.length; i += AT_ONCE) await Promise.all(sites.slice(i, i + AT_ONCE).map(async (n) => {
      try { found.push(...(await siteNets(ctx, n, String(single ? n.id : org.id), devices.filter((d) => String(d.networkId) === String(n.id))))); } catch (e) {
        if (!(e instanceof ConnectError)) throw e;
        unread.add(String(n.id)); notes.push(`networks of ${text(n.name) || n.id} unavailable (${e.message})`);
      }
    }));
  }
  if (refused && !read.size) throw refused;
  found.sort((a, b) => a.id.localeCompare(b.id));
  const res = syncNetworks(db, row, 'Meraki', found, (l) => l.source_id !== '' && !read.has(l.source_id) && !!refused || unread.has(l.external_id.split(':')[0]!));
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}
