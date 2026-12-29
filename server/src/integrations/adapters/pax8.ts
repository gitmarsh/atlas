/* Pax8 Partner API (https://devx.pax8.com): client credentials posted as JSON with an audience, zero-based pages. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext } from '../types.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { collect } from './paging.js';

async function page(ctx: ConnectContext, path: string, n: number, size: number) {
  const token = await clientCredentialsToken(ctx, joinUrl(ctx.baseUrl, '/v1/token'), { audience: 'https://api.pax8.com' }, 'json');
  return fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(token), query: { page: n, size } });
}

const pax8: Adapter = {
  async test(ctx) {
    await page(ctx, '/v1/companies', 0, 1);
  },
  async pull(ctx, syncKey) {
    const companies = syncKey === 'companies';
    const all = await collect(async (n) => {
      const res = await page(ctx, companies ? '/v1/companies' : '/v1/subscriptions', n, 200);
      const totalPages = Number((res as { page?: { totalPages?: number } } | null)?.page?.totalPages ?? 1);
      return { rows: rows(res, 'content'), more: n + 1 < totalPages };
    });
    return all.map((r) => ({ kind: companies ? 'company' : 'subscription', externalId: String(r.id), name: String(r.name ?? r.productName ?? r.id), data: r }));
  },
};
export default pax8;
