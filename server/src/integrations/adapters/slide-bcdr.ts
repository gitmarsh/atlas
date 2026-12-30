/* Slide BCDR API (https://api.slide.tech/openapi.json): Bearer token, offset paging, at most 50 per page.
   A Slide Box becomes one asset, with its systems, network, alerts and recovery set-up as text. When a box is shared,
   the systems of another client get a record there instead. A Microsoft 365 tenant is a record of its own. Passphrases,
   VPN keys, console passwords and screenshot links are never copied. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { backupFacts, comma, dateOf, fact, finish, LAYOUTS, LONG, msOf, optional, orNone, short, source, stale, text, verdict, words, type Protected, type Row } from './assets.js';
import { size } from './ninjaone-devices.js';
import { bearer } from './oauth.js';
import { collect } from './paging.js';

const get = (ctx: ConnectContext, path: string, query: Record<string, string | number | boolean | undefined> = {}) => fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(ctx.credentials.apiKey ?? ''), query });
/** `{data, pagination: {next_offset}}`; the Microsoft 365 part names its lists and puts `next_offset` beside them. */
function list(ctx: ConnectContext, path: string, query: Record<string, string | boolean> = {}, key = 'data'): Promise<Row[]> {
  let offset = 0;
  return collect(async () => {
    const res = (await get(ctx, path, { ...query, limit: 50, offset })) as { pagination?: { next_offset?: number }; next_offset?: number } | null;
    const next = res?.pagination?.next_offset ?? res?.next_offset;
    offset = next ?? 0;
    return { rows: rows(res, key), more: next !== undefined && next !== null };
  });
}

const S = 'Slide', CLOUD = 'Slide Cloud', DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** The current list of addresses, else the older one. Link-local addresses say nothing. */
const ips = (x: Row): string => ((Array.isArray(x.addresses) ? (x.addresses as Row[]).flatMap((a) => (Array.isArray(a.ips) ? a.ips : [])) : Array.isArray(x.ip_addresses) ? x.ip_addresses : []) as unknown[]).map(text).filter((ip) => ip && !/^fe80:/i.test(ip)).join(', ');
const named = (a: Row): string => text(a.display_name) || text(a.hostname) || text(a.agent_id);
/** One value when all systems agree, else each of them. */
const shared = (values: string[]): string => [...new Set(values.filter(Boolean))].join(' / ');
const every = (minutes: unknown): string => { const n = Number(minutes); return !(n > 0) ? '' : n === 60 ? 'Every hour' : n % 60 === 0 ? `Every ${n / 60} hours` : `Every ${n} minutes`; };
const hour = (h: unknown) => `${String(h ?? 0).padStart(2, '0')}:00`;

function windowOf(a: Row): string {
  const s = a.backup_schedule as Row | undefined;
  if (a.agent_mode === 'workstation' || !Array.isArray(s?.days) || !s.days.length) return '';
  const days = [...new Set((s.days as number[]).map((d) => (d + 6) % 7))].sort((x, y) => x - y), run = days.every((d, i) => !i || d === days[i - 1]! + 1);
  return comma(days.length === 7 ? 'Every day' : run && days.length > 2 ? `${DAYS[days[0]!]} to ${DAYS[days[days.length - 1]!]}` : days.map((d) => DAYS[d]).join(' '), `${hour(s.start_hour)} to ${hour(s.end_hour)}`);
}
const often = (a: Row) => (a.agent_mode === 'workstation' ? every(a.backup_interval_minutes) : every(a.backup_schedule?.interval_in_minutes));
const retention = (a: Row) => { const r = a.local_retention_policy as Row | undefined, n = Number(r?.retention_policy_max_age_months); return r ? comma(words(r.retention_policy_name), n > 0 && `${n} ${n === 1 ? 'month' : 'months'}`) : ''; };

