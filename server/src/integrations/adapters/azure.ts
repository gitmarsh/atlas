/* Azure Resource Manager (app registration: Reader on the subscriptions you want documented). Read only.
   Keys never come along: a gateway's shared keys are not asked for, and of every answer only the named fields are used. */
import type { DB } from '../../db.js';
import type { Device } from '../asset-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { syncAzureNetworks } from './azure-networks.js';
import { backupFacts, comma, dateOf, fact, facts, finish, known, LAYOUTS, msOf, optional, orNone, source, text, type Protected, type Row } from './assets.js';
import { bearer, microsoftToken } from './oauth.js';
import { microsoftList } from './paging.js';

const A = 'Azure', NET = '2024-05-01', COMPUTE = '2024-07-01', VAULTS = '2024-04-01', long = { type: 'textarea' as const, wide: true }, DAY = 86400e3;
export const low = (v: unknown) => text(v).toLowerCase();
/** The last part of a resource ID, which is its name. */
export const nameOf = (id: unknown) => text(id).split('/').pop() ?? '';
const groupOf = (id: unknown) => /\/resourceGroups\/([^/]+)/i.exec(text(id))?.[1] ?? '';
export const list = async (ctx: ConnectContext, path: string, version: string, query: Record<string, string> = {}) => microsoftList(ctx.baseUrl, path, bearer(await microsoftToken(ctx)), { 'api-version': version, ...query }) as Promise<Row[]>;
export const subscriptions = (ctx: ConnectContext) => list(ctx, '/subscriptions', '2022-12-01');
export const subId = (s: Row) => text(s.subscriptionId) || nameOf(s.id);
const cidrs = (v: unknown) => ((v as Row | undefined)?.addressPrefixes ?? []) as string[];

/** CPUs and memory by size. They never change, the answer is large, and it is the same for every subscription: once a day per region. */
const regions = new Map<string, { at: number; sizes: Map<string, { cpus: string; ram: string }> }>();
async function sizesOf(ctx: ConnectContext, sub: string, region: string) {
  const key = `${ctx.baseUrl}|${region}`, hit = regions.get(key); if (hit && Date.now() - hit.at < DAY) return hit.sizes;
  const sizes = new Map((await list(ctx, `${sub}/providers/Microsoft.Compute/skus`, '2021-07-01', { $filter: `location eq '${region}'` })).filter((x) => x.resourceType === 'virtualMachines').map((x) => {
    const can = new Map(((x.capabilities ?? []) as Row[]).map((c) => [text(c.name), text(c.value)])); return [low(x.name), { cpus: can.get('vCPUsAvailable') ?? can.get('vCPUs') ?? '', ram: can.get('MemoryGB') ? `${can.get('MemoryGB')} GB` : '' }];
  }));
  if (sizes.size) regions.set(key, { at: Date.now(), sizes });
  return sizes;
}

/* ---------- backup ---------- */

