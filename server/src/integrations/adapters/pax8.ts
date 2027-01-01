/* Pax8 Partner API (https://devx.pax8.com): client credentials posted as JSON with an audience, zero-based pages.
   What the partner pays (`partnerCost`) is never kept: the client portal can show licenses. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError, type Adapter, type ConnectContext } from '../types.js';
import { comma, dateOf, fact, finish, known, LAYOUTS, optional, source, text, type Row } from './assets.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { collect } from './paging.js';

const AT_ONCE = 4, DAY = 86400e3;

async function get(ctx: ConnectContext, path: string, query: Record<string, string | number> = {}) {
  const token = await clientCredentialsToken(ctx, joinUrl(ctx.baseUrl, '/v1/token'), { audience: 'https://api.pax8.com' }, 'json');
  return await fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(token), query });
}

/** The day as Pax8 writes it; converting it to another time zone could move it. */
const day = (v: unknown) => dateOf(text(v).slice(0, 10));
const plus = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const BILLED: Record<string, string> = { monthly: 'billed monthly', annual: 'billed yearly', '2-year': 'billed every 2 years', '3-year': 'billed every 3 years', 'one-time': 'billed once' };
const billed = (s: Row) => BILLED[text(s.billingTerm).toLowerCase()] ?? text(s.billingTerm);
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** When seats and term can be changed around the end of the commitment. */
function changeWindow(rule: Row, ends: string): string {
  const before = rule.renewalWindowDaysBeforeTermEnd, after = rule.renewalWindowDaysAfterTermEnd;
  if (typeof before !== 'number' || typeof after !== 'number' || !ends) return '';
  if (!before && !after) return `On ${ends}, when the term ends`;
  return `${plus(ends, -before)} to ${plus(ends, after)} (${comma(before ? `${days(before)} before` : '', after ? `${days(after)} after` : '').replace(', ', ' and ')} the term ends)`;
}
function cancellation(rule: Row): string {
  const { allowForEarlyCancellation: early, cancellationFeeApplied: fee, allowForQuantityDecrease: fewer } = rule;
  const cancel = early === false ? 'Cannot be cancelled before the term ends' : early === true ? `Can be cancelled early${fee === true ? ', for a fee' : fee === false ? ', without a fee' : ''}` : '';
  return [cancel, fewer === false ? 'Seats cannot be reduced during the term' : fewer === true ? 'Seats can be reduced during the term' : ''].filter(Boolean).join('. ');
}

/** `product` and `rules` are undefined when Pax8 gave no answer; then what is there stays. */
function toDevice(id: string, s: Row, product: Row | undefined, rules: Row[] | undefined, today: string): Device {
  const name = text(s.productName) || `Subscription ${id}`, status = text(s.status), price = Number(s.price), ends = day(s.endDate), term = (s.commitmentTerm ?? {}) as Row, committed = day(term.endDate);
  const gone = /^(cancelled|converted)$/i.test(status), over = gone || (!!ends && ends < today), last = !!ends && ends <= committed;
  const rule = rules && (rules.find((r) => text(r.id) && text(r.id) === text(term.id)) ?? (rules.filter((r) => text(r.term) === text(term.term)).length === 1 ? rules.find((r) => text(r.term) === text(term.term)) : undefined));
  // A subscription without a commitment, or one that is over, has no rules; with one, only the answer tells.
  const ruled = (label: string, value: string) => (rules || over || !text(term.term) ? known : fact)('Pax8', label, over ? '' : value);
  const date = { type: 'date' as const }, dead = { ...date, expiry: true }, of = product ? known : fact;
  return {
    id, sourceId: String(s.companyId), name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [],
    importable: !over && /^(active|activated|trial|pending(?!cancel))/i.test(status),
    over: over ? `${gone ? status : 'Ended'}${ends ? ` (ended ${ends})` : ''}` : '',
    facts: [
      fact('', 'Software / Product', name), known('', 'License Type', comma(text(term.term), billed(s)).replace(/^billed (.)/, (_, c: string) => `Billed ${c}`)), known('', 'Seats Purchased', text(s.quantity)),
      of('', 'Vendor', text(product?.vendorName)), known('', 'Client price', price > 0 ? comma(`${price.toFixed(2)} ${text(s.currencyCode)}`.trim(), billed(s)) : ''), known('', 'Cost', ''), // its old name
      // Pax8 sets an end date when somebody cancels, and for trials. One that ends does not renew.
      known('', 'Renewal Date', over || last ? '' : committed, dead), known('', 'Ends on', over ? '' : ends, dead),
      known('Pax8', 'Subscribed since', day(s.createdDate), date), known('Pax8', 'Start date', '', date), // that one moved with every change of the subscription
      ruled('Renews automatically', rule?.autoRenew === true ? (last ? `No, it ends on ${ends}` : 'Yes') : rule?.autoRenew === false ? 'No' : ''), ruled('Change window', rule ? changeWindow(rule, committed) : ''), ruled('Cancellation terms', rule ? cancellation(rule) : ''),
      known('Pax8', 'Subscription state', status), known('Pax8', 'Vendor subscription ID', text(s.vendorSubscriptionId)), of('Pax8', 'Vendor SKU', text(product?.vendorSku)), of('Pax8', 'Pax8 SKU', text(product?.sku)), fact('Pax8', 'Bought through', 'Pax8'),
    ],
  };
}