function machine(a: Row): Protected {
  const last = a.last_backup as Row | undefined, snap = a.latest_snapshot as Row | undefined, boot = text(snap?.verify_boot_status).toLowerCase(), cloud = dateOf(a.latest_cloud_snapshot?.backup_ended_at);
  const volumes = (on: boolean) => ((Array.isArray(a.volumes) ? a.volumes : []) as Row[]).filter((v) => (v.include === true) === on).flatMap((v) => (Array.isArray(v.mount_points) ? v.mount_points : [])).join(' '), disks = (Array.isArray(a.disks) ? a.disks : []) as Row[], skipped = disks.filter((d) => d.include === false).length;
  return {
    name: named(a), os: [text(a.os), text(a.os_version)].filter(Boolean).join(' ') || (a.agent_type === 'nas' ? 'NAS share' : ''), lastBackup: msOf(snap?.backup_ended_at), paused: a.backup_paused_indefinite === true || msOf(a.backup_paused_until) > Date.now(),
    boots: /success|pass|ok/.test(boot) ? true : /fail|error/.test(boot) ? false : undefined, error: /fail|error/i.test(text(last?.status)) ? text(last?.error_message) || 'failed' : undefined,
    trouble: [snap?.verify_fs_status === 'error' && 'file system check failed', snap?.verify_service_status === 'error' && 'service check failed', a.sealed === true && 'encryption key locked', a.replication_behind === true && 'cloud copy behind'].filter((t): t is string => !!t),
    details: [ips(a) || text(a.nas_unc_path), volumes(true) && `backs up ${volumes(true)}`, volumes(false) && `not backed up ${volumes(false)}`, skipped ? `${skipped} of ${disks.length} disks not backed up` : '', size(a.local_storage_used_bytes) && `${size(a.local_storage_used_bytes)} local`, cloud && `offsite ${cloud}`,
      text(a.encryption_algorithm) && `encrypted ${text(a.encryption_algorithm)}`, text(a.agent_version) && `agent ${text(a.agent_version)}`, short(a.comments)],
  };
}
const network = (n: Row | null): string => (!n ? '' : n.network_mode === 'static' ? comma(`Static ${text(n.network_address)}`, text(n.network_gateway) && `gateway ${text(n.network_gateway)}`, text(n.dns_server_primary) && `DNS ${[text(n.dns_server_primary), text(n.dns_server_secondary)].filter(Boolean).join(' ')}`) : text(n.network_mode).toUpperCase());
/** A network that recovered machines run in. Its VPN keys stay in Slide. */
const recovery = (n: Row): string => `${text(n.name)}: ${comma(text(n.router_prefix) || words(n.type), n.dhcp === true && (text(n.dhcp_range_start) ? `DHCP ${text(n.dhcp_range_start)} to ${text(n.dhcp_range_end)}` : 'DHCP'), Number(n.vlan_tag) > 0 && `VLAN ${n.vlan_tag}`, n.internet === true && 'internet', n.wg === true && 'WireGuard',
  ...(rows(n, 'ipsec_conns') as Row[]).map((c) => `IPsec ${text(c.name)}`), ...(rows(n, 'port_forwards') as Row[]).map((f) => `${text(f.proto)} ${f.port} to ${text(f.dest)}`), short(n.comments))}`;

const APP_STATUS: Record<string, string> = { unprotected: 'not protected', not_provisioned: 'not set up' };
/** One line per kind of Microsoft 365 data, and how many need attention. */
function workloads(apps: Row[]): { text: string; health: string } {
  const kinds = new Map<string, Row[]>();
  for (const a of apps) kinds.set(text(a.type), [...(kinds.get(text(a.type)) ?? []), a]);
  const late = (a: Row) => a.status === 'protected' && (!msOf(a.last_backup_at) || stale(msOf(a.last_backup_at)));
  const out = [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, of]) => {
    const states = new Map<string, number>(), bad = of.filter(late).length, last = Math.max(0, ...of.map((a) => msOf(a.last_backup_at)));
    for (const a of of) states.set(text(a.status), (states.get(text(a.status)) ?? 0) + 1);
    return `${words(kind)}: ${comma(...[...states].sort(([a], [b]) => a.localeCompare(b)).map(([s, n]) => `${n} ${APP_STATUS[s] ?? s}`), last > 0 && `last backup ${dateOf(last)}`, bad > 0 && `${bad} without a recent backup`)}`;
  });
  return { text: orNone(out), health: verdict(apps.filter(late).length, apps.filter((a) => a.status === 'protected').length) };
}

