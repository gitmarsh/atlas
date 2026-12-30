/* Datto BCDR REST API. Partner Portal > Admin > Integrations issues a public / secret key pair, sent as HTTP Basic auth.
   An appliance becomes one asset, with its systems (agents and shares), alerts and running restores as text. SaaS
   Protection and the agents that back up straight to the cloud have no appliance: a record per domain, and one per
   client. Screenshot links are signed and people's addresses are theirs, so neither is copied. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { backupFacts, comma, dateOf, fact, finish, LAYOUTS, LONG, msOf, optional, orNone, source, text, type Protected, type Row } from './assets.js';
import { size } from './ninjaone-devices.js';
import { collect } from './paging.js';

const PER_PAGE = 100;

function get(ctx: ConnectContext, path: string, query: Record<string, number>) {
  const basic = Buffer.from(`${ctx.credentials.publicKey ?? ''}:${ctx.credentials.secretKey ?? ''}`).toString('base64');
  return fetchJson(joinUrl(ctx.baseUrl, path), { headers: { Authorization: `Basic ${basic}` }, query });
}
/** Lists come back as {pagination, items}; some endpoints answer with a bare array, which has no further pages. */
function list(ctx: ConnectContext, path: string, key = 'items'): Promise<Row[]> {
  return collect(async (n) => {
    const res = await get(ctx, path, { _page: n + 1, _perPage: PER_PAGE });
    if (Array.isArray(res)) return { rows: rows(res), more: false };
    const totalPages = Number((res as { pagination?: { totalPages?: number } } | null)?.pagination?.totalPages ?? 1);
    return { rows: rows(res, key), more: n + 1 < totalPages };
  });
}

const RETENTION: Record<string, string> = { ICR: 'Infinite Cloud Retention', TBR: 'Time-Based Retention' };
const D = 'Datto', CLOUD = 'Datto Cloud', storage = (s: Row | undefined) => (s && Number(s.size) > 0 ? `${Math.round(Number(s.size) * 10) / 10} ${text(s.units)}` : '');
const named = (label: string, list: unknown) => (Array.isArray(list) && list.length ? `${label} ${list.join(' ')}` : '');
const newest = (list: unknown, at: string): Row | undefined => (Array.isArray(list) ? (list as Row[]) : []).reduce<Row | undefined>((a, b) => (a && msOf(a[at]) >= msOf(b[at]) ? a : b), undefined);

function machine(a: Row): Protected {
  const last = newest(a.backups, 'timestamp'), share = text(a.type).toLowerCase() === 'share', check = last?.localVerification as Row | undefined, wrong = (Array.isArray(check?.errors) ? check.errors : []).map((e: Row) => text(e.errorMessage) || text(e.errorType)).filter(Boolean).join(' ');
  const mac = text(last?.advancedVerification?.protectedMachine?.mac);
  return {
    name: text(a.name) || text(a.fqdn) || text(a.localIp), os: text(a.os) || (share ? 'share' : ''), lastBackup: msOf(a.lastSnapshot), paused: a.isPaused === true, boots: msOf(a.lastScreenshotAttempt) ? a.lastScreenshotAttemptStatus === true : undefined,
    error: /fail|error/i.test(text(last?.backup?.status)) ? text(last!.backup.errorMessage) || 'failed' : undefined, trouble: wrong || /fail|error/i.test(text(check?.status)) ? [`check failed${wrong ? ` (${wrong.replace(/\s+/g, ' ').slice(0, 160)})` : ''}`] : [],
    details: [text(a.localIp), named('backs up', a.protectedVolumeNames), named('not backed up', a.unprotectedVolumeNames), Number(a.localSnapshots) > 0 ? `${a.localSnapshots} local backups` : '', dateOf(a.latestOffsite) && `offsite ${dateOf(a.latestOffsite)}`, text(a.agentVersion) && `agent ${text(a.agentVersion)}`, mac && `MAC ${mac}`],
  };
}
/** Without an organization in the portal, the customer's name stands in for it. */
const owner = (d: Row) => (d.organizationId ? { id: String(d.organizationId), name: text(d.organizationName) || text(d.clientCompanyName) } : { id: `name:${text(d.clientCompanyName) || 'none'}`, name: text(d.clientCompanyName) || 'No organization' });

