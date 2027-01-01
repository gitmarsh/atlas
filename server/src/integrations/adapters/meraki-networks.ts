/* The subnets of Meraki security appliances: VLANs, the single LAN of a site without VLANs, and static routes to what is
   behind another router. With them the gateway, the Meraki devices and the DHCP reservations in each.
   An appliance in passthrough mode has no subnets of its own; there the switches know them. */
import { contains, parseCidr } from '../../slices/cidr.js';
import { maskedCidr } from '../../slices/networks.js';
import { all, type DB } from '../../db.js';
import type { Net, NetAddress } from '../network-sync.js';
import { syncNetworks } from '../network-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { ConnectError } from '../types.js';
import { text, type Row } from './assets.js';
import { get, inOrg, list, pool, redundancy, roles, type Meraki } from './meraki-api.js';

const AT_ONCE = 4, ORGS_AT_ONCE = 3;
const WIDEST_ROUTE = 16; // "10.0.0.0/8" is a direction, not a network
const SEEN_DAYS = 31; // the longest Meraki looks back
const LAYER2 = /^MS(22|42|120|125|130|220)\b/; // cannot route, so there is nothing to ask
const DNS: Record<string, string> = { upstream_dns: 'From the internet provider', google_dns: 'Google', opendns: 'OpenDNS' };
const lines = (v: unknown): string => (Array.isArray(v) ? v.map(text) : text(v).split(/\s*[\n,]\s*/)).filter(Boolean).join(', ');

function dhcpOf(v: Row): string {
  const how = text(v.dhcpHandling);
  if (/^run/i.test(how)) return `Meraki gives out addresses${text(v.dhcpLeaseTime) ? `, for ${text(v.dhcpLeaseTime)}` : ''}`;
  if (/^relay/i.test(how)) return `Passed on to ${lines(v.dhcpRelayServerIps) || 'another server'}`;
  return how ? 'Not from Meraki' : '';
}
const urlOf = (net: Row) => (/^https:/.test(text(net.url)) ? text(net.url) : '');
const itself = (devices: Row[]): NetAddress[] => devices.filter((d) => text(d.lanIp)).map((d) => ({ address: text(d.lanIp), name: text(d.name) || text(d.model), status: 'Active', mac: text(d.mac), device: String(d.serial) }));
const reservations = (v: Row): NetAddress[] => Object.entries((v.fixedIpAssignments ?? {}) as Record<string, Row>).map(([mac, a]) => ({ address: text(a.ip), name: text(a.name), status: 'Reserved', mac }));

/** An answer that says "not here" (400) is null; anything else goes wrong for the whole site. */
const ask = (ctx: Meraki, path: string, query?: Record<string, number>) => get(ctx, path, query).catch((e: unknown) => { if (e instanceof ConnectError && e.status === 400) return null; throw e; });

/** What one site has. `missing` says what could not be read of it. */
interface Site { nets: Net[]; missing: string[] }
/** `primary`: which of two appliances is in charge, by network; null when Meraki did not tell. */
async function siteNets(ctx: Meraki, net: Row, sourceId: string, devices: Row[], primary: Map<string, string> | null): Promise<Site> {
  const base = `/networks/${encodeURIComponent(String(net.id))}/appliance`, site = text(net.name) || String(net.id), out: Net[] = [];
  // Without an answer the subnets themselves tell, as long as there are some.
  const mode = await ask(ctx, `${base}/settings`).then((r) => text((r as Row | null)?.deploymentMode), (e: unknown) => { if (e instanceof ConnectError) return ''; throw e; });
  if (mode === 'passthrough') return await behind(ctx, net, sourceId, site, devices);
  const [vlans, routes] = await Promise.all([ask(ctx, `${base}/vlans`), ask(ctx, `${base}/staticRoutes`)]), lan = vlans ? null : ((await ask(ctx, `${base}/singleLan`)) as Row | null);
  if (!lan && !(vlans && (mode || (vlans as Row[]).length))) throw new ConnectError('Meraki does not tell how the appliance is set up');
  const box = devices.filter((d) => d.productType === 'appliance'), head = box.length === 1 ? String(box[0]!.serial) : primary && (primary.get(String(net.id)) ?? undefined), add = (id: string, name: string, v: Row, gateway: string, more: Partial<Net> = {}, own = true) => {
    if (!parseCidr(text(v.subnet))) return;
    const ranges = ((v.reservedIpRanges ?? []) as Row[]).map((r) => `${text(r.start)} to ${text(r.end)}${text(r.comment) ? ` (${text(r.comment)})` : ''}`);
    out.push({ id: `${net.id}:${id}`, sourceId, name, cidr: text(v.subnet), ...more,
      details: { from: 'Meraki', site, url: urlOf(net), gateway, dhcp: v.dhcp ?? dhcpOf(v), dns: DNS[text(v.dnsNameservers)] ?? (lines(v.dnsCustomNameservers) || lines(v.dnsNameservers)), reserved: ranges },
      // A spare appliance shares the gateway, so with two of them it belongs to the one in charge.
      addresses: [...(own && gateway ? [{ address: gateway, name: 'Gateway', status: 'Active' as const, mac: '', device: head }] : []),
        ...itself(devices), ...reservations(v)] });
  };
  for (const v of (vlans ?? []) as Row[]) add(`vlan:${v.id}`, text(v.name) || `VLAN ${v.id}`, v, text(v.applianceIp), { vlan: { tag: Number(v.id), name: text(v.name) || `VLAN ${v.id}` } });
  if (lan) add('lan', 'LAN', { ...lan, dhcp: dhcpOf(lan) || 'Unknown, Meraki does not tell' }, text(lan.applianceIp));
  for (const r of (routes ?? []) as Row[]) if (r.enabled !== false && (parseCidr(text(r.subnet))?.bits ?? 0) >= WIDEST_ROUTE) add(`route:${r.id}`, text(r.name) || text(r.subnet), r, text(r.gatewayIp), {}, false);
  return { nets: out, missing: [] };
}

