/* How Atlas asks Meraki: pages, pace, who it says it is, and where the key may go.
   The rules are those of https://developer.cisco.com/meraki/api-v1/ (pagination, rate-limit, user-agents-overview, authorization). */
import { afterEach, expect, it, vi } from 'vitest';
import { get, inOrg, list, PACE } from '../integrations/adapters/meraki-api.js';
import { keepsKey } from '../integrations/proxy.js';
import { PROVIDERS } from '../integrations/providers.js';

type Rec = Record<string, any>;
const ctx = { id: 'i1', provider: 'meraki', baseUrl: 'https://api.meraki.com/api/v1', config: {}, credentials: { apiKey: 'k' } };
const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers });
function stub(answer: (u: URL) => Response) {
  const calls: { url: URL; headers: Rec; at: number }[] = [];
  vi.stubGlobal('fetch', async (u: URL | string, init: Rec = {}) => { const url = new URL(String(u)); calls.push({ url, headers: init.headers, at: Date.now() }); return answer(url); });
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); Object.assign(PACE, { perSecond: 5, burst: 10 }); });

it('goes on where the Link header says, with the key only to the address of the connection', async () => {
  const calls = stub((u) => (u.searchParams.get('startingAfter') === 'token-2'
    ? json([{ serial: 'Q3' }], { Link: '<https://n1.meraki.com/api/v1/organizations/1/devices?perPage=1000>; rel=first' })
    : json([{ serial: 'Q1' }, { serial: 'Q2' }], { Link: '<https://n1.meraki.com/api/v1/organizations/1/devices?perPage=1000>; rel=first, <https://n1.meraki.com/api/v1/organizations/1/devices?perPage=1000&startingAfter=token-2>; rel=next' })));
  expect((await list(ctx, '/organizations/1/devices')).map((d) => d.serial)).toEqual(['Q1', 'Q2', 'Q3']);
  expect(calls.map((c) => c.url.host)).toEqual(['api.meraki.com', 'api.meraki.com']);
  expect(calls[0]!.url.searchParams.get('perPage')).toBe('1000');
});

it('reads the newer answers with items, and takes no other answer for an empty list', async () => {
  stub(() => json({ items: [{ staticRouteId: '1' }], meta: { counts: { items: { total: 1, remaining: 0 } } } }));
  expect(await list(ctx, '/organizations/1/switch/routing/staticRoutes')).toEqual([{ staticRouteId: '1' }]);
  stub(() => json({ message: 'come back later' }));
  await expect(list(ctx, '/organizations/1/devices')).rejects.toThrow('did not answer with a list');
});

it('says who it is', async () => {
  const calls = stub(() => json([]));
  await get(ctx, '/organizations');
  expect(calls[0]!.headers['User-Agent']).toMatch(/^[A-Za-z]+\/\d+\.\d+ [A-Za-z]+$/);
});

it('asks each organization at its own pace', async () => {
  expect(PACE.perSecond + PACE.burst + 1).toBeLessThanOrEqual(20); // what Meraki allows in the first second
  Object.assign(PACE, { perSecond: 20, burst: 2 });
  const calls = stub(() => json([])), ask = (org: string, n: number) => Array.from({ length: n }, () => get(inOrg(ctx, org), `/organizations/${org}/x`));
  await Promise.all([...ask('pace-1', 7), ...ask('pace-2', 1)]);
  const at = (org: string) => calls.filter((c) => c.url.pathname.includes(org)).map((c) => c.at - calls[0]!.at);
  expect(at('pace-1')).toHaveLength(7);
  expect(at('pace-1')[6]).toBeGreaterThanOrEqual(180); // three at once, then one every 50 ms
  expect(at('pace-2')[0]).toBeLessThan(40);
});

it('gives the key to another host of Meraki, and to nobody else', async () => {
  const to = (u: string, from = 'https://api.meraki.com/api/v1/organizations') => keepsKey(new URL(from), new URL(u));
  for (const u of ['https://n149.meraki.com/api/v1/x', 'https://api.meraki.ca/x', 'https://api.meraki.cn/x', 'https://api.meraki.in/x', 'https://api.gov-meraki.com/x']) expect(to(u)).toBe(true);
  for (const u of ['http://n149.meraki.com/x', 'https://n149.meraki.com:8443/x', 'https://notmeraki.com/x', 'https://meraki.com.evil.test/x', 'https://evil.test/meraki.com', 'https://meraki.com@evil.test/x', 'https://meraki.io/x']) expect(to(u)).toBe(false);
  expect(to('https://n149.meraki.com/x', 'https://api.example.test/x')).toBe(false);
  expect(to('https://api.example.test/y', 'https://api.example.test/x')).toBe(true);
});

it('follows a redirect inside Meraki with the key, and one that leads away without it', async () => {
  const calls = stub((u) => (u.pathname.endsWith('/organizations') ? new Response(null, { status: 308, headers: { Location: 'https://n149.meraki.com/api/v1/moved' } })
    : u.pathname.endsWith('/moved') ? new Response(null, { status: 302, headers: { Location: 'https://evil.test/here' } }) : json([{ id: '1' }])));
  expect(await get(ctx, '/organizations')).toEqual([{ id: '1' }]);
  expect(calls.map((c) => [c.url.host, c.headers.Authorization])).toEqual([['api.meraki.com', 'Bearer k'], ['n149.meraki.com', 'Bearer k'], ['evil.test', undefined]]);
});

it('links to a page of the documentation that exists', () => {
  expect(PROVIDERS.find((p) => p.code === 'meraki')!.docs).toBe('https://developer.cisco.com/meraki/api-v1/');
});