/** One question per product, a few at a time. A product that left the catalog is no reason to stop; a refusal is. */
async function each(ids: Set<string>, load: (id: string) => Promise<unknown>): Promise<void> {
  const queue = [...ids];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) await load(id).catch((e: Error) => { if (e instanceof ConnectError && e.status === 404) return; queue.length = 0; throw e; });
  }));
}

const pax8: Adapter = {
  async test(ctx) {
    await get(ctx, '/v1/companies', { page: 0, size: 1 });
  },
  /** A subscription becomes a license of the client that owns it. */
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), today = new Date().toISOString().slice(0, 10);
    const companies = await pax8.pull(ctx, 'companies'), subscriptions = await pax8.pull(ctx, 'subscriptions');
    const clients = new Map((await sources(db, row.id)).map((s) => [s.external_id, s.client_id])), mine = subscriptions.map((s) => s.data as Row).filter((s) => text(s.productId) && (clients.get(String(s.companyId)) ?? row.company_id) && !/^(cancelled|converted)$/i.test(text(s.status)));
    // Asked anew in every run: Pax8 calls these rules dynamic.
    const products = new Map<string, Row>(), rules = new Map<string, Row[]>(), path = (id: string) => `/v1/products/${encodeURIComponent(id)}`;
    await extra('vendors and SKUs', () => each(new Set(mine.map((s) => text(s.productId))), async (id) => products.set(id, (await get(ctx, path(id))) as Row)), undefined);
    await extra('commitment rules', () => each(new Set(mine.filter((s) => s.commitmentTerm).map((s) => text(s.productId))), async (id) => rules.set(id, rows(await get(ctx, `${path(id)}/dependencies`), 'commitmentDependencies'))), undefined);
    const devices = subscriptions.map(({ externalId, data }) => { const s = data as Row, product = text(s.productId); return toDevice(externalId, s, products.get(product), rules.get(product), today); });
    return await finish(db, row, 'Pax8', companies.map((c) => source(c.externalId, c.name)), devices, notes);
  },
  async pull(ctx, syncKey) {
    const companies = syncKey === 'companies';
    const all = await collect(async (n) => {
      // Pax8 names no order of its own, and without one rows can move between pages.
      const res = await get(ctx, companies ? '/v1/companies' : '/v1/subscriptions', { page: n, size: 200, sort: companies ? 'name' : 'createdDate,asc' });
      const totalPages = Number((res as { page?: { totalPages?: number } } | null)?.page?.totalPages ?? 1);
      return { rows: rows(res, 'content'), more: n + 1 < totalPages };
    });
    return all.map(({ partnerCost: _cost, provisioningDetails: _order, ...r }) => ({ kind: companies ? 'company' : 'subscription', externalId: String(r.id), name: String(r.name ?? r.productName ?? r.id), data: r }));
  },
};
export default pax8;
