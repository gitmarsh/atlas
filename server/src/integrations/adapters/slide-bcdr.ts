/* Slide BCDR API (https://api.slide.tech/openapi.json): Bearer token, offset paging, at most 50 per page.
   A Slide Box becomes one asset, with its systems, network, alerts and recovery set-up as text. When a box is shared,
   what belongs to another client goes on a record there instead, and what cannot be told apart is left out. The recovery
   networks of a client and a Microsoft 365 tenant are records of their own. Passphrases, VPN keys, console passwords
   and screenshot links are dropped as soon as they arrive. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { linkBackups, type System } from '../backup-links.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { AWAY_HOURS, backupFacts, comma, dateOf, fact, finish, known, LAYOUTS, LONG, msOf, optional, orNone, short, source, stale, text, verdict, words, type Protected, type Row } from './assets.js';
import { size } from './ninjaone-devices.js';
import { bearer } from './oauth.js';
import { collect } from './paging.js';

const SECRET = /^(passphrase|psk|wg_private_key|vnc_password)$|screenshot_url$/;
/** An answer without its secrets. The name of a passphrase stays, unless somebody wrote the passphrase into it. */
function bare(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(bare);
  if (!x || typeof x !== 'object') return x;
  const secret = text((x as Row).passphrase);
  return Object.fromEntries(Object.entries(x).filter(([k]) => !SECRET.test(k)).map(([k, v]) => [k, secret && typeof v === 'string' && v.includes(secret) ? '' : bare(v)]));
}
const get = async (ctx: ConnectContext, path: string, query: Record<string, string | number | boolean | undefined> = {}) => bare(await fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(ctx.credentials.apiKey ?? ''), query }));
/** `{data, pagination: {next_offset}}`; the Microsoft 365 part names its lists and puts `next_offset` beside them. */
async function list(ctx: ConnectContext, path: string, query: Record<string, string | boolean> = {}, key = 'data'): Promise<Row[]> {
  let offset = 0;
  return await collect(async () => {
    const res = (await get(ctx, path, { ...query, limit: 50, offset })) as { pagination?: { next_offset?: number }; next_offset?: number } | null;
    const next = res?.pagination?.next_offset ?? res?.next_offset;
    offset = next ?? 0;
    return { rows: rows(res, key), more: next !== undefined && next !== null };
  });
}

const DR = 'Disaster recovery', TEXT = { ...LONG, volatile: false };
const S = 'Slide', CLOUD = 'Slide Cloud', DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** The current list of addresses, else the older one. Link-local addresses say nothing. */
const ips = (x: Row): string => ((Array.isArray(x.addresses) ? (x.addresses as Row[]).flatMap((a) => (Array.isArray(a.ips) ? a.ips : [])) : Array.isArray(x.ip_addresses) ? x.ip_addresses : []) as unknown[]).map(text).filter((ip) => ip && !/^fe80:/i.test(ip)).join(', ');
const named = (a: Row): string => text(a.display_name) || text(a.hostname) || text(a.agent_id);
/** One value when all systems agree, else each of them. */
const shared = (values: string[]): string => [...new Set(values.filter(Boolean))].join(' / ');
const every = (minutes: unknown): string => { const n = Number(minutes); return !(n > 0) ? '' : n === 60 ? 'Every hour' : n % 60 === 0 ? `Every ${n / 60} hours` : `Every ${n} minutes`; };
const hour = (h: unknown) => `${String(h ?? 0).padStart(2, '0')}:00`;

