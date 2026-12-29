/* NinjaOne API v2 with OAuth2 client credentials. Set config.baseUrl to your region
   (https://eu.ninjarmm.com, https://us1.ninjarmm.com, https://ca1.ninjarmm.com, ...). Endpoint paths follow the
   published v2 API; confirm the scope string against your NinjaOne app registration. */
import { clientCredentialsToken, bearer } from './oauth.js';
import { fetchJson, joinUrl } from '../http.js';
import type { Adapter, PulledObject } from '../types.js';
import type { SyncContext, ConnectContext } from '../types.js';

async function token(ctx: ConnectContext) {
  return clientCredentialsToken(ctx, `${ctx.baseUrl.replace(/\/$/, '')}/ws/oauth/token`, 'monitoring-manage');
}

const ninja: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v2/organizations'), { headers: bearer(await token(ctx)) });
  },
  async pull(ctx: SyncContext, syncKey) {
    const headers = bearer(await token(ctx));
    if (syncKey === 'organizations') return rowsOf(await fetchJson(joinUrl(ctx.baseUrl, '/v2/organizations'), { headers }), 'organization');
    if (syncKey === 'devices') return rowsOf(await fetchJson(joinUrl(ctx.baseUrl, '/v2/devices'), { headers }), 'device');
    if (syncKey === 'software') return rowsOf(await fetchJson(joinUrl(ctx.baseUrl, '/v2/software'), { headers }), 'software');
    return [];
  },
};
function rowsOf(res: unknown, kind: string): PulledObject[] {
  const list = Array.isArray(res) ? res : ((res as { results?: unknown[] }).results ?? []);
  return (list as Record<string, unknown>[]).map((r) => ({ kind, externalId: String(r.id ?? r.id), name: String(r.name ?? r.systemName ?? r.deviceName ?? r.id), data: r }));
}
export default ninja;