/** "every week on Sunday at 22:00 UTC, kept 12 weeks". Only the simple policies; the others stay a name. */
function schedule(p: Row): string {
  // The newer policies have what the older ones say directly in a part of its own.
  const top = (p.schedulePolicy ?? {}) as Row, s = { ...top, ...((top.weeklySchedule ?? top.dailySchedule) as Row | undefined) }, keep = (p.retentionPolicy ?? {}) as Row, often = low(s.scheduleRunFrequency), time = /T(\d\d:\d\d)/.exec(text((s.scheduleRunTimes as unknown[] | undefined)?.[0]))?.[1];
  const kept = [keep.retentionDuration, ...['dailySchedule', 'weeklySchedule', 'monthlySchedule', 'yearlySchedule'].map((k) => (keep[k] as Row | undefined)?.retentionDuration)].filter((d): d is Row => !!d && typeof d === 'object').map((d) => `${text(d.count)} ${low(d.durationType)}`);
  const when = often === 'daily' ? 'every day' : often === 'weekly' ? `every week on ${((s.scheduleRunDays ?? []) as string[]).join(' and ')}` : often === 'hourly' ? 'several times a day' : '';
  return comma(when && `${when}${time ? ` at ${time} ${text(p.timeZone) || 'UTC'}` : ''}`, kept.length > 0 && `kept ${kept.join(', ')}`);
}
interface Backups { devices: Device[]; /** Vault and policy, by the ID of the machine. */ of: Map<string, string>; /** Vaults that did not answer. */ missing: boolean }
async function backups(ctx: ConnectContext, s: Row, extra: ReturnType<typeof optional>): Promise<Backups | null> {
  const vaults = await extra(`backup vaults of ${text(s.displayName)}`, () => list(ctx, `${s.id}/providers/Microsoft.RecoveryServices/vaults`, VAULTS), null as Row[] | null), out: Backups = { devices: [], of: new Map(), missing: false }; if (!vaults) return null;
  for (const v of vaults) {
    const [items, policies] = await Promise.all([extra(`backups in ${text(v.name)}`, () => list(ctx, `${v.id}/backupProtectedItems`, VAULTS), null as Row[] | null), extra(`backup policies of ${text(v.name)}`, () => list(ctx, `${v.id}/backupPolicies`, VAULTS), null as Row[] | null)]);
    if (!items) { out.missing = true; continue; }
    const used = new Set<string>(), weekly = new Set((policies ?? []).filter((p) => low(p.properties?.schedulePolicy?.scheduleRunFrequency) === 'weekly').map((p) => low(p.id)));
    const systems = items.map((i): Protected => {
      const p = (i.properties ?? {}) as Row, policy = nameOf(p.policyId), state = text(p.protectionState), machine = low(p.virtualMachineId) || low(p.sourceResourceId); used.add(low(p.policyId));
      if (machine && /^(protected|irpending|protectionerror)$/i.test(state)) out.of.set(machine, comma(text(v.name), policy && `policy ${policy}`));
      return { name: text(p.friendlyName) || nameOf(i.id), os: '', lastBackup: msOf(p.lastBackupTime), ...(weekly.has(low(p.policyId)) ? { hours: 9 * 24 } : {}), paused: /stopped|paused|suspended/i.test(state), error: /fail|unhealthy/i.test(text(p.lastBackupStatus)) ? 'failed' : undefined, trouble: [/^protectionerror$/i.test(state) ? 'protection error' : ''], details: [policy && `policy ${policy}`] };
    });
    const plans = policies?.filter((p) => used.has(low(p.id))).map((p) => ({ name: text(p.name), text: schedule((p.properties ?? {}) as Row) })).map((p) => (p.text ? `${p.name}: ${p.text}` : p.name)).sort();
    out.devices.push({
      id: low(v.id), sourceId: subId(s), name: text(v.name), layout: LAYOUTS.backup, serial: '', names: [], importable: items.length > 0,
      facts: [...facts('', { 'Backup Technology': 'Azure Backup', 'Offsite Provider': 'Microsoft Azure' }), ...backupFacts('Azure Backup', systems), ...(plans ? [fact('Azure Backup', 'Backup schedule', orNone(plans), long)] : []), ...place(v, s)],
    });
  }
  return out;
}
const place = (r: Row, s: Row) => facts(A, { 'Azure region': text(r.location), 'Resource group': groupOf(r.id), Subscription: text(s.displayName) });

/* ---------- VPN ---------- */