/** Agents that back up straight to the cloud: Endpoint Backup, and the older Cloud Continuity for PCs. */
const endpoint = (a: Row): Protected => ({
  name: text(a.hostname) || text(a.name), os: '', lastBackup: msOf(a.lastBackup), paused: false, boots: a.screenshotSuccess === true ? true : undefined, error: newest(a.last10Backups, 'timestamp')?.backupStatus === false ? 'failed' : undefined,
  details: [`${text(a.smbiosVendor)} ${text(a.smbiosName)}`.trim(), text(a.externalIp), text(a.macAddress) && `MAC ${text(a.macAddress)}`],
});
const continuity = (a: Row): Protected => ({ name: text(a.hostname), os: '', lastBackup: msOf(a.lastSnapshot), paused: false, boots: msOf(a.lastScreenshot) ? a.screenshotSuccess === true : undefined, details: [text(a.protectedMachine?.mac) && `MAC ${text(a.protectedMachine.mac)}`] });

/** "User: 14, 2 Paused": how many of each kind, without saying who. */
function seatLines(seats: Row[]): string {
  const kinds = new Map<string, Map<string, number>>();
  for (const s of seats) { const kind = text(s.seatType) || 'Other', states = kinds.get(kind) ?? new Map<string, number>(), state = text(s.seatState) || 'Active'; states.set(state, (states.get(state) ?? 0) + 1); kinds.set(kind, states); }
  return [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, states]) => `${kind}: ${comma(String(states.get('Active') ?? 0), ...[...states].filter(([s]) => s !== 'Active').map(([s, n]) => `${n} ${s}`))}`).join('\n');
}
function workloads(apps: Row[]): string {
  const types = apps.flatMap((x) => (Array.isArray(x.items) ? (x.items as Row[]) : [x])).flatMap((c) => rows(c, 'suites') as Row[]).flatMap((s) => rows(s, 'appTypes') as Row[]);
  return types.map((t) => ({ t, h: newest(t.backupHistory, 'endTime') })).filter(({ h }) => h && Number(h.activeServiceCount) > 0).map(({ t, h }) => `${text(t.appType).replace(/^(Office365|GoogleApps|GoogleWorkspace)(?=[A-Z])/, '')}: ${Number(h!.activeServiceWithBackupCount ?? 0)} of ${h!.activeServiceCount} backed up`).join('\n');
}