/** Slide counts from Sunday, people here from Monday. */
const weekdays = (list: number[]): number[] => [...new Set(list.map((d) => (d + 6) % 7))].sort((x, y) => x - y);
function daysText(days: number[]): string {
  const run = days.every((d, i) => !i || d === days[i - 1]! + 1);
  return days.length === 7 ? 'Every day' : run && days.length > 2 ? `${DAYS[days[0]!]} to ${DAYS[days[days.length - 1]!]}` : days.map((d) => DAYS[d]).join(' ');
}
/** The longest time without a backup that a schedule asks for, and a day more: Friday evening to Monday morning is not late. */
const patience = (days: number[], start: number, end: number): number => Math.max(48, (Math.max(...days.map((d, i) => (days[(i + 1) % days.length]! - d + 7) % 7 || 7)) + 1) * 24 - ((end - start + 24) % 24));
const scheduled = (a: Row): Row | null => (a.agent_mode !== 'workstation' && Array.isArray(a.backup_schedule?.days) && a.backup_schedule.days.length ? (a.backup_schedule as Row) : null);
const windowOf = (a: Row): string => { const s = scheduled(a); return s ? comma(daysText(weekdays(s.days)), `${hour(s.start_hour)} to ${hour(s.end_hour)}`) : ''; };
/** A workstation has a limit of its own, 7 days unless it was set. */
function hoursOf(a: Row): number | undefined {
  if (a.agent_mode === 'workstation') return Number(a.alert_not_backing_up_minutes) > 0 ? Number(a.alert_not_backing_up_minutes) / 60 : AWAY_HOURS;
  const s = scheduled(a); return s ? patience(weekdays(s.days), Number(s.start_hour) || 0, Number(s.end_hour) || 0) : undefined;
}
/** The schedule of a Microsoft 365 tenant is a cron text of one shape: "0 9,12,15 * * 1,2,3" (hours in the order they run). */
function cron(v: unknown): { window: string; often: string; hours?: number } {
  const m = /^0 (\d+(?:,\d+)*) \* \* (\*|\d(?:,\d)*)$/.exec(text(v)); if (!m) return { window: short(v), often: '' };
  const hours = m[1]!.split(',').map(Number), days = weekdays(m[2] === '*' ? [0, 1, 2, 3, 4, 5, 6] : m[2]!.split(',').map(Number)), first = hours[0]!, last = hours[hours.length - 1]!;
  return { window: comma(daysText(days), hours.length > 1 ? `${hour(first)} to ${hour(last)}` : hour(first)), often: every(60 * (hours.length > 1 ? (hours[1]! - first + 24) % 24 : 24)), hours: patience(days, first, last) };
}
const often = (a: Row) => (a.agent_mode === 'workstation' ? every(a.backup_interval_minutes) : every(a.backup_schedule?.interval_in_minutes));
const retention = (a: Row) => { const r = a.local_retention_policy as Row | undefined, n = Number(r?.retention_policy_max_age_months); return r ? comma(words(r.retention_policy_name), n > 0 && `${n} ${n === 1 ? 'month' : 'months'}`) : ''; };

