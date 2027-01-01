/* Cisco Meraki Dashboard API v1 (https://developer.cisco.com/meraki/api-v1/): API key sent as Bearer.
   With several organizations each one is mapped to a client; with a single one, its networks are.
   An organization can limit the API to certain addresses. One that refuses is left out: the others still arrive. */
import type { Device, LayoutSpec } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import { sources } from '../sources.js';
import { all } from '../../db.js';
import { ConnectError, type Adapter, type PulledObject } from '../types.js';
import { fact, facts, finish, LAYOUTS, optional, source, text, type Row } from './assets.js';
import { get, inOrg, list, pool } from './meraki-api.js';
import { deviceFacts, links, orgFacts, readLicenses, readOrg, readSite } from './meraki-config.js';
import { syncMerakiNetworks } from './meraki-networks.js';

const BY_TYPE: Record<string, LayoutSpec> = { appliance: LAYOUTS.firewall, switch: LAYOUTS.switch, wireless: LAYOUTS.wireless, camera: LAYOUTS.camera, cellularGateway: LAYOUTS.cellular, sensor: LAYOUTS.sensor };
const TYPE_NAMES: Record<string, string> = { appliance: 'Security appliance', switch: 'Switch', wireless: 'Access point', camera: 'Camera', cellularGateway: 'Cellular gateway', sensor: 'Sensor' };
const M = 'Meraki', ORGS_AT_ONCE = 3, SITES_AT_ONCE = 4;

/** `address` is where an appliance is reached, which mostly has no address of its own in the LAN. */
function toDevice(d: Row, sourceId: string, net: Row | undefined, status: Row | undefined, address: string, more: Device['facts']): Device {
  const layout = BY_TYPE[text(d.productType)] ?? LAYOUTS.network, model = text(d.model), maker = [LAYOUTS.firewall, LAYOUTS.switch, LAYOUTS.wireless].includes(layout);
  return {
    id: String(d.serial), sourceId, name: text(d.name) || `${model} ${text(d.mac)}`.trim() || String(d.serial), layout, serial: text(d.serial), names: [], importable: true,
    facts: [
      ...(maker ? [fact('Hardware', 'Manufacturer', 'Cisco Meraki')] : []),
      fact('Hardware', 'Model', maker ? model : model && `Cisco Meraki ${model}`, { aliases: ['Device Model', 'Manufacturer / Platform', 'Make / Model'] }),
      fact('Hardware', 'Serial Number', text(d.serial), { aliases: ['Service tag'] }), fact('Hardware', 'Device type', TYPE_NAMES[text(d.productType)] ?? ''), fact('Hardware', 'IMEI', text(d.imei)),
      fact('Network', 'MAC address', text(d.mac)), fact('Network', 'Management IP', text(d.lanIp) || address, { aliases: ['Management IP Address/URL', 'IP address'], volatile: true }),
      fact('Network', 'Firmware Version', text(d.firmware) === 'Not running configured version' ? '' : text(d.firmware), { aliases: ['Firmware'] }),
      fact('Assignment', 'Location', text(d.address).replace(/\s*\n\s*/g, ', ')),
      ...facts(M, { 'Meraki network': text(net?.name), 'Meraki tags': Array.isArray(d.tags) ? d.tags.join(', ') : '' }), fact(M, 'Meraki link', text(net?.url), { type: 'url' }), fact(M, 'Meraki connection', text(status?.status), { volatile: true }), ...more,
    ],
  };
}