/** Gateways can only be listed per resource group, so first the names of the groups that have any. Null when that was refused. */
async function gateways(ctx: ConnectContext, s: Row, ips: () => Promise<Map<string, string> | null>, extra: ReturnType<typeof optional>): Promise<Device[] | null> {
  const of = async (type: string) => {
    const groups = new Set((await list(ctx, `${s.id}/resources`, '2022-09-01', { $filter: `resourceType eq 'Microsoft.Network/${type}'` })).map((r) => groupOf(r.id)).filter(Boolean)), out: Row[] = [];
    for (const g of groups) out.push(...(await list(ctx, `${s.id}/resourceGroups/${encodeURIComponent(g)}/providers/Microsoft.Network/${type}`, NET)));
    return out;
  };
  const found = await extra(`VPN gateways of ${text(s.displayName)}`, () => of('virtualNetworkGateways'), null as Row[] | null); if (!found?.length) return found && [];
  const [tunnels, sites] = (await extra(`VPN connections of ${text(s.displayName)}`, () => Promise.all([of('connections'), of('localNetworkGateways')]), null as [Row[], Row[]] | null)) ?? [null, null], addresses = await ips(), siteOf = new Map((sites ?? []).map((x) => [low(x.id), x]));
  const line = (c: Row, me: string) => {
    const p = (c.properties ?? {}) as Row, ends = [p.virtualNetworkGateway1, p.virtualNetworkGateway2, p.localNetworkGateway2].map((x) => text((x as Row | undefined)?.id)).filter((x) => x && low(x) !== me), site = siteOf.get(low(ends[0]))?.properties as Row | undefined, rule = (p.ipsecPolicies as Row[] | undefined)?.[0];
    const at = text(site?.gatewayIpAddress) || text(site?.fqdn), nets = cidrs(site?.localNetworkAddressSpace);
    return `${text(c.name)}: ${comma(`${text(p.connectionType)}${ends[0] ? ` with ${nameOf(ends[0])}` : ''}${at ? ` (${at})` : ''}`, nets.length > 0 && `networks ${nets.join(' ')}`, text(p.connectionProtocol),
      rule && `IKE ${text(rule.ikeEncryption)}/${text(rule.ikeIntegrity)}/${text(rule.dhGroup)}`, rule && `IPsec ${text(rule.ipsecEncryption)}/${text(rule.ipsecIntegrity)}/${/^none$/i.test(text(rule.pfsGroup)) ? 'no PFS' : text(rule.pfsGroup)}`)}`;
  };
  return found.map((g): Device => {
    const p = (g.properties ?? {}) as Row, me = low(g.id), client = p.vpnClientConfiguration as Row | undefined, express = /expressroute/i.test(text(p.gatewayType));
    const mine = tunnels?.filter((c) => [c.properties?.virtualNetworkGateway1, c.properties?.virtualNetworkGateway2].some((x) => low((x as Row | undefined)?.id) === me));
    return {
      id: me, sourceId: subId(s), name: text(g.name), layout: LAYOUTS.network, serial: '', names: [], importable: true,
      facts: [
        fact('Hardware', 'Device type', express ? 'ExpressRoute gateway' : 'VPN gateway'), fact('Hardware', 'Model', text((p.sku as Row | undefined)?.name)),
        (addresses ? known : fact)('Network', 'IP address', ((p.ipConfigurations ?? []) as Row[]).map((c) => addresses?.get(low(c.properties?.publicIPAddress?.id)) ?? '').filter(Boolean).join(', '), { aliases: ['Management IP', 'Management IP Address/URL'], volatile: true }),
        ...facts(A, { 'VPN type': express ? '' : text(p.vpnType), 'Two gateways at work': typeof p.activeActive === 'boolean' ? (p.activeActive ? 'Yes' : 'No') : '', 'BGP number': p.enableBgp === true ? text((p.bgpSettings as Row | undefined)?.asn) : '' }),
        known(A, 'VPN for people', client ? comma(cidrs(client.vpnClientAddressPool).join(' '), ((client.vpnClientProtocols ?? []) as string[]).join(' ')) : ''), fact(A, 'VPN connections', mine ? orNone(mine.map((c) => line(c, me)).sort()) : '', long), ...place(g, s),
      ],
    };
  });
}

/* ---------- the sync ---------- */

/** Words people put into a tag that is really a password. */
const HIDDEN = /pass|pwd|secret|token|key|credential/i;
const LICENSES: Record<string, string> = { windows_server: 'Windows Server', windows_client: 'Windows', rhel_byos: 'Red Hat Enterprise Linux', sles_byos: 'SUSE Linux Enterprise' };

