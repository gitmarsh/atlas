/* Pax8 Partner API (https://devx.pax8.com): client credentials posted as JSON with an audience, zero-based pages. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { dateOf, fact, facts, finish, LAYOUTS, source, text, type Row } from './assets.js';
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
  /** A subscription becomes a license of the client that owns it. */
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), companies = await pax8.pull(ctx, 'companies');
    const devices = (await pax8.pull(ctx, 'subscriptions')).map(({ externalId, data }): Device => {
      const s = data as Row, name = text(s.productName) || `Subscription ${externalId}`, price = Number(s.price);
      return {
        id: externalId, sourceId: String(s.companyId), name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [], importable: /^(active|trial|pending)/i.test(text(s.status)),
        facts: [
          ...facts('', { 'Software / Product': name, 'License Type': text(s.billingTerm), 'Seats Purchased': text(s.quantity), Vendor: 'Pax8', Cost: price > 0 ? `${price.toFixed(2)} ${text(s.currencyCode)} per seat`.replace('  ', ' ') : '' }),
          fact('', 'Renewal Date', dateOf(s.commitmentTerm?.endDate ?? s.endDate), { type: 'date', expiry: true }), fact('Pax8', 'Start date', dateOf(s.startDate), { type: 'date' }), fact('Pax8', 'Subscription state', text(s.status)), fact('Pax8', 'Vendor subscription ID', text(s.vendorSubscriptionId)),
        ],
      };
    });
    return finish(db, row, 'Pax8', companies.map((c) => source(c.externalId, c.name)), devices);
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
