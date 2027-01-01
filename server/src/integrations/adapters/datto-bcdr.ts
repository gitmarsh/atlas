/* Datto BCDR REST API (https://api.datto.com/v1/api/spec/raw). Partner Portal > Admin > Integrations issues a public / secret key pair, sent as HTTP Basic auth.
   An appliance becomes one asset, with its systems (agents and shares), alerts and running restores as text. SaaS
   Protection and the agents that back up straight to the cloud have no appliance: a record per domain, and one per
   client. Screenshot links are signed, people's addresses are theirs and an agent code pairs a machine: none is copied. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { linkBackups, type System } from '../backup-links.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { AWAY_HOURS, backupFacts, comma, dateOf, fact, finish, known, LAYOUTS, LONG, msOf, optional, orNone, source, text, words, type Protected, type Row } from './assets.js';
import { size } from './ninjaone-devices.js';
import { collect } from './paging.js';

const PER_PAGE = 100;

async function get(ctx: ConnectContext, path: string, query: Record<string, number>) {
  const basic = Buffer.from(`${ctx.credentials.publicKey ?? ''}:${ctx.credentials.secretKey ?? ''}`).toString('base64');
  return await fetchJson(joinUrl(ctx.baseUrl, path), { headers: { Authorization: `Basic ${basic}` }, query });
}
/** Lists come back as {pagination, items}. Some endpoints answer with a bare array that says nothing about pages: after a
    full one the next is asked for, until the same rows come again. For one row, `items` may be that row. */
async function list(ctx: ConnectContext, path: string, key = 'items'): Promise<Row[]> {
  let before = '';
  return await collect(async (n) => {
    const res = await get(ctx, path, { _page: n + 1, _perPage: PER_PAGE }), total = (x: unknown) => Number((x as Row | null)?.pagination?.totalPages ?? 1);
    if (Array.isArray(res)) {
      const got = rows(res) as Row[], same = JSON.stringify(got.map((r) => r.volume ?? r.name ?? r)), again = n > 0 && same === before; before = same;
      return { rows: again ? [] : got, more: !again && (got.length === PER_PAGE || got.some((r) => total(r) > n + 1)) };
    }
    const one = (res as Row | null)?.[key];
    return { rows: one && typeof one === 'object' && !Array.isArray(one) ? [one as Row] : rows(res, key), more: n + 1 < total(res) };
  });
}

const RETENTION: Record<string, string> = { ICR: 'Infinite Cloud Retention', TBR: 'Time-Based Retention' };
const D = 'Datto', CLOUD = 'Datto Cloud', storage = (s: Row | undefined) => (s && Number(s.size) > 0 ? `${Math.round(Number(s.size) * 10) / 10} ${text(s.units)}` : '');
const named = (label: string, list: unknown) => (Array.isArray(list) && list.length ? `${label} ${list.join(' ')}` : '');
const newest = (list: unknown, at: string): Row | undefined => (Array.isArray(list) ? (list as Row[]) : []).reduce<Row | undefined>((a, b) => (a && msOf(a[at]) >= msOf(b[at]) ? a : b), undefined);