/** The subnets behind an appliance in passthrough mode: what the switches route, where they saw a DHCP server, and what
    somebody entered for the VPN. A place that names no mask is left out; Atlas does not guess one. */
async function behind(ctx: Meraki, net: Row, sourceId: string, site: string, devices: Row[]): Promise<Site> {
  const base = `/networks/${encodeURIComponent(String(net.id))}`, missing: string[] = [], switches = devices.filter((d) => d.productType === 'switch'), routers = switches.filter((d) => !LAYER2.test(text(d.model)));
  const part = async (what: string, load: () => Promise<unknown>): Promise<Row[]> => { try { const r = await load(); return Array.isArray(r) ? r as Row[] : []; } catch (e) { if (!(e instanceof ConnectError)) throw e; missing.push(`${what}: ${e.message}`); return []; } };
  const stacks = routers.length > 1 ? await part('switch stacks', () => ask(ctx, `${base}/switch/stacks`)) : [], stacked = new Set(stacks.flatMap((s) => (s.serials ?? []) as string[]));
  const faces: Row[] = [], found = new Map<string, { name: string; tag: number; gateway: string; device?: string; dhcp: string[]; servers: NetAddress[] }>();
  await pool([...stacks.map((s) => ({ at: `${base}/switch/stacks/${encodeURIComponent(String(s.id))}`, device: '' })), ...routers.map((d) => String(d.serial)).filter((x) => !stacked.has(x)).map((x) => ({ at: `/devices/${encodeURIComponent(x)}/switch`, device: x }))], AT_ONCE, async ({ at, device }) => {
    faces.push(...(await part('switch routing', () => ask(ctx, `${at}/routing/interfaces`))).map((f) => ({ ...f, device })));
  });
  // A 400 counts as no answer here: without one the subnets known only from there would look gone.
  const seen = switches.length ? await part('DHCP servers seen by the switches', () => list(ctx, `${base}/switch/dhcp/v4/servers/seen`, { timespan: SEEN_DAYS * 86400 })) : [];
  const vpn = await part('VPN', async () => { const v = (await ask(ctx, `${base}/appliance/vpn/siteToSiteVpn`)) as Row | null; return v?.mode === 'none' ? [] : v?.subnets; });

  const at = (subnet: unknown, widest = 8) => {
    const c = parseCidr(text(subnet)); if (!c || c.bits < widest || c.bits > 30) return null;
    const cidr = maskedCidr(text(subnet)), n = found.get(cidr) ?? { name: '', tag: 0, gateway: '', dhcp: [], servers: [] }; found.set(cidr, n);
    return { n, inside: (ip: string) => { const a = parseCidr(`${ip}/32`); return a && contains(c, a) ? ip : ''; } };
  };
  for (const f of faces.sort((a, b) => String(a.interfaceId).localeCompare(String(b.interfaceId)))) {
    const s = f.mode === 'loopback' || f.mode === 'oob_management' ? null : at(f.subnet); if (!s) continue;
    // The switch leads out of the subnets it routes, except out of the one that leads to its own gateway.
    const own = text(f.interfaceIp), next = s.inside(text(f.defaultGateway));
    s.n.name ||= text(f.name); s.n.tag ||= Number(f.vlanId) || 0;
    if (!s.n.gateway) { s.n.gateway = next || own; if (!next) s.n.device = f.device || undefined; }
  }
  for (const d of seen) {
    const ip = (d.ipv4 ?? {}) as Row, s = d.isAllowed === false ? null : at(ip.subnet); if (!s) continue;
    const address = s.inside(text(ip.address).split('/')[0]!), who = text(d.device?.name) || text(ip.address).split('/')[0]!;
    s.n.tag ||= Number(d.vlan) || 0; s.n.gateway ||= s.inside(text(ip.gateway));
    if (who && !s.n.dhcp.includes(who)) s.n.dhcp.push(who);
    if (address) s.n.servers.push({ address, name: 'DHCP server', status: 'Active', mac: text(d.mac), device: text(d.device?.serial) || undefined });
  }
  for (const v of vpn) at(v.localSubnet, WIDEST_ROUTE);
  return { missing: [...new Set(missing)], nets: [...found].map(([cidr, n]) => {
    const name = n.name || (n.tag ? `VLAN ${n.tag}` : cidr);
    return { id: `${net.id}:switch:${cidr}`, sourceId, name, cidr, ...(n.tag ? { vlan: { tag: n.tag, name } } : {}),
      details: { from: 'Meraki', site, url: urlOf(net), gateway: n.gateway, dhcp: n.dhcp.length ? `Given out by ${n.dhcp.sort().join(' and ')}` : '', dns: '', reserved: [] },
      addresses: [...(n.gateway ? [{ address: n.gateway, name: 'Gateway', status: 'Active' as const, mac: '', device: n.device }] : []), ...itself(devices), ...n.servers] };
  }) };
}

