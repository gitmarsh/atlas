/* Cisco Meraki Dashboard API v1 (https://developer.cisco.com/meraki/api-v1/): API key sent as Bearer. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { bearer } from './oauth.js';

const get = (ctx: ConnectContext, path: string, query?: Record<string, number>) => fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(ctx.credentials.apiKey ?? ''), query });

const meraki: Adapter = {
  async test(ctx) {
    await get(ctx, '/organizations');
  },
  async pull(ctx, syncKey) {
    const orgs = rows(await get(ctx, '/organizations'));
    if (syncKey === 'organizations') return orgs.map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.name ?? o.id), data: o }));
    const out: PulledObject[] = [];
    for (const org of orgs) {
      if (syncKey === 'networks') {
        for (const n of rows(await get(ctx, `/organizations/${org.id}/networks`, { perPage: 1000 }))) out.push({ kind: 'network', externalId: String(n.id), name: String(n.name ?? n.id), data: n });
      } else if (syncKey === 'devices') {
        for (const d of rows(await get(ctx, `/organizations/${org.id}/devices`, { perPage: 1000 }))) out.push({ kind: 'device', externalId: String(d.serial), name: String(d.name || d.model || d.serial), data: { organizationId: org.id, ...d } });
      }
    }
    return out;
  },
};
export default meraki;