/** Computers that are switched off at night and at weekends. */
const PC = /windows (xp|vista|7|8|10|11)\b|mac ?os/i;
function machine(a: Row): Protected {
  const last = newest(a.backups, 'timestamp'), share = text(a.type).toLowerCase() === 'share', check = last?.localVerification as Row | undefined, wrong = (Array.isArray(check?.errors) ? check.errors : []).map((e: Row) => text(e.errorMessage) || text(e.errorType)).filter(Boolean).join(' ');
  const mac = text(a.protectedMachine?.mac);
  return {
    name: text(a.name) || text(a.fqdn) || text(a.localIp), os: text(a.os) || (share ? 'share' : ''), lastBackup: msOf(a.lastSnapshot), paused: a.isPaused === true, boots: msOf(a.lastScreenshotAttempt) ? a.lastScreenshotAttemptStatus === true : undefined,
    error: /fail|error/i.test(text(last?.backup?.status)) ? text(last!.backup.errorMessage) || 'failed' : undefined, trouble: wrong || /fail|error/i.test(text(check?.status)) ? [`check failed${wrong ? ` (${wrong.replace(/\s+/g, ' ').slice(0, 160)})` : ''}`] : [],
    details: [text(a.localIp), named('backs up', a.protectedVolumeNames), named('not backed up', a.unprotectedVolumeNames), Number(a.localSnapshots) > 0 ? `${a.localSnapshots} local backups` : '', dateOf(a.latestOffsite) && `offsite ${dateOf(a.latestOffsite)}`, text(a.agentVersion) && `agent ${text(a.agentVersion)}`, mac && `MAC ${mac}`],
    hours: PC.test(text(a.os)) ? AWAY_HOURS : undefined,
  };
}
/** A share is a folder, not a machine with a record of its own. */
const systems = (list: Row[]): System[] => list.filter((a) => text(a.type).toLowerCase() !== 'share').map((a) => ({ serial: text(a.protectedMachine?.serial), macs: [text(a.protectedMachine?.mac), text(a.macAddress)], names: [text(a.hostname), text(a.name), text(a.fqdn)].filter(Boolean) }));
/** Without an organization in the portal, the customer's name stands in for it. */
const owner = (d: Row) => (d.organizationId ? { id: String(d.organizationId), name: text(d.organizationName) || text(d.clientCompanyName) } : { id: `name:${text(d.clientCompanyName) || 'none'}`, name: text(d.clientCompanyName) || 'No organization' });

/** The products behind direct-to-cloud. Their texts in `type` are not documented, so an unknown one is shown as it comes. */
const product = (a: Row): string => { const t = text(a.type); return /azure/i.test(t) ? 'Datto Backup for Microsoft Azure' : /disaster|\bdr\b/i.test(t) ? 'Datto Endpoint Backup with Disaster Recovery' : /pcs?\b/i.test(t) ? 'Datto Endpoint Backup for PCs' : !t || /endpoint|server|dtc|direct/i.test(t) ? 'Datto Endpoint Backup' : words(t); };
/** Agents that back up straight to the cloud: the Endpoint Backups, and the older Cloud Continuity for PCs. The unit of
    `protectedVolume` is not documented: what is no plausible number of bytes is left out. */
const endpoint = (a: Row): Protected => ({
  name: text(a.hostname) || text(a.name), os: '', lastBackup: msOf(a.lastBackup), paused: /paused/i.test(text(a.status)), hours: /pcs?\b/i.test(text(a.type)) ? AWAY_HOURS : undefined, boots: a.screenshotSuccess === true ? true : undefined, error: newest(a.last10Backups, 'timestamp')?.backupStatus === false ? 'failed' : undefined,
  details: [text(a.status) && `status ${text(a.status)}`, Number(a.protectedVolume) >= 2 ** 30 && `${size(a.protectedVolume)} protected`, `${text(a.smbiosVendor)} ${text(a.smbiosName)}`.trim(), text(a.externalIp), text(a.macAddress) && `MAC ${text(a.macAddress)}`].map((d) => d || ''),
});
const continuity = (a: Row): Protected => ({ name: text(a.hostname), os: '', lastBackup: msOf(a.lastSnapshot), paused: false, hours: AWAY_HOURS, boots: msOf(a.lastScreenshot) ? a.screenshotSuccess === true : undefined, details: [text(a.protectedMachine?.mac) && `MAC ${text(a.protectedMachine.mac)}`] });

