/* Cisco Meraki Dashboard API v1 (https://developer.cisco.com/meraki/api-v1/): API key sent as Bearer.
   With several organizations each one is mapped to a client; with a single one, its networks are.
   An organization can limit the API to certain addresses. One that refuses is left out: the others still arrive. */
import type { Device, LayoutSpec } from '../asset-sync.js';
import { fetchJson, joinUrl, rows } from '../http.js';
import { contextFor } from '../runner.js';
import { all } from '../../db.js';
import { ConnectError, type Adapter, type ConnectContext, type PulledObject } from '../types.js';
import { dateOf, fact, facts, finish, LAYOUTS, optional, source, text, type Row } from './assets.js';
import { bearer } from './oauth.js';
import { syncMerakiNetworks } from './meraki-networks.js';
import { collect } from './paging.js';

const PAGE = 1000;
export const get = (ctx: ConnectContext, path: string, query?: Record<string, number | string | undefined>) => fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(ctx.credentials.apiKey ?? ''), query }).catch((e: unknown) => {
  if (e instanceof ConnectError && e.status === 403 && /\bIP\b|subnet/i.test(e.message)) throw new ConnectError(`${e.message} Allow the public address of the server Atlas runs on in Meraki, under Organization › Settings, or send Atlas through a proxy that is allowed (ATLAS_PROXY)`, 403);
  throw e;
});
/** Lists go on after the last `id` seen. */
export function list(ctx: ConnectContext, path: string, id: string) {
  let after: string | undefined;
  return collect(async () => {
    const got = rows(await get(ctx, path, { perPage: PAGE, startingAfter: after }));
    after = got.length ? String(got[got.length - 1]![id]) : undefined;
    return { rows: got, more: got.length === PAGE };
  });
}

const BY_TYPE: Record<string, LayoutSpec> = { appliance: LAYOUTS.firewall, switch: LAYOUTS.switch, wireless: LAYOUTS.wireless, camera: LAYOUTS.camera, cellularGateway: LAYOUTS.cellular };
const TYPE_NAMES: Record<string, string> = { appliance: 'Security appliance', switch: 'Switch', wireless: 'Access point', camera: 'Camera', cellularGateway: 'Cellular gateway', sensor: 'Sensor' };
const M = 'Meraki';

function toDevice(d: Row, sourceId: string, net: Row | undefined, status: Row | undefined): Device {
  const layout = BY_TYPE[text(d.productType)] ?? LAYOUTS.network, model = text(d.model), maker = [LAYOUTS.firewall, LAYOUTS.switch, LAYOUTS.wireless].includes(layout);
  return {
    id: String(d.serial), sourceId, name: text(d.name) || `${model} ${text(d.mac)}`.trim() || String(d.serial), layout, serial: text(d.serial), names: [], importable: true,
    facts: [
      ...(maker ? [fact('Hardware', 'Manufacturer', 'Cisco Meraki')] : []),
      fact('Hardware', 'Model', maker ? model : model && `Cisco Meraki ${model}`, { aliases: ['Device Model', 'Manufacturer / Platform', 'Make / Model'] }),
      fact('Hardware', 'Serial Number', text(d.serial), { aliases: ['Service tag'] }), fact('Hardware', 'Device type', TYPE_NAMES[text(d.productType)] ?? ''), fact('Hardware', 'IMEI', text(d.imei)),
      fact('Network', 'MAC address', text(d.mac)), fact('Network', 'Management IP', text(d.lanIp), { aliases: ['Management IP Address/URL', 'IP address'], volatile: true }),
      fact('Network', 'Firmware Version', text(d.firmware) === 'Not running configured version' ? '' : text(d.firmware), { aliases: ['Firmware'] }),
      fact('Assignment', 'Location', text(d.address).replace(/\s*\n\s*/g, ', ')),
      ...facts(M, { 'Meraki network': text(net?.name), 'Meraki tags': Array.isArray(d.tags) ? d.tags.join(', ') : '' }), fact(M, 'Meraki link', text(net?.url), { type: 'url' }), fact(M, 'Meraki connection', text(status?.status), { volatile: true }),
    ],
  };
}