function machine(a: Row, overdue: boolean): Protected {
  const last = a.last_backup as Row | undefined, snap = a.latest_snapshot as Row | undefined, boot = text(snap?.verify_boot_status).toLowerCase(), cloud = dateOf(a.latest_cloud_snapshot?.backup_ended_at);
  const volumes = (on: boolean) => ((Array.isArray(a.volumes) ? a.volumes : []) as Row[]).filter((v) => (v.include === true) === on).flatMap((v) => (Array.isArray(v.mount_points) ? v.mount_points : [])).join(' '), disks = (Array.isArray(a.disks) ? a.disks : []) as Row[], skipped = disks.filter((d) => d.include === false).length;
  return {
    name: named(a), os: [text(a.os), text(a.os_version)].filter(Boolean).join(' ') || (a.agent_type === 'nas' ? 'NAS share' : ''), lastBackup: msOf(snap?.backup_ended_at), paused: a.backup_paused_indefinite === true || msOf(a.backup_paused_until) > Date.now(),
    boots: /success|pass|ok/.test(boot) ? true : /fail|error/.test(boot) ? false : undefined, error: /fail|error/i.test(text(last?.status)) ? text(last?.error_message) || 'failed' : undefined,
    trouble: [snap?.verify_fs_status === 'error' && 'file system check failed', snap?.verify_service_status === 'error' && 'service check failed', a.sealed === true && 'encryption key locked', a.replication_behind === true && 'cloud copy behind'].filter((t): t is string => !!t),
    details: [ips(a) || text(a.nas_unc_path), volumes(true) && `backs up ${volumes(true)}`, volumes(false) && `not backed up ${volumes(false)}`, skipped ? `${skipped} of ${disks.length} disks not backed up` : '', size(a.local_storage_used_bytes) && `${size(a.local_storage_used_bytes)} local`, cloud && `offsite ${cloud}`,
      text(a.encryption_algorithm) && `encrypted ${text(a.encryption_algorithm)}`, text(a.agent_version) && `agent ${text(a.agent_version)}`, short(a.comments)],
    hours: hoursOf(a), overdue,
  };
}
const system = (a: Row): System => ({ serial: '', macs: (rows(a, 'addresses') as Row[]).map((x) => text(x.mac)), names: [text(a.hostname), text(a.display_name)].filter(Boolean) });
const cpus = (n: unknown) => (Number(n) > 0 ? `${n} ${Number(n) === 1 ? 'CPU' : 'CPUs'}` : '');
/** Who can open the backups. Only a passphrase set by people is in the list; an empty list means that Slide has it. */
function encryption(mine: Row[]): string {
  const said = mine.filter((a) => Array.isArray(a.passphrases)), ours = said.filter((a) => a.passphrases.length), theirs = said.filter((a) => !a.passphrases.length);
  const key = (a: Row) => { const names = (a.passphrases as Row[]).map((p) => short(p.name, 60)).filter(Boolean).join(', '); return `${named(a)}${names && ` (${names})`}`; };
  return [ours.length && `Ours, and Slide cannot recover it: ${ours.map(key).join(', ')}`, theirs.length && `Managed by Slide${ours.length ? `: ${theirs.map(named).join(', ')}` : ''}`].filter(Boolean).join('\n');
}
/** What a system gets when it is started from a backup. */
function restoreAs(a: Row): string {
  const s = (a.default_restore_settings ?? {}) as Row, net = text(s.network_model), what = comma(cpus(s.cpu_count), Number(s.memory_mb) > 0 && `${size(Number(s.memory_mb) * 2 ** 20)} memory`, text(s.disk_bus) && `${text(s.disk_bus)} disk`, net && net !== 'hypervisor_default' && `${net} network`, text(a.firmware_type));
  return what && `${named(a)}: ${what}`;
}
function muted(a: Row): string {
  const list = (rows(a, 'alert_configs') as Row[]).filter((c) => c.alert_paused_indefinite === true || msOf(c.paused_until) > Date.now());
  return list.length ? `${named(a)}: ${list.map((c) => `${words(c.alert_type)} (${c.alert_paused_indefinite === true ? 'for good' : `until ${dateOf(c.paused_until)}`})`).join(', ')}` : '';
}
const HYPERVISORS: Record<string, string> = { hyperv: 'Hyper-V', vmware: 'VMware' };
const guest = (v: Row, on: string): string => { const disks = size((rows(v, 'disks') as Row[]).reduce((n, d) => n + (Number(d.disk_size_bytes) || 0), 0)); return `${text(v.display_name)}: ${comma(text(v.power_state), text(v.guest_os_info?.os_name), cpus(v.cpu_count), size(v.memory_bytes) && `${size(v.memory_bytes)} memory`, disks && `${disks} disk`, `on ${on}`)}`; };
const alertLine = (a: Row, name?: string) => comma(words(a.alert_type), name, text(a.priority), dateOf(a.created_at) && `since ${dateOf(a.created_at)}`);
/** The service of a box: its state, how it is billed and how far Free to Own is. No prices. */
function plan(s: Row): string {
  const f = s.fto as Row | undefined;
  return comma(words(s.status), s.billing_interval === 'month' ? 'billed monthly' : s.billing_interval === 'year' ? 'billed yearly' : '', f && (f.status === 'completed' ? 'Free to Own completed' : `Free to Own ${Number(f.applied_months) || 0} of ${f.required_months} months${f.status === 'breached' ? ' (breached)' : ''}`));
}
const network = (n: Row | null): string => (!n ? '' : n.network_mode === 'static' ? comma(`Static ${text(n.network_address)}`, text(n.network_gateway) && `gateway ${text(n.network_gateway)}`, text(n.dns_server_primary) && `DNS ${[text(n.dns_server_primary), text(n.dns_server_secondary)].filter(Boolean).join(' ')}`) : text(n.network_mode).toUpperCase());
/** A network that recovered machines run in. Its VPN keys stay in Slide. */
const recovery = (n: Row, bridge: string): string => `${text(n.name)}: ${comma(n.type === 'bridge-lan' ? `bridged to ${bridge}` : text(n.router_prefix) || words(n.type), n.dhcp === true && (text(n.dhcp_range_start) ? `DHCP ${text(n.dhcp_range_start)} to ${text(n.dhcp_range_end)}` : 'DHCP'), Array.isArray(n.nameservers) && n.nameservers.length > 0 && `DNS ${n.nameservers.join(' ')}`, Number(n.vlan_tag) > 0 && `VLAN ${n.vlan_tag}`, n.internet === true && 'internet', n.wg === true && `WireGuard ${text(n.wg_prefix)}`.trim(),
  ...(rows(n, 'port_forwards') as Row[]).map((f) => `${text(f.proto)} ${text(f.endpoint) || f.port} to ${text(f.dest)}`), short(n.comments))}`;