const GOOGLE = /google/i;
/** "User: 14, 2 Paused": how many of each kind, without saying who. */
function seatLines(seats: Row[]): string {
  const kinds = new Map<string, Map<string, number>>();
  for (const s of seats) { const kind = text(s.seatType) || 'Other', states = kinds.get(kind) ?? new Map<string, number>(), state = text(s.seatState) || 'Active'; states.set(state, (states.get(state) ?? 0) + 1); kinds.set(kind, states); }
  return [...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([kind, states]) => `${kind}: ${comma(String(states.get('Active') ?? 0), ...[...states].filter(([s]) => s !== 'Active').map(([s, n]) => `${n} ${s}`))}`).join('\n');
}
/** The applications of a customer: each answer wraps its own list. */
const reports = (apps: Row[]) => apps.flatMap((x) => (Array.isArray(x.items) ? (x.items as Row[]) : [x]));
/** Of a customer with both Microsoft and Google, only the suite this record is about. */
function workloads(apps: Row[], google: boolean): string {
  const types = reports(apps).flatMap((c) => rows(c, 'suites') as Row[]).filter((s) => !text(s.suiteType) || GOOGLE.test(text(s.suiteType)) === google).flatMap((s) => rows(s, 'appTypes') as Row[]);
  return types.map((t) => ({ t, h: newest(t.backupHistory, 'endTime') })).filter(({ h }) => h && Number(h.activeServiceCount) > 0).map(({ t, h }) => `${text(t.appType).replace(/^(Office365|GoogleApps|GoogleWorkspace)(?=[A-Z])/, '')}: ${Number(h!.activeServiceWithBackupCount ?? 0)} of ${h!.activeServiceCount} backed up`).join('\n');
}

