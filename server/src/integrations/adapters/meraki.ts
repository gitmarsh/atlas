/* Cisco Meraki Dashboard API v2-style key auth (X-Cisco-Meraki-API-Key). Verified shape: documented public API. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter } from '../types.js';
import type { PulledObject, SyncContext } from '../types.js';

const header = (key: string) => ({ 'X-Cisco-Meraki-API-Key': key, 'Accept': 'application/json' });

const meraki: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/organizations'), { headers: header(ctx.credentials.apiKey ?? '') });
  },
  async pull(ctx, syncKey) {
    const h = header(ctx.credentials.apiKey ?? '');
    if (syncKey === 'organizations') {
      return rows(await fetchJson(joinUrl(ctx.baseUrl, '/organizations'), { headers: h })).map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.name ?? o.id), data: o }));
    }
    const out: PulledObject[] = [];
    for (const org of rows(await fetchJson(joinUrl(ctx.baseUrl, '/organizations'), { headers: h }))) {
      if (syncKey === 'networks') {
        for (const n of rows(await fetchJson(joinUrl(ctx.baseUrl, `/organizations/${org.id}/networks`), { headers: h }))) out.push({ kind: 'network', externalId: String(n.id), name: String(n.name ?? n.id), data: n });
      } else if (syncKey === 'devices') {
        for (const d of rows(await fetchJson(joinUrl(ctx.baseUrl, `/organizations/${org.id}/devices`), { headers: h }))) out.push({ kind: 'device', externalId: String(d.serial ?? d.id), name: String(d.name || d.model || d.serial), data: { organizationId: org.id, ...d } });
      }
    }
    return out;
  },
};
export default meraki;
