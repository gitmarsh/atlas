/* Datto BCDR REST API. Partner Portal > Admin > Integrations issues a public / secret key pair, sent as
   HTTP Basic auth. Assets (agents and shares) are listed per device and carry their last backup details. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { backupFacts, dateOf, fact, finish, LAYOUTS, msOf, optional, source, text, type Protected, type Row } from './assets.js';
import { collect } from './paging.js';

const PER_PAGE = 100;

function get(ctx: ConnectContext, path: string, query: Record<string, number>) {
  const basic = Buffer.from(`${ctx.credentials.publicKey ?? ''}:${ctx.credentials.secretKey ?? ''}`).toString('base64');
  return fetchJson(joinUrl(ctx.baseUrl, path), { headers: { Authorization: `Basic ${basic}` }, query });
}
/** Lists come back as {pagination, items}; some endpoints answer with a bare array, which has no further pages. */
function list(ctx: ConnectContext, path: string) {
  return collect(async (n) => {
    const res = await get(ctx, path, { _page: n + 1, _perPage: PER_PAGE });
    if (Array.isArray(res)) return { rows: rows(res), more: false };
    const totalPages = Number((res as { pagination?: { totalPages?: number } } | null)?.pagination?.totalPages ?? 1);
    return { rows: rows(res, 'items'), more: n + 1 < totalPages };
  });
}

const D = 'Datto', storage = (s: Row | undefined) => (s && Number(s.size) > 0 ? `${Math.round(Number(s.size) * 10) / 10} ${text(s.units)}` : '');
const machine = (a: Row): Protected => ({ name: text(a.name) || text(a.fqdn) || text(a.localIp), os: text(a.os), lastBackup: msOf(a.lastSnapshot), paused: a.isPaused === true, boots: msOf(a.lastScreenshotAttempt) ? a.lastScreenshotAttemptStatus === true : undefined });
/** Without an organization in the portal, the customer's name stands in for it. */
const owner = (d: Row) => (d.organizationId ? { id: String(d.organizationId), name: text(d.organizationName) || text(d.clientCompanyName) } : { id: `name:${text(d.clientCompanyName) || 'none'}`, name: text(d.clientCompanyName) || 'No organization' });

const datto: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), sources = new Map<string, string>(), devices: Device[] = [];
    for (const d of (await list(ctx, '/v1/bcdr/device')) as Row[]) {
      if (d.hidden === true) continue;
      const o = owner(d), machines = await extra(`protected systems of ${text(d.name)}`, () => list(ctx, `/v1/bcdr/device/${encodeURIComponent(String(d.serialNumber))}/asset`), []);
      sources.set(o.id, o.name);
      devices.push({
        id: String(d.serialNumber), sourceId: o.id, name: text(d.name) || String(d.serialNumber), layout: LAYOUTS.backup, serial: text(d.serialNumber), names: [], importable: true,
        facts: [
          fact('', 'Backup Technology', 'Datto BCDR'), fact('Appliance', 'Model', text(d.model)), fact('Appliance', 'Serial Number', text(d.serialNumber)), fact('Appliance', 'IP address', text(d.internalIP), { volatile: true }), fact('Appliance', 'Service plan', text(d.servicePlan)),
          fact('Appliance', 'Local storage', [storage(d.localStorageUsed) && `${storage(d.localStorageUsed)} used`, storage(d.localStorageAvailable) && `${storage(d.localStorageAvailable)} free`].filter(Boolean).join(', '), { volatile: true }), fact('Appliance', 'Offsite storage', storage(d.offsiteStorageUsed), { volatile: true }),
          fact('Appliance', 'Service until', dateOf(d.servicePeriod), { type: 'date', expiry: true }), fact('Appliance', 'Warranty End', dateOf(d.warrantyExpire), { type: 'date', expiry: true }),
          ...backupFacts('Status', (machines as Row[]).filter((a) => a.isArchived !== true).map(machine)), fact('Status', 'Last seen', dateOf(d.lastSeenDate), { volatile: true }), fact('Status', 'Open alerts', d.alertCount === undefined ? '' : String(d.alertCount), { volatile: true }),
          fact(D, 'Datto link', /^https:/.test(text(d.remoteWebUrl)) ? text(d.remoteWebUrl) : '', { type: 'url' }),
        ],
      });
    }
    return finish(db, row, D, [...sources].map(([id, name]) => source(id, name)), devices, notes);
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