const datto: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), sources = new Map<string, string>(), devices: Device[] = [], unread: string[] = [];
    const add = (o: { id: string; name: string }, d: Omit<Device, 'sourceId' | 'layout' | 'names' | 'importable'>) => { if (!sources.get(o.id)) sources.set(o.id, o.name); devices.push({ ...d, sourceId: o.id, layout: LAYOUTS.backup, names: [], importable: true }); };
    /** A list that does not answer: its records stay as they are instead of counting as removed. */
    const product = async (what: string, prefix: string, load: () => Promise<Row[]>) => { const got = await extra<Row[] | null>(what, load, null); if (!got) unread.push(prefix); return got ?? []; };

    for (const d of await list(ctx, '/v1/bcdr/device')) {
      if (d.hidden === true) continue;
      const at = `/v1/bcdr/device/${encodeURIComponent(String(d.serialNumber))}`, of = text(d.name) || String(d.serialNumber);
      const [found, alerts, restores] = await Promise.all([
        extra<Row[] | null>(`protected systems of ${of}`, () => list(ctx, `${at}/asset`), null),
        Number(d.alertCount) > 0 ? extra<Row[] | null>(`alerts of ${of}`, () => list(ctx, `${at}/alert`), null) : d.alertCount === undefined ? null : [],
        extra<Row[] | null>(`restores of ${of}`, () => list(ctx, `${at}/vm-restores`), null),
      ]);
      const live = found?.filter((a) => a.isArchived !== true) ?? [], old = found?.filter((a) => a.isArchived === true) ?? [], names = new Map((found ?? []).map((a) => [a.assetId, text(a.name)]));
      const offsite = Number(d.offsiteStorageUsed?.size) > 0 || live.some((a) => msOf(a.latestOffsite));
      add(owner(d), {
        id: String(d.serialNumber), name: of, serial: text(d.serialNumber),
        facts: [
          fact('', 'Backup Technology', 'Datto BCDR'), fact('', 'Backup Type', live.length ? (live.every((a) => text(a.type).toLowerCase() === 'share') ? 'File and Folder' : 'Image') : ''), fact('', 'Offsite Provider', offsite ? CLOUD : ''),
          fact('Appliance', 'Model', text(d.model)), fact('Appliance', 'Serial Number', text(d.serialNumber)), fact('Appliance', 'IP address', text(d.internalIP), { volatile: true }), fact('Appliance', 'Service plan', text(d.servicePlan)),
          fact('Appliance', 'Local storage', comma(storage(d.localStorageUsed) && `${storage(d.localStorageUsed)} used`, storage(d.localStorageAvailable) && `${storage(d.localStorageAvailable)} free`), { volatile: true }), fact('Appliance', 'Offsite storage', storage(d.offsiteStorageUsed), { volatile: true }), fact('Appliance', 'Offsite location', text(d.region?.location)),
          fact('Appliance', 'Managed disk', storage(d.totalManagedDisk), { volatile: true }), fact('Appliance', 'In service since', dateOf(d.registrationDate), { type: 'date' }), fact('Appliance', 'Service until', dateOf(d.servicePeriod), { type: 'date', expiry: true }), fact('Appliance', 'Warranty End', dateOf(d.warrantyExpire), { type: 'date', expiry: true }),
          ...(found ? backupFacts('Status', live.map(machine)) : []), fact('Status', 'Protected data', storage(d.protectedSpace), { volatile: true }), fact('Status', 'Archived systems', old.map((a) => comma(text(a.name), dateOf(a.lastSnapshot) && `last backup ${dateOf(a.lastSnapshot)}`)).join('\n'), LONG),
          fact('Status', 'Last seen', dateOf(d.lastSeenDate), { volatile: true }), fact('Status', 'Running since', Number(d.uptime) > 0 ? dateOf(Date.now() - Number(d.uptime) * 1000) : '', { volatile: true }),
          fact('Status', 'Open alerts', d.alertCount === undefined ? '' : String(d.alertCount), { volatile: true }), fact('Status', 'Alerts', alerts ? orNone(alerts.map((a) => comma(text(a.type), dateOf(a.dateTriggered) && `since ${dateOf(a.dateTriggered)}`))) : '', LONG), fact('Status', 'Open tickets', d.activeTickets === undefined ? '' : String(d.activeTickets), { volatile: true }),
          fact('Status', 'Running restores', restores ? orNone(restores.map((v) => comma(names.get(v.assetId) || `Restore ${text(v.restoreId)}`, v.cpuCount && `${v.cpuCount} CPUs`, v.ramSize && `${size(Number(v.ramSize) * 2 ** 20)} memory`, text(v.networkName) && `network ${text(v.networkName)}`))) : '', LONG),
          fact(D, 'Datto link', /^https:/.test(text(d.remoteWebUrl)) ? text(d.remoteWebUrl) : '', { type: 'url' }),
        ],
      });
    }

    const perCustomer = new Map<string, Promise<[Row[] | null, Row[] | null]>>();
    for (const d of await product('SaaS Protection', 'saas:', () => list(ctx, '/v1/saas/domains'))) {
      const id = text(d.saasCustomerId), of = text(d.domain) || text(d.saasCustomerName) || text(d.organizationName) || id, stats = (d.backupStats ?? {}) as Row, all = Number(stats.activeServicesCount ?? 0), google = /google/i.test(text(d.productType));
      if (!perCustomer.has(id)) perCustomer.set(id, Promise.all([extra<Row[] | null>(`seats of ${of}`, () => list(ctx, `/v1/saas/${encodeURIComponent(id)}/seats`), null), extra<Row[] | null>(`workloads of ${of}`, () => list(ctx, `/v1/saas/${encodeURIComponent(id)}/applications`), null)]));
      const [seats, apps] = await perCustomer.get(id)!;
      add(owner({ ...d, clientCompanyName: d.saasCustomerName }), {
        id: `saas:${id}:${text(d.domain)}`, name: `SaaS Protection ${of}`, serial: '',
        facts: [
          fact('', 'Backup Technology', 'Datto SaaS Protection'), fact('', 'Backup Type', google ? 'Google Workspace' : 'Microsoft 365'), fact('', 'Offsite Provider', CLOUD),
          fact('Status', 'Backup health', all ? `${Number(stats.activeServicesWithRecentBackupCount ?? 0)} of ${all} services backed up in 24 hours` : 'Nothing protected', { volatile: true }),
          fact('Cloud backup', 'Domain', text(d.domain)), fact('Cloud backup', 'Retention', RETENTION[text(d.retentionType)] ?? text(d.retentionType)), fact('Cloud backup', 'Seats', d.seatsUsed === undefined ? '' : `${d.seatsUsed} used`, { volatile: true }), fact('Cloud backup', 'Protected items', seats ? orNone([seatLines(seats)].filter(Boolean)) : '', LONG), fact('Cloud backup', 'Workloads', apps ? orNone([workloads(apps)].filter(Boolean)) : '', LONG),
        ],
      });
    }

    const kinds = [
      { prefix: 'dtc:', name: 'Datto Endpoint Backup', of: endpoint, found: await product('Endpoint Backup', 'dtc:', () => list(ctx, '/v1/dtc/assets')) },
      { prefix: 'cc4pc:', name: 'Datto Cloud Continuity', of: continuity, found: (await product('Cloud Continuity', 'cc4pc:', () => list(ctx, '/v1/bcdr/agent', 'clients'))).flatMap((c) => (rows(c, 'agents') as Row[]).map((a): Row => ({ ...a, organizationId: c.organizationId, organizationName: c.organizationName, clientCompanyName: c.clientName }))) },
    ];
    for (const k of kinds) {
      const per = new Map<string, { o: { id: string; name: string }; list: Row[] }>();
      for (const a of k.found) { const o = owner(a), g = per.get(o.id) ?? { o, list: [] }; g.list.push(a); per.set(o.id, g); }
      for (const g of per.values()) add(g.o, { id: k.prefix + g.o.id, name: k.name, serial: '', facts: [fact('', 'Backup Technology', k.name), fact('', 'Backup Type', 'Image'), fact('', 'Offsite Provider', CLOUD), ...backupFacts('Status', g.list.map(k.of))] });
    }
    return finish(db, row, D, [...sources].map(([id, name]) => source(id, name)), devices, notes, (id) => unread.some((p) => id.startsWith(p)));
  },
  async test(ctx) {
    await get(ctx, '/v1/bcdr/device', { _page: 1, _perPage: 1 });
  },
  async pull(ctx, syncKey) {
    const devices = await list(ctx, '/v1/bcdr/device');
    if (syncKey === 'appliances') return devices.map((d) => ({ kind: 'appliance', externalId: String(d.serialNumber), name: String(d.name ?? d.serialNumber), data: d }));
    const out: PulledObject[] = [];
    for (const d of devices) {
      for (const a of await list(ctx, `/v1/bcdr/device/${encodeURIComponent(String(d.serialNumber))}/asset`)) {
        out.push({ kind: 'protected-agent', externalId: `${d.serialNumber}/${a.volume ?? a.name}`, name: String(a.name ?? a.volume), data: { deviceSerialNumber: d.serialNumber, ...a } });
      }
    }
    return out;
  },
};
export default datto;