/** What the firewall on the other side needs, but for the key. */
const tunnel = (n: Row, c: Row): string => { const side = (s: string) => { const list = (k: string) => (Array.isArray(c[k]) ? c[k].join(' ') : ''), more = comma(text(c[`${s}_id`]) && `ID ${text(c[`${s}_id`])}`, list(`${s}_networks`) && `networks ${list(`${s}_networks`)}`); return `${list(`${s}_addrs`)}${more && ` (${more})`}`; }; return `${text(n.name)}, ${text(c.name)}: Slide ${side('local')} to ${side('remote')}`; };

const APP_STATUS: Record<string, string> = { unprotected: 'not protected', not_provisioned: 'not set up' };
/** One line per kind of Microsoft 365 data, and how many need attention. */
function workloads(apps: Row[]): { text: string; health: string } {
  const kinds = new Map<string, Row[]>();
  for (const a of apps) kinds.set(text(a.type), [...(kinds.get(text(a.type)) ?? []), a]);
  const late = (a: Row) => a.status === 'protected' && (!msOf(a.last_backup_at) || stale(msOf(a.last_backup_at), Date.now(), cron(a.effective_backup_schedule).hours));
  const out = [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, of]) => {
    const states = new Map<string, number>(), bad = of.filter(late).length, last = Math.max(0, ...of.map((a) => msOf(a.last_backup_at)));
    for (const a of of) states.set(text(a.status), (states.get(text(a.status)) ?? 0) + 1);
    return `${words(kind)}: ${comma(...[...states].sort(([a], [b]) => a.localeCompare(b)).map(([s, n]) => `${n} ${APP_STATUS[s] ?? s}`), last > 0 && `last backup ${dateOf(last)}`, bad > 0 && `${bad} without a recent backup`)}`;
  });
  return { text: orNone(out), health: verdict(apps.filter(late).length, apps.filter((a) => a.status === 'protected').length) };
}

/** "User: 24": how many of each kind have a backup, without saying who. One person has several applications. */
function people(apps: Row[]): string {
  const kinds = new Map<string, Set<string>>();
  for (const a of apps) if (a.status === 'protected' || a.status === 'paused') kinds.set(words(a.resource_type) || 'Other', (kinds.get(words(a.resource_type) || 'Other') ?? new Set()).add(text(a.resource_id)));
  return orNone([...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, ids]) => `${kind}: ${ids.size}`));
}
/** When Slide last looked for new people and sites. Its error may name somebody, so addresses are cut out. */
function discovery(t: Row): string {
  const last = dateOf(t.last_discovery_at), tries = (rows(t, 'discovery_attempts') as Row[]).sort((a, b) => msOf(b.created_at) - msOf(a.created_at)), why = short(text(tries[0]?.error).replace(/\S+@\S+/g, '…'));
  return comma(last && `Last ${last}`, why && `${last ? 'then failed' : 'Failed'} (${why})`);
}