/** Which appliance is in charge where there are two; null without an answer. */
async function primaries(ctx: Meraki, sites: Row[], devices: Row[]): Promise<Map<string, string> | null> {
  if (!sites.some((n) => devices.filter((d) => d.productType === 'appliance' && d.networkId === n.id).length > 1)) return new Map();
  try { return new Map((await redundancy(ctx)).flatMap((r) => { const first = roles(r)[0]; return first ? [[String(r.networkId), first] as const] : []; })); } catch (e) { if (!(e instanceof ConnectError)) throw e; return null; }
}

export async function syncMerakiNetworks(db: DB, row: IntegrationRow) {
  const base = contextFor(row), orgs = await list(base, '/organizations'), single = orgs.length === 1, found: Net[] = [], notes: string[] = [], read = new Set<string>(), unread = new Set<string>();
  const refused: ConnectError[] = [], here = new Set((await all<{ id: string }>(db, "SELECT external_id AS id FROM network_links WHERE integration_id = ? AND kind = 'network'", row.id)).map((l) => l.id));
  await pool(orgs, ORGS_AT_ONCE, async (org) => {
    const ctx = inOrg(base, org.id);
    let nets: Row[], devices: Row[];
    try { [nets, devices] = await Promise.all([list(ctx, `/organizations/${org.id}/networks`), list(ctx, `/organizations/${org.id}/devices`)]); } catch (e) {
      if (!(e instanceof ConnectError) || (e.status !== 403 && e.status !== 404)) throw e;
      refused.push(e); notes.push(`${text(org.name) || org.id} was left out (${e.message})`); return;
    }
    for (const x of [org, ...nets]) read.add(String(x.id));
    const sites = nets.filter((n) => ((n.productTypes ?? []) as string[]).includes('appliance')), primary = await primaries(ctx, sites, devices);
    await pool(sites, AT_ONCE, async (n) => {
      try {
        const got = await siteNets(ctx, n, String(single ? n.id : org.id), devices.filter((d) => String(d.networkId) === String(n.id)), primary);
        // A network described by several places would lose what the silent one said, so those that are here already stay as they are.
        found.push(...(got.missing.length ? got.nets.filter((x) => !here.has(x.id)) : got.nets));
        if (got.missing.length) { unread.add(String(n.id)); notes.push(`networks of ${text(n.name) || n.id} partly unavailable (${got.missing.join(', ')})`); }
      } catch (e) {
        if (!(e instanceof ConnectError)) throw e;
        unread.add(String(n.id)); notes.push(`networks of ${text(n.name) || n.id} unavailable (${e.message})`);
      }
    });
  });
  if (refused.length && !read.size) throw refused[0]!;
  found.sort((a, b) => a.id.localeCompare(b.id));
  const res = await syncNetworks(db, row, 'Meraki', found, (l) => l.source_id !== '' && !read.has(l.source_id) && refused.length > 0 || unread.has(l.external_id.split(':')[0]!));
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}
