/* Pax8 marketplace API with OAuth2 client credentials. Endpoint paths follow Pax8's public developer docs;
   if your tenant differs, override config.baseUrl. */
import { clientCredentialsToken, bearer } from './oauth.js';
import { fetchJson, joinUrl } from '../http.js';
import type { Adapter, PulledObject, SyncContext, ConnectContext } from '../types.js';

async function token(ctx: ConnectContext) {
  return clientCredentialsToken(ctx, joinUrl(ctx.baseUrl, '/v1/oauth2/token'), 'pax8_api');
}

const pax8: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v1/companies'), { headers: bearer(await token(ctx)), query: { page: 1 } });
  },
  async pull(ctx: SyncContext, syncKey) {
    const headers = bearer(await token(ctx));
    const res = await fetchJson(joinUrl(ctx.baseUrl, syncKey === 'companies' ? '/v1/companies' : '/v1/subscriptions'), { headers, query: { page: 1 } });
    const list = ((res as { data?: unknown[] }).data ?? (Array.isArray(res) ? res : [])) as Record<string, unknown>[];
    return list.map((r) => ({ kind: syncKey === 'companies' ? 'company' : 'subscription', externalId: String(r.id), name: String(r.name ?? r.productName ?? r.id), data: r }) as PulledObject);
  },
};
export default pax8;