const slide: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), none = 'none', maybe = (what: string, load: () => Promise<Row[]>) => extra<Row[] | null>(what, load, null);
    const [clients, boxes, agents] = await Promise.all([list(ctx, '/v1/client'), list(ctx, '/v1/device'), list(ctx, '/v1/agent')]);
    const [alerts, networks, hypervisors, restores, tenants, plans] = await Promise.all([
      maybe('alerts', () => list(ctx, '/v1/alert', { resolved: false })), maybe('recovery networks', () => list(ctx, '/v1/network')), maybe('hypervisors', () => list(ctx, '/v1/hypervisor')),
      maybe('restores', () => list(ctx, '/v1/restore/virt')), maybe('Microsoft 365 backups', () => list(ctx, '/v1/saas/tenant', {}, 'tenants')), maybe('subscriptions', () => list(ctx, '/v1/billing/subscription')),
    ]);
    const devices: Device[] = [], backups = new Map<string, System[]>();

    /* Whose is it? A client's id, '' when Slide knows none, null when it cannot be told: that is shown to nobody. */
    const boxOf = new Map(boxes.map((d) => [d.device_id, d])), agentOf = new Map(agents.map((a) => [a.agent_id, a])), hostOf = new Map((hypervisors ?? []).map((h) => [h.hypervisor_id, h]));
    const several = new Set([...boxes.filter((d) => d.multi_tenant === true).map((d) => d.device_id), ...agents.filter((a) => text(a.client_id) && text(a.client_id) !== text(boxOf.get(a.device_id)?.client_id)).map((a) => a.device_id)]);
    const owner = (a: Row): string => text(a.client_id) || (several.has(a.device_id) ? '' : text(boxOf.get(a.device_id)?.client_id));
    const byBox = (x: Row): string | null => text(x.client_id) || (several.has(x.device_id) ? null : text(boxOf.get(x.device_id)?.client_id));
    /** A hypervisor names no client itself; it belongs to that of the agent on the host. */
    const holder = (h: Row): string | null => { const a = agentOf.get(h.agent_id); return a ? owner(a) : byBox(h); };
    const place = (x: Row): { box: unknown; client: string | null } => {
      const a = agentOf.get(x.agent_id), h = hostOf.get(x.hypervisor_id);
      if (a) return { box: a.device_id, client: owner(a) };
      if (h) return { box: h.device_id, client: holder(h) };
      return { box: x.device_id, client: byBox(x) ?? (!x.agent_id && !x.hypervisor_id && /^device_/.test(text(x.alert_type)) ? text(boxOf.get(x.device_id)?.client_id) : null) };
    };
    const lost = hypervisors?.filter((h) => holder(h) === null).length; if (lost) notes.push(`${lost} ${lost === 1 ? 'hypervisor' : 'hypervisors'} left out (client unknown)`);
    /** Clients share this host, so a machine without a backup could be anybody's. */
    const mixed = (h: Row) => agents.some((a) => a.hypervisor === h.hypervisor_id && owner(a) !== holder(h));
    const bareGuests = hypervisors && await extra<Map<unknown, Row[]> | null>('virtual machines without a backup', async () => {
      const found = new Map<unknown, Row[]>();
      for (const h of hypervisors) if (Number(h.unprotected_guest_count) > 0 && holder(h) !== null && !mixed(h)) found.set(h.hypervisor_id, (await list(ctx, `/v1/hypervisor/${encodeURIComponent(String(h.hypervisor_id))}/vm`)).filter((v) => v.protected !== true));
      return found;
    }, null);

    /** What a box holds for one client. Of other clients' systems nothing may show, not even in an alert. */
    const held = (d: Row, client: string, mine: Row[]): Device['facts'] => {
      const ours = (x: Row) => { const at = place(x); return at.box === d.device_id && at.client === client; }, name = (x: Row) => { const a = agentOf.get(x.agent_id); return a && named(a); };
      const open = alerts?.filter(ours), late = new Set(open?.filter((a) => a.alert_type === 'agent_not_backing_up').map((a) => a.agent_id)), hosts = hypervisors?.filter((h) => h.device_id === d.device_id && holder(h) === client);
      // A machine with an agent of its own is backed up, though its host does not know.
      const covered = new Set(mine.flatMap((a) => [text(a.hostname), text(a.display_name)]).filter(Boolean).map((n) => n.toLowerCase().split('.')[0]));
      const naked = hosts?.flatMap((h) => { const n = Number(h.unprotected_guest_count) || 0; return mixed(h) ? (n ? [`${n} virtual ${n === 1 ? 'machine' : 'machines'} on ${text(h.display_name)}, which clients share`] : []) : (bareGuests?.get(h.hypervisor_id) ?? []).filter((v) => ![text(v.guest_os_info?.hostname), text(v.display_name)].some((x) => x && covered.has(x.toLowerCase().split('.')[0]))).map((v) => guest(v, text(h.display_name))); });
      const kind = mine.some((a) => a.agent_type !== 'nas' && !a.hypervisor) ? 'Image' : mine.some((a) => a.hypervisor) ? 'Virtual Machine' : mine.length ? 'File and Folder' : '', about = (line: (a: Row) => string) => mine.map(line).filter(Boolean).join('\n');
      return [
        known('', 'Backup Technology', 'Slide BCDR'), known('', 'Backup Type', kind), known('', 'Backup Window', shared(mine.map(windowOf))), known('', 'Backup Frequency', shared(mine.map(often))), known('', 'Local Retention Policy', shared(mine.map(retention))),
        known('', 'Offsite Provider', mine.some((a) => a.latest_cloud_snapshot || Number(a.cloud_storage_used_bytes) > 0) ? CLOUD : ''),
        ...backupFacts('Status', mine.map((a) => machine(a, late.has(a.agent_id)))),
        fact('Status', 'Alerts', open ? orNone(open.map((a) => alertLine(a, name(a)))) : '', LONG), fact('Status', 'Open alerts', open ? String(open.length) : several.has(d.device_id) || d.unresolved_alert_count === undefined ? '' : String(d.unresolved_alert_count), { volatile: true }),
        known('Status', 'Muted alerts', mine.length ? about(muted) || 'None' : '', LONG),
        fact('Status', 'Running restores', restores ? orNone(restores.filter(ours).map((v) => comma(name(v) || 'Restore', text(v.state), v.cpu_count && `${v.cpu_count} CPUs`, v.memory_in_mb && `${size(Number(v.memory_in_mb) * 2 ** 20)} memory`, text(v.ip_address)))) : '', LONG),
        (hosts ? known : fact)('Status', 'Hypervisors', (hosts ?? []).map((h) => comma(`${text(h.display_name)} (${HYPERVISORS[text(h.hypervisor_type)] ?? words(h.hypervisor_type)})`, `${h.protected_guest_count ?? 0} protected`, Number(h.unprotected_guest_count) > 0 && `${h.unprotected_guest_count} not protected`)).join('\n'), LONG),
        (bareGuests ? known : fact)('Status', 'Not protected', bareGuests && hosts?.length ? orNone(naked ?? []) : '', LONG),
        known(DR, 'Encryption key', encryption(mine), TEXT), known(DR, 'Recovery settings', about(restoreAs), TEXT), (networks ? known : fact)(DR, 'Recovery networks', '', TEXT),
      ];
    };
    for (const d of boxes) {
      const client = text(d.client_id), of = text(d.display_name) || text(d.hostname) || String(d.device_id), here = agents.filter((a) => a.device_id === d.device_id), at = `/v1/device/${encodeURIComponent(String(d.device_id))}`, res = d.resources as Row | undefined, crowd = several.has(d.device_id);
      const [net, vlans] = await Promise.all([extra<Row | null>(`network of ${of}`, async () => (await get(ctx, `${at}/network`)) as Row, null), crowd ? [] : maybe(`VLANs of ${of}`, async () => rows(await get(ctx, `${at}/vlan`), 'data'))]);
      const paid = plans?.filter((s) => s.device_id === d.device_id), sub = paid?.find((s) => s.status !== 'canceled') ?? paid?.[0], bill = plans ? known : fact, mine = here.filter((a) => owner(a) === client);
      backups.set(String(d.device_id), mine.map(system));
      devices.push({
        id: String(d.device_id), sourceId: client || none, name: of, layout: LAYOUTS.backup, serial: text(d.serial_number), names: [text(d.hostname)], importable: true,
        facts: [
          ...held(d, client, mine),
          known('Appliance', 'Model', text(d.hardware_model_name)), known('Appliance', 'Serial Number', text(d.serial_number)), known('Appliance', 'Hostname', text(d.hostname)), known('Appliance', 'IP address', ips(d), { volatile: true }), known('Appliance', 'Public IP address', text(d.public_ip_address), { volatile: true }), fact('Appliance', 'Network settings', network(net)),
          // VLANs and the totals of a shared box do not say whose they are.
          (vlans ? known : fact)('Appliance', 'VLANs', (vlans ?? []).map((v) => comma(`${v.vlan_tag} ${text(v.name)}`.trim(), v.network_mode === 'static' ? text(v.ip_address) : text(v.network_mode).toUpperCase())).join('\n'), { type: 'textarea', wide: true }), known('Appliance', 'Time zone', text(d.timezone)), known('Appliance', 'Service plan', text(d.service_model_name)),
          bill('Appliance', 'Subscription', sub ? plan(sub) : ''), bill('Appliance', 'In service since', dateOf(sub?.activated_at), { type: 'date' }), bill('Appliance', 'Service until', dateOf(sub?.cancel_at), { type: 'date', expiry: true }),
          known('Appliance', 'Hardware', comma(res?.cpu_count && `${res.cpu_count} CPUs`, size(res?.memory_total_bytes) && `${size(res?.memory_total_bytes)} memory`)), known('Appliance', 'Software version', comma(text(d.image_version), text(d.package_version) && `package ${text(d.package_version)}`, d.up_to_date === false && 'update available'), { volatile: true }),
          known('Appliance', 'Local storage', d.storage_total_bytes ? `${size(d.storage_used_bytes) || '0 GB'} used, ${size(d.storage_available_bytes) || '0 GB'} free` : '', { volatile: true }), known('Appliance', 'Offsite storage', size(crowd ? mine.reduce((n, a) => n + (Number(a.cloud_storage_used_bytes) || 0), 0) : d.cloud_agent_storage_used_bytes), { volatile: true }), known('Appliance', 'Warranty End', dateOf(d.device_warranty_expiration_date), { type: 'date', expiry: true }),
          known('Appliance', 'Remote backup', d.remote_backup_mode === 'fallback' ? 'Over the internet when the local network is out of reach' : d.remote_backup_mode === 'never' ? 'Only on the local network' : ''),
          known('Status', 'Protected data', crowd ? '' : size(d.total_agent_included_volume_used_bytes), { volatile: true }), known('Status', 'Connection', d.online === true ? 'Online' : d.online === false ? 'Offline' : '', { volatile: true }), known('Status', 'Last seen', dateOf(d.last_seen_at), { volatile: true }), known('Status', 'Running since', dateOf(d.booted_at), { volatile: true }),
          known('Status', 'Storage health', words(d.storage_health), { volatile: true }), known('Status', 'Service', words(d.service_status)),
        ],
      });
      for (const other of new Set(here.map(owner).filter((c) => c !== client))) {
        const theirs = here.filter((a) => owner(a) === other), id = `${d.device_id}:${other || none}`; backups.set(id, theirs.map(system));
        devices.push({ id, sourceId: other || none, name: 'Slide backup', layout: LAYOUTS.backup, serial: '', names: [], importable: true, facts: held(d, other, theirs) });
      }
    }
    // Not as networks of the client: a recovery network often has the range of the office it stands in for.
    for (const client of new Set((networks ?? []).map((n) => text(n.client_id)))) {
      const nets = networks!.filter((n) => text(n.client_id) === client), bridge = (n: Row) => { const d = boxOf.get(n.bridge_device_id); return !d ? 'a Slide Box' : text(d.client_id) === client ? text(d.display_name) || text(d.hostname) : 'a shared box'; };
      devices.push({
        id: `nets:${client || none}`, sourceId: client || none, name: 'Slide recovery networks', layout: LAYOUTS.backup, serial: '', names: [], importable: true,
        facts: [known('', 'Backup Technology', 'Slide BCDR'), known(DR, 'Recovery networks', nets.map((n) => recovery(n, bridge(n))).join('\n'), TEXT), known(DR, 'Site-to-site VPN', nets.flatMap((n) => (rows(n, 'ipsec_conns') as Row[]).map((c) => tunnel(n, c))).join('\n'), TEXT)],
      });
    }
    for (const t of tenants ?? []) {
      const id = String(t.tenant_id), of = text(t.primary_domain) || text(t.display_name) || id, google = /google/i.test(text(t.platform));
      const [more, apps] = await Promise.all([extra<Row | null>(`settings of ${of}`, async () => (await get(ctx, `/v1/saas/tenant/${encodeURIComponent(id)}`)) as Row, null), maybe(`workloads of ${of}`, () => list(ctx, '/v1/saas/application', { tenant_id: id }, 'applications'))]);
      const work = apps && workloads(apps), years = Number(more?.retention_years), set = more ? known : fact, runs = cron(more?.backup_schedule), about: Row = { ...t, ...more }, open = alerts?.filter((a) => a.tenant_id === t.tenant_id);
      devices.push({
        id: `saas:${id}`, sourceId: text(t.client_id) || none, name: `${google ? 'Google Workspace' : 'Microsoft 365'} backup ${of}`, layout: LAYOUTS.backup, serial: '', names: [], importable: true,
        facts: [
          known('', 'Backup Technology', 'Slide SaaS'), known('', 'Backup Type', google ? 'Google Workspace' : 'Microsoft 365'), known('', 'Offsite Provider', CLOUD), set('', 'Backup Window', runs.window), set('', 'Backup Frequency', runs.often),
          fact('Status', 'Backup health', work ? work.health : '', { volatile: true }), known('Status', 'Service', words(t.status)), known('Status', 'Paused until', msOf(about.paused_until) > Date.now() ? dateOf(about.paused_until) : '', { type: 'date' }),
          fact('Status', 'Alerts', open ? orNone(open.map((a) => alertLine(a))) : '', LONG), fact('Status', 'Open alerts', open ? String(open.length) : '', { volatile: true }),
          known('Cloud backup', 'Domain', text(t.primary_domain)), known('Cloud backup', 'Tenant ID', text(about.external_id)), set('Cloud backup', 'Time zone', text(more?.timezone)), set('Cloud backup', 'Retention', years > 0 ? `${years} ${years === 1 ? 'year' : 'years'}` : ''), set('Cloud backup', 'Auto-protect', more?.auto_protection_enabled === true ? (Array.isArray(more.auto_protect_types) && more.auto_protect_types.join(', ')) || 'On' : more?.auto_protection_enabled === false ? 'Off' : ''),
          fact('Cloud backup', 'Protected items', apps ? people(apps) : '', LONG), fact('Cloud backup', 'Workloads', work ? work.text : '', LONG), known('Cloud backup', 'Discovery', discovery(about), { volatile: true }),
        ],
      });
    }
    const sources = clients.map((c) => source(c.client_id, c.name));
    if (devices.some((d) => d.sourceId === none)) sources.push(source(none, 'No client in Slide'));
    const leave = (id: string) => !tenants && id.startsWith('saas:') || !networks && id.startsWith('nets:'), done = await finish(db, row, S, sources, devices, notes, leave);
    return { ...done, note: comma(done.note ?? '', await linkBackups(db, row.id, backups, leave)) || null };
  },
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v1/device'), { headers: bearer(ctx.credentials.apiKey ?? ''), query: { limit: 1 } });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'appliances') return (await list(ctx, '/v1/device')).map((d) => ({ kind: 'appliance', externalId: String(d.device_id), name: String(d.display_name || d.hostname || d.device_id), data: d }));
    if (syncKey === 'protected') {
      // Pulled objects are stored in clear, so not even the names of the passphrases go there.
      return (await list(ctx, '/v1/agent')).map(({ passphrases: _secret, ...a }) => ({ kind: 'protected-system', externalId: String(a.agent_id), name: String(a.display_name || a.hostname || a.agent_id), data: a }));
    }
    return [];
  },
};
export default slide;