const meraki: Adapter = {
  async test(ctx) {
    await get(ctx, '/organizations');
  },
  async pull(ctx, syncKey) {
    const orgs = await list(ctx, '/organizations', 'id');
    if (syncKey === 'organizations') return orgs.map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.name ?? o.id), data: o }));
    const out: PulledObject[] = [];
    for (const org of orgs) {
      if (syncKey === 'networks') for (const n of await list(ctx, `/organizations/${org.id}/networks`, 'id')) out.push({ kind: 'network', externalId: String(n.id), name: String(n.name ?? n.id), data: n });
      else if (syncKey === 'devices') for (const d of await list(ctx, `/organizations/${org.id}/devices`, 'serial')) out.push({ kind: 'device', externalId: String(d.serial), name: String(d.name || d.model || d.serial), data: { organizationId: org.id, ...d } });
    }
    return out;
  },
  async sync(db, row, key) {
    if (key === 'networks') return syncMerakiNetworks(db, row);
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), orgs = await list(ctx, '/organizations', 'id'), single = orgs.length === 1;
    const sources = orgs.map((o) => source(o.id, o.name)), devices: Device[] = [], read = new Set<string>();
    let refused: ConnectError | null = null;
    for (const org of orgs) {
      let nets: Map<string, Row>, found: Row[];
      try {
        nets = new Map((await list(ctx, `/organizations/${org.id}/networks`, 'id')).map((n) => [String(n.id), n as Row]));
        found = await list(ctx, `/organizations/${org.id}/devices`, 'serial');
      } catch (e) {
        if (!(e instanceof ConnectError) || (e.status !== 403 && e.status !== 404)) throw e;
        refused = e; notes.push(`${text(org.name) || org.id} was left out (${e.message})`);
        continue;
      }
      for (const id of [String(org.id), ...nets.keys()]) read.add(id);
      if (single) for (const n of nets.values()) sources.push(source(n.id, n.name));
      const status = new Map((await extra('device availability', () => list(ctx, `/organizations/${org.id}/devices/availabilities`, 'serial'), [])).map((s) => [String(s.serial), s as Row]));
      for (const d of found) devices.push(toDevice(d, single && nets.has(String(d.networkId)) ? String(d.networkId) : String(org.id), nets.get(String(d.networkId)), status.get(String(d.serial))));
      const lic = (await extra('license overview', () => get(ctx, `/organizations/${org.id}/licenses/overview`), null)) as Row | null, counts = Object.values((lic?.licensedDeviceCounts ?? {}) as Record<string, number>);
      if (lic?.expirationDate) devices.push({ id: `license:${org.id}`, sourceId: String(org.id), name: `Cisco Meraki licensing${single ? '' : ` ${text(org.name)}`}`, layout: LAYOUTS.license, serial: '', names: [], importable: true,
        facts: [...facts('', { 'Software / Product': 'Cisco Meraki', 'License Type': 'Co-termination', Vendor: 'Cisco Meraki', 'Seats Purchased': counts.length ? String(counts.reduce((a, b) => a + b, 0)) : '' }), fact('', 'Renewal Date', dateOf(lic.expirationDate), { type: 'date', expiry: true })] });
    }
    if (refused && !read.size) throw refused;
    // What an organization that refused has here is neither changed nor marked as gone.
    const kept = new Set(refused ? all<{ external_id: string; source_id: string }>(db, 'SELECT external_id, source_id FROM asset_links WHERE integration_id = ?', row.id).filter((l) => !read.has(l.source_id)).map((l) => l.external_id) : []);
    return finish(db, row, M, sources, devices, notes, (id) => kept.has(id));
  },
};
export default meraki;
