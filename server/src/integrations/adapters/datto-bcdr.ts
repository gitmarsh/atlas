/* Datto BCDR REST API. Partner Portal > Admin > Integrations issues a public / secret key pair, sent as
   HTTP Basic auth. Assets (agents and shares) are listed per device and carry their last backup details. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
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

const datto: Adapter = {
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