const meraki: Adapter = {
  async test(ctx) {
    await get(ctx, '/organizations');
  },
  async pull(ctx, syncKey) {
    const orgs = await list(ctx, '/organizations');
    if (syncKey === 'organizations') return orgs.map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.name ?? o.id), data: o }));
    const out: PulledObject[] = [];
    for (const org of orgs) {
      if (syncKey === 'networks') for (const n of await list(ctx, `/organizations/${org.id}/networks`)) out.push({ kind: 'network', externalId: String(n.id), name: String(n.name ?? n.id), data: n });
      else if (syncKey === 'devices') for (const d of await list(ctx, `/organizations/${org.id}/devices`)) out.push({ kind: 'device', externalId: String(d.serial), name: String(d.name || d.model || d.serial), data: { organizationId: org.id, ...d } });
    }
    return out;
  },
  async sync(db, row, key) {
    if (key === 'networks') return await syncMerakiNetworks(db, row);
    if (key !== 'assets') return null;
    const base = contextFor(row), notes: string[] = [], extra = optional(notes), orgs = await list(base, '/organizations'), single = orgs.length === 1;
    const from = orgs.map((o) => source(o.id, o.name)), devices: Device[] = [], read = new Set<string>(), unread: string[] = [], refused: ConnectError[] = [];
    const clients = new Map((await sources(db, row.id)).map((s) => [s.external_id, s.client_id])), mapped = (id: string) => !!(clients.get(id) ?? row.company_id);
    await pool(orgs, ORGS_AT_ONCE, async (org) => {
      const id = String(org.id), ctx = inOrg(base, id);
      let nets: Map<string, Row>, found: Row[];
      try {
        nets = new Map((await list(ctx, `/organizations/${id}/networks`)).map((n) => [String(n.id), n]));
        found = await list(ctx, `/organizations/${id}/devices`);
      } catch (e) {
        if (!(e instanceof ConnectError) || (e.status !== 403 && e.status !== 404)) throw e;
        refused.push(e); notes.push(`${text(org.name) || id} was left out (${e.message})`);
        return;
      }
      for (const x of [id, ...nets.keys()]) read.add(x);
      if (single) for (const n of nets.values()) from.push(source(n.id, n.name));
      const of = (d: Row) => (single && nets.has(String(d.networkId)) ? String(d.networkId) : id), mine = found.filter((d) => mapped(of(d))), at = (n: Row) => mine.filter((d) => String(d.networkId) === String(n.id));
      // What belongs to no client is only counted, so nothing more is asked about it.
      const about = mine.length || mapped(id) ? await readOrg(ctx, mine, extra) : null, sites = new Map<string, (d: Row) => Device['facts']>();
      const status = new Map((about ? await extra('device availability', () => list(ctx, `/organizations/${id}/devices/availabilities`), []) : []).map((s) => [String(s.serial), s]));
      if (about) await pool([...nets.values()].filter((n) => at(n).length), SITES_AT_ONCE, async (n) => { sites.set(String(n.id), await readSite(ctx, n, at(n), about, nets, extra)); });
      for (const d of found) {
        const more = about && mapped(of(d)) ? [...deviceFacts(d, about, org.licensing?.model === 'per-device'), ...(sites.get(String(d.networkId))?.(d) ?? [])] : [];
        devices.push(toDevice(d, of(d), nets.get(String(d.networkId)), status.get(String(d.serial)), (about && d.productType === 'appliance' && links(d, about).find((a) => a.v4)?.address) || '', more));
      }
      const suffix = single ? '' : ` ${text(org.name)}`, record = { sourceId: id, serial: '', names: [], importable: true };
      const licenses = await readLicenses(ctx, org, suffix, extra), self = about && mapped(id) ? orgFacts(org, about) : undefined;
      if (licenses) for (const l of licenses) devices.push({ ...record, ...l, layout: LAYOUTS.license }); else unread.push(`license:${id}`);
      if (self) devices.push({ ...record, id: `organization:${id}`, name: `Cisco Meraki${suffix}`, layout: LAYOUTS.cloud, same: { label: 'Account / Tenant ID', value: id }, facts: self }); else unread.push(`organization:${id}`);
    });
    if (refused.length && !read.size) throw refused[0]!;
    // What could not be read is neither changed nor marked as gone: an organization that refused, licenses, the organization itself.
    const kept = new Set((await all<{ external_id: string; source_id: string }>(db, 'SELECT external_id, source_id FROM asset_links WHERE integration_id = ?', row.id))
      .filter((l) => refused.length > 0 && !read.has(l.source_id) || unread.some((x) => l.external_id === x || l.external_id.startsWith(`${x}:`))).map((l) => l.external_id));
    // The same trouble at many sites is one note.
    const often = new Map<string, number>();
    for (const n of notes) often.set(n, (often.get(n) ?? 0) + 1);
    return await finish(db, row, M, from, devices, [...often].map(([n, x]) => (x > 1 ? `${n}, ${x} times` : n)), (id) => kept.has(id));
  },
};
export default meraki;