const datto: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), sources = new Map<string, string>(), devices: Device[] = [], unread: string[] = [], backups = new Map<string, System[] | null>();
    const add = (o: { id: string; name: string }, d: Omit<Device, 'sourceId' | 'layout' | 'names' | 'importable'>) => { if (!sources.get(o.id)) sources.set(o.id, o.name); devices.push({ ...d, sourceId: o.id, layout: LAYOUTS.backup, names: [], importable: true }); };
    /** A list that does not answer: its records stay as they are instead of counting as removed. */
    const answer = async (what: string, prefix: string, load: () => Promise<Row[]>) => { const got = await extra<Row[] | null>(what, load, null); if (!got) unread.push(prefix); return got ?? []; };

    for (const d of await list(ctx, '/v1/bcdr/device')) {
      if (d.hidden === true) continue;
      const at = `/v1/bcdr/device/${encodeURIComponent(String(d.serialNumber))}`, of = text(d.name) || String(d.serialNumber);
      const [found, alerts, restores] = await Promise.all([
        extra<Row[] | null>(`protected systems of ${of}`, () => list(ctx, `${at}/asset`), null),
        extra<Row[] | null>(`alerts of ${of}`, () => list(ctx, `${at}/alert`), null),
        extra<Row[] | null>(`restores of ${of}`, () => list(ctx, `${at}/vm-restores`), null),
      ]);
      const live = found?.filter((a) => a.isArchived !== true) ?? [], old = found?.filter((a) => a.isArchived === true) ?? [], names = new Map((found ?? []).map((a) => [a.assetId, text(a.name)]));
      const offsite = Number(d.offsiteStorageUsed?.size) > 0 || live.some((a) => msOf(a.latestOffsite));
      backups.set(String(d.serialNumber), found && systems(live));
      add(owner(d), {
        id: String(d.serialNumber), name: of, serial: text(d.serialNumber),
        facts: [
          known('', 'Backup Technology', 'Datto BCDR'), (found ? known : fact)('', 'Backup Type', live.length ? (live.every((a) => text(a.type).toLowerCase() === 'share') ? 'File and Folder' : 'Image') : ''), (found ? known : fact)('', 'Offsite Provider', offsite ? CLOUD : ''),
          known('Appliance', 'Model', text(d.model)), known('Appliance', 'Serial Number', text(d.serialNumber)), known('Appliance', 'IP address', text(d.internalIP), { volatile: true }), known('Appliance', 'Service plan', text(d.servicePlan)),
          known('Appliance', 'Local storage', comma(storage(d.localStorageUsed) && `${storage(d.localStorageUsed)} used`, storage(d.localStorageAvailable) && `${storage(d.localStorageAvailable)} free`), { volatile: true }), known('Appliance', 'Offsite storage', storage(d.offsiteStorageUsed), { volatile: true }), known('Appliance', 'Offsite location', text(d.region?.location)),
          known('Appliance', 'Managed disk', storage(d.totalManagedDisk), { volatile: true }), known('Appliance', 'In service since', dateOf(d.registrationDate), { type: 'date' }), known('Appliance', 'Service until', dateOf(d.servicePeriod), { type: 'date', expiry: true }), known('Appliance', 'Warranty End', dateOf(d.warrantyExpire), { type: 'date', expiry: true }),
          ...(found ? backupFacts('Status', live.map(machine)) : []), known('Status', 'Protected data', storage(d.protectedSpace), { volatile: true }), (found ? known : fact)('Status', 'Archived systems', old.map((a) => comma(text(a.name), dateOf(a.lastSnapshot) && `last backup ${dateOf(a.lastSnapshot)}`)).join('\n'), LONG),
          known('Status', 'Last seen', dateOf(d.lastSeenDate), { volatile: true }), known('Status', 'Running since', Number(d.uptime) > 0 ? dateOf(Date.now() - Number(d.uptime) * 1000) : '', { volatile: true }),
          known('Status', 'Alerts in the last 24 hours', d.alertCount === undefined ? '' : String(d.alertCount), { volatile: true }), known('Status', 'Open alerts', '', { volatile: true }), fact('Status', 'Alerts', alerts ? orNone(alerts.map((a) => comma(text(a.type), dateOf(a.dateTriggered) && `since ${dateOf(a.dateTriggered)}`))) : '', LONG), known('Status', 'Open tickets', d.activeTickets === undefined ? '' : String(d.activeTickets), { volatile: true }),
          fact('Status', 'Running restores', restores ? orNone(restores.map((v) => comma(names.get(v.assetId) || `Restore ${text(v.restoreId)}`, v.cpuCount && `${v.cpuCount} CPUs`, v.ramSize && `${size(Number(v.ramSize) * 2 ** 20)} memory`, text(v.networkName) && `network ${text(v.networkName)}`))) : '', LONG),
          known(D, 'Datto link', /^https:/.test(text(d.remoteWebUrl)) ? text(d.remoteWebUrl) : '', { type: 'url' }),
        ],
      });
    }

    const perCustomer = new Map<string, Promise<[Row[] | null, Row[] | null]>>();
    // Microsoft first, so that the same domain at both keeps the id it had.
    const domains = (await answer('SaaS Protection', 'saas:', () => list(ctx, '/v1/saas/domains'))).sort((a, b) => Number(GOOGLE.test(text(a.productType))) - Number(GOOGLE.test(text(b.productType)))), ids = new Set<string>();
    for (const d of domains) {
      const id = text(d.saasCustomerId), of = text(d.domain) || text(d.saasCustomerName) || text(d.organizationName) || id, stats = (d.backupStats ?? {}) as Row, all = Number(stats.activeServicesCount ?? 0), google = GOOGLE.test(text(d.productType)), others = domains.filter((o) => text(o.saasCustomerId) === id), alike = others.filter((o) => GOOGLE.test(text(o.productType)) === google).length;
      if (!perCustomer.has(id)) perCustomer.set(id, Promise.all([extra<Row[] | null>(`seats of ${of}`, () => list(ctx, `/v1/saas/${encodeURIComponent(id)}/seats`), null), extra<Row[] | null>(`workloads of ${of}`, () => list(ctx, `/v1/saas/${encodeURIComponent(id)}/applications`), null)]));
      const [seats, apps] = await perCustomer.get(id)!, used = (apps ?? []).length ? reports(apps!).reduce((n, c) => n + (Number(c.usedBytes) || 0), 0) : 0, plain = `saas:${id}:${text(d.domain)}`, own = !ids.has(plain) ? plain : google ? `${plain}:google` : `${plain}:${text(d.externalSubscriptionId)}`;
      if (ids.has(own)) continue; ids.add(own);
      /** Seats and storage are counted per customer, not per domain: without a word they would be added up. */
      const whole = (v: string) => v && (others.length > 1 ? `${v} (whole customer)` : v), wide = (v: string, n: number) => orNone([n > 1 && v && `Whole customer, ${n} domains`, v].filter((l): l is string => !!l));
      add(owner({ ...d, clientCompanyName: d.saasCustomerName }), {
        id: own, name: `SaaS Protection ${of}`, serial: '',
        facts: [
          known('', 'Backup Technology', 'Datto SaaS Protection'), known('', 'Backup Type', google ? 'Google Workspace' : 'Microsoft 365'), known('', 'Offsite Provider', CLOUD),
          known('Status', 'Backup health', all ? `${Number(stats.activeServicesWithRecentBackupCount ?? 0)} of ${all} services backed up in 24 hours` : 'Nothing protected', { volatile: true }),
          known('Cloud backup', 'Domain', text(d.domain)), known('Cloud backup', 'Retention', RETENTION[text(d.retentionType)] ?? text(d.retentionType)), known('Cloud backup', 'Seats', d.seatsUsed === undefined ? '' : `${d.seatsUsed} used`, { volatile: true }), fact('Cloud backup', 'Protected items', seats ? wide(seatLines(seats), others.length) : '', LONG), fact('Cloud backup', 'Workloads', apps ? wide(workloads(apps, google), alike) : '', LONG),
          known('Cloud backup', 'Subscription ID', text(d.externalSubscriptionId)), (seats ? known : fact)('Cloud backup', 'Billable seats', seats?.some((x) => x.billable !== undefined) ? whole(String(seats.filter((x) => /^(1|true)$/i.test(String(x.billable))).length)) : '', { volatile: true }), (apps ? known : fact)('Cloud backup', 'Cloud storage used', whole(size(used)), { volatile: true }),
        ],
      });
    }

    const kinds = [
      { prefix: 'dtc:', name: 'Datto direct-to-cloud backup', product, of: endpoint, found: await answer('Endpoint Backup', 'dtc:', () => list(ctx, '/v1/dtc/assets')) },
      { prefix: 'cc4pc:', name: 'Datto Cloud Continuity', product: () => 'Datto Cloud Continuity', of: continuity, found: (await answer('Cloud Continuity', 'cc4pc:', () => list(ctx, '/v1/bcdr/agent', 'clients'))).flatMap((c) => (rows(c, 'agents') as Row[]).map((a): Row => ({ ...a, organizationId: c.organizationId, organizationName: c.organizationName, clientCompanyName: c.clientName }))) },
    ];
    for (const k of kinds) {
      const per = new Map<string, { o: { id: string; name: string }; list: Row[] }>();
      for (const a of k.found) { const o = owner(a), g = per.get(o.id) ?? { o, list: [] }; g.list.push(a); per.set(o.id, g); }
      for (const g of per.values()) {
        const products = [...new Set(g.list.map(k.product))].sort(); backups.set(k.prefix + g.o.id, systems(g.list));
        add(g.o, { id: k.prefix + g.o.id, name: products.length === 1 ? products[0]! : k.name, serial: '', facts: [known('', 'Backup Technology', products.join(' / ')), known('', 'Backup Type', 'Image'), known('', 'Offsite Provider', CLOUD), ...backupFacts('Status', g.list.map((a) => { const m = k.of(a); return products.length > 1 ? { ...m, details: [k.product(a), ...m.details!] } : m; }))] });
      }
    }
    const leave = (id: string) => unread.some((p) => id.startsWith(p)), done = await finish(db, row, D, [...sources].map(([id, name]) => source(id, name)), devices, notes, leave);
    return { ...done, note: comma(done.note ?? '', await linkBackups(db, row.id, backups, leave)) || null };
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