/** Subscriptions become cloud accounts, their machines virtual machines, gateways network devices and vaults backups. */
async function sync(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), subs = await subscriptions(ctx), devices: Device[] = [], unread: string[] = [];
  for (const s of subs) {
    const sub = subId(s), title = text(s.displayName) || sub, of = (path: string, version: string) => list(ctx, `${s.id}/providers/${path}`, version), skip = (what: string) => unread.push(`${low(s.id)}/|/providers/microsoft.${what}/`), here = { ...s, displayName: title };
    let addresses: Promise<Map<string, string> | null> | undefined;
    const ips = () => (addresses ??= extra(`public addresses of ${title}`, () => of('Microsoft.Network/publicIPAddresses', NET), null as Row[] | null).then((all) => all && new Map(all.map((p) => [low(p.id), text(p.properties?.ipAddress)]))));
    const nets = await extra(`virtual networks of ${title}`, () => of('Microsoft.Network/virtualNetworks', NET), null as Row[] | null);
    devices.push({ id: `subscription:${sub}`, sourceId: sub, name: title, layout: LAYOUTS.cloud, serial: '', names: [], importable: true,
      facts: [...facts('', { Provider: 'Microsoft Azure', 'Account / Tenant ID': sub, 'Account Name': text(s.displayName) }), ...facts(A, { 'Entra tenant': text(s.tenantId), 'Subscription state': text(s.state) }),
        ...(nets ? [known(A, 'Virtual networks', nets.map((n) => { const p = (n.properties ?? {}) as Row, dns = (p.dhcpOptions?.dnsServers ?? []) as string[], peers = ((p.virtualNetworkPeerings ?? []) as Row[]).map((x) => nameOf(x.properties?.remoteVirtualNetwork?.id)).filter(Boolean);
          return `${text(n.name)} (${text(n.location)}): ${comma(cidrs(p.addressSpace).join(', '), dns.length > 0 && `DNS ${dns.join(' ')}`, peers.length > 0 && `peered with ${peers.join(' and ')}`)}`; }).sort().join('\n'), long)] : [])] });

    const saved = await backups(ctx, here, extra); if (saved) devices.push(...saved.devices); if (!saved || saved.missing) skip('recoveryservices/vaults');
    const doors = await gateways(ctx, here, ips, extra); if (doors) devices.push(...doors); else skip('network/virtualnetworkgateways');
    const vms = await extra(`machines of ${title}`, () => of('Microsoft.Compute/virtualMachines', COMPUTE), null as Row[] | null); if (!vms) { skip('compute/virtualmachines'); continue; }
    if (!vms.length) continue;
    const publicIps = await ips(), nics = (await extra(`network interfaces of ${title}`, () => of('Microsoft.Network/networkInterfaces', NET), null as Row[] | null)), configsOf = new Map((nics ?? []).map((n) => [low(n.id), (n.properties?.ipConfigurations ?? []) as Row[]])), sizes = new Map<string, Awaited<ReturnType<typeof sizesOf>>>();
    for (const region of new Set(vms.map((v) => text(v.location)).filter((r) => /^[a-z0-9]+$/i.test(r)))) sizes.set(region, await extra(`machine sizes in ${region}`, () => sizesOf(ctx, String(s.id), region), new Map()));
    for (const vm of vms) {
      const p = (vm.properties ?? {}) as Row, disk = p.storageProfile?.osDisk as Row | undefined, image = p.storageProfile?.imageReference as Row | undefined, configs = ((p.networkProfile?.networkInterfaces ?? []) as Row[]).flatMap((n) => configsOf.get(low(n.id)) ?? []), size = sizes.get(text(vm.location))?.get(low(p.hardwareProfile?.vmSize));
      const from = [text(image?.offer), text(image?.sku)].filter(Boolean).join(' '), os = text(disk?.osType), disks = [disk, ...((p.storageProfile?.dataDisks ?? []) as Row[])].filter((d) => d?.diskSizeGB).map((d) => `${d!.diskSizeGB} GB`), license = text(p.licenseType), backup = saved?.of.get(low(vm.id));
      const tags = Object.entries((vm.tags ?? {}) as Row).filter(([k, v]) => !HIDDEN.test(k) && !HIDDEN.test(text(v))).map(([k, v]) => (text(v) ? `${k}: ${text(v)}` : k)).sort();
      devices.push({ id: low(vm.id), sourceId: sub, name: text(vm.name), layout: LAYOUTS.vm, serial: '', names: [text(p.osProfile?.computerName)], importable: true,
        facts: [
          // The image is what the machine was made from. It does not change with an upgrade.
          fact('', 'Host Server', 'Microsoft Azure'), fact('', 'Operating System', os && from ? `${os}, made from ${from}` : from || os), fact('', 'vCPUs', size?.cpus ?? ''), fact('', 'RAM', size?.ram ?? ''), fact('', 'Storage', disks.join(' + ')),
          (nics ? known : fact)('', 'IP Address', configs.map((c) => text(c.properties?.privateIPAddress)).filter(Boolean).join(', '), { volatile: true }), (nics && publicIps ? known : fact)('Network', 'Public IP', configs.map((c) => publicIps?.get(low(c.properties?.publicIPAddress?.id)) ?? '').filter(Boolean).join(', '), { volatile: true }),
          ...facts(A, { 'Azure size': text(p.hardwareProfile?.vmSize), 'Computer name': text(p.osProfile?.computerName), 'Admin user': text(p.osProfile?.adminUsername) }), ...place(vm, here),
          known(A, 'License brought along', !license || /^none$/i.test(license) ? '' : LICENSES[license.toLowerCase()] ?? license), known(A, 'Azure tags', tags.join(', ')), known(A, 'Availability zone', ((vm.zones ?? []) as string[]).join(', ')), known(A, 'Availability set', nameOf(p.availabilitySet?.id)),
          fact(A, 'Created', dateOf(p.timeCreated), { type: 'date' }), fact(A, 'Azure Backup', backup ?? (saved && !saved.missing ? 'Not protected' : '')),
        ] });
    }
  }
  return await finish(db, row, A, subs.map((s) => source(subId(s), s.displayName)), devices, notes, (id) => unread.some((u) => { const [at, type] = u.split('|') as [string, string]; return id.startsWith(at) && id.includes(type); }));
}

const azure: Adapter = {
  sync: async (db, row, key) => (key === 'assets' ? await sync(db, row) : key === 'networks' ? await syncAzureNetworks(db, row) : null),
  async test(ctx) {
    await subscriptions(ctx);
  },
  pull: async () => [],
};
export default azure;