const slide: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), none = 'none', maybe = (what: string, load: () => Promise<Row[]>) => extra<Row[] | null>(what, load, null);
    const [clients, boxes, agents] = await Promise.all([list(ctx, '/v1/client'), list(ctx, '/v1/device'), list(ctx, '/v1/agent')]);
    const [alerts, networks, hypervisors, restores, tenants] = await Promise.all([
      maybe('alerts', () => list(ctx, '/v1/alert', { resolved: false })), maybe('recovery networks', () => list(ctx, '/v1/network')), maybe('hypervisors', () => list(ctx, '/v1/hypervisor')),
      maybe('restores', () => list(ctx, '/v1/restore/virt')), maybe('Microsoft 365 backups', () => list(ctx, '/v1/saas/tenant', {}, 'tenants')),
    ]);
    const devices: Device[] = [];
    /** What a box holds for one client. Of other clients' systems nothing may show, not even in an alert. */
    const held = (d: Row, client: string, mine: Row[], home: boolean): Device['facts'] => {
      const names = new Map(mine.map((a) => [a.agent_id, named(a)])), ours = (x: Row) => x.device_id === d.device_id && (x.agent_id ? names.has(x.agent_id) : home && (!x.client_id || x.client_id === client)), nets = networks?.filter((n) => text(n.client_id) === client && client);
      const kind = mine.some((a) => a.agent_type !== 'nas' && !a.hypervisor) ? 'Image' : mine.some((a) => a.hypervisor) ? 'Virtual Machine' : mine.length ? 'File and Folder' : '';
      return [
        fact('', 'Backup Technology', 'Slide BCDR'), fact('', 'Backup Type', kind), fact('', 'Backup Window', shared(mine.map(windowOf))), fact('', 'Backup Frequency', shared(mine.map(often))), fact('', 'Local Retention Policy', shared(mine.map(retention))),
        fact('', 'Offsite Provider', mine.some((a) => a.latest_cloud_snapshot || Number(a.cloud_storage_used_bytes) > 0) ? CLOUD : ''),
        ...backupFacts('Status', mine.map(machine)),
        fact('Status', 'Alerts', alerts ? orNone(alerts.filter(ours).map((a) => comma(words(a.alert_type), names.get(a.agent_id), text(a.priority), dateOf(a.created_at) && `since ${dateOf(a.created_at)}`))) : '', LONG),
        fact('Status', 'Running restores', restores ? orNone(restores.filter(ours).map((v) => comma(names.get(v.agent_id) || 'Restore', text(v.state), v.cpu_count && `${v.cpu_count} CPUs`, v.memory_in_mb && `${size(Number(v.memory_in_mb) * 2 ** 20)} memory`, text(v.ip_address)))) : '', LONG),
        fact('Disaster recovery', 'Recovery networks', nets ? orNone(nets.map(recovery)) : '', { ...LONG, volatile: false }),
      ];
    };
    for (const d of boxes) {
      const client = text(d.client_id), of = text(d.display_name) || text(d.hostname) || String(d.device_id), here = agents.filter((a) => a.device_id === d.device_id), at = `/v1/device/${encodeURIComponent(String(d.device_id))}`, res = d.resources as Row | undefined;
      const [net, vlans] = await Promise.all([extra<Row | null>(`network of ${of}`, async () => (await get(ctx, `${at}/network`)) as Row, null), maybe(`VLANs of ${of}`, async () => rows(await get(ctx, `${at}/vlan`), 'data'))]);
      const guests = hypervisors?.filter((h) => h.device_id === d.device_id);
      devices.push({
        id: String(d.device_id), sourceId: client || none, name: of, layout: LAYOUTS.backup, serial: text(d.serial_number), names: [text(d.hostname)], importable: true,
        facts: [
          ...held(d, client, here.filter((a) => !a.client_id || a.client_id === client), true),
          fact('Appliance', 'Model', text(d.hardware_model_name)), fact('Appliance', 'Serial Number', text(d.serial_number)), fact('Appliance', 'Hostname', text(d.hostname)), fact('Appliance', 'IP address', ips(d), { volatile: true }), fact('Appliance', 'Public IP address', text(d.public_ip_address), { volatile: true }), fact('Appliance', 'Network settings', network(net)),
          fact('Appliance', 'VLANs', vlans?.length ? vlans.map((v) => comma(`${v.vlan_tag} ${text(v.name)}`.trim(), v.network_mode === 'static' ? text(v.ip_address) : text(v.network_mode).toUpperCase())).join('\n') : '', { type: 'textarea', wide: true }), fact('Appliance', 'Time zone', text(d.timezone)), fact('Appliance', 'Service plan', text(d.service_model_name)),
          fact('Appliance', 'Hardware', comma(res?.cpu_count && `${res.cpu_count} CPUs`, size(res?.memory_total_bytes) && `${size(res?.memory_total_bytes)} memory`)), fact('Appliance', 'Software version', comma(text(d.image_version), text(d.package_version) && `package ${text(d.package_version)}`, d.up_to_date === false && 'update available'), { volatile: true }),
          fact('Appliance', 'Local storage', d.storage_total_bytes ? `${size(d.storage_used_bytes) || '0 GB'} used, ${size(d.storage_available_bytes) || '0 GB'} free` : '', { volatile: true }), fact('Appliance', 'Offsite storage', size(d.cloud_agent_storage_used_bytes), { volatile: true }), fact('Appliance', 'Warranty End', dateOf(d.device_warranty_expiration_date), { type: 'date', expiry: true }),
          fact('Appliance', 'Remote backup', d.remote_backup_mode === 'fallback' ? 'Over the internet when the local network is out of reach' : d.remote_backup_mode === 'never' ? 'Only on the local network' : ''),
          fact('Status', 'Protected data', size(d.total_agent_included_volume_used_bytes), { volatile: true }), fact('Status', 'Connection', d.online === true ? 'Online' : d.online === false ? 'Offline' : '', { volatile: true }), fact('Status', 'Last seen', dateOf(d.last_seen_at), { volatile: true }), fact('Status', 'Running since', dateOf(d.booted_at), { volatile: true }),
          fact('Status', 'Open alerts', d.unresolved_alert_count === undefined ? '' : String(d.unresolved_alert_count), { volatile: true }), fact('Status', 'Storage health', words(d.storage_health), { volatile: true }), fact('Status', 'Service', text(d.service_status)),
          fact('Status', 'Hypervisors', guests?.length ? guests.map((h) => comma(`${text(h.display_name)} (${text(h.hypervisor_type)})`, `${h.protected_guest_count ?? 0} protected`, Number(h.unprotected_guest_count) > 0 && `${h.unprotected_guest_count} not protected`)).join('\n') : '', LONG),
        ],
      });
      for (const other of new Set(here.map((a) => text(a.client_id)).filter((c) => c && c !== client))) devices.push({
        id: `${d.device_id}:${other}`, sourceId: other, name: 'Slide backup', layout: LAYOUTS.backup, serial: '', names: [], importable: true, facts: held(d, other, here.filter((a) => a.client_id === other), false),
      });
    }
    for (const t of tenants ?? []) {
      const id = String(t.tenant_id), of = text(t.primary_domain) || text(t.display_name) || id, google = /google/i.test(text(t.platform));
      const [more, apps] = await Promise.all([extra<Row>(`settings of ${of}`, async () => (await get(ctx, `/v1/saas/tenant/${encodeURIComponent(id)}`)) as Row, {}), maybe(`workloads of ${of}`, () => list(ctx, '/v1/saas/application', { tenant_id: id }, 'applications'))]);
      const work = apps && workloads(apps), years = Number(more.retention_years);
      devices.push({
        id: `saas:${id}`, sourceId: text(t.client_id) || none, name: `${google ? 'Google Workspace' : 'Microsoft 365'} backup ${of}`, layout: LAYOUTS.backup, serial: '', names: [], importable: true,
        facts: [
          fact('', 'Backup Technology', 'Slide SaaS'), fact('', 'Backup Type', google ? 'Google Workspace' : 'Microsoft 365'), fact('', 'Offsite Provider', CLOUD), fact('Status', 'Backup health', work ? work.health : '', { volatile: true }), fact('Status', 'Service', words(t.status)),
          fact('Cloud backup', 'Domain', text(t.primary_domain)), fact('Cloud backup', 'Retention', years > 0 ? `${years} ${years === 1 ? 'year' : 'years'}` : ''), fact('Cloud backup', 'Auto-protect', more.auto_protection_enabled === true ? (Array.isArray(more.auto_protect_types) && more.auto_protect_types.join(', ')) || 'On' : more.auto_protection_enabled === false ? 'Off' : ''),
          fact('Cloud backup', 'Workloads', work ? work.text : '', LONG),
        ],
      });
    }
    const sources = clients.map((c) => source(c.client_id, c.name));
    if (devices.some((d) => d.sourceId === none)) sources.push(source(none, 'No client in Slide'));
    return finish(db, row, S, sources, devices, notes, (id) => !tenants && id.startsWith('saas:'));
  },
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v1/device'), { headers: bearer(ctx.credentials.apiKey ?? ''), query: { limit: 1 } });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'appliances') return (await list(ctx, '/v1/device')).map((d) => ({ kind: 'appliance', externalId: String(d.device_id), name: String(d.display_name || d.hostname || d.device_id), data: d }));
    if (syncKey === 'protected') {
      // Pulled objects are stored in clear, so the backup encryption passphrases never leave this function.
      return (await list(ctx, '/v1/agent')).map(({ passphrases: _secret, ...a }) => ({ kind: 'protected-system', externalId: String(a.agent_id), name: String(a.display_name || a.hostname || a.agent_id), data: a }));
    }
    return [];
  },
};
export default slide;
