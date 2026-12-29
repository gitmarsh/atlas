/* The API description matches the routes, and a key for one client opens that client only. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, INTERNAL } from '../lib/api-docs.js';
import { makeTestApp, get, post, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.close(); });

it('describes every route that is not internal, and nothing that does not exist', async () => {
  const name = (m: string, u: string) => `${m} ${u}`, there = t.app.ctx.routes.map((r) => name(r.method, r.url)), told = API.flatMap((g) => g.items.map((i) => name(i[0], i[1])));
  expect(told.filter((r) => !there.includes(r))).toEqual([]);
  expect(t.app.ctx.routes.filter((r) => !told.includes(name(r.method, r.url)) && !INTERNAL.test(r.url)).map((r) => name(r.method, r.url))).toEqual([]);
  expect(told.filter((r, i) => told.indexOf(r) !== i)).toEqual([]);
  const doc = (await get(t, '/api/openapi.json')).json();
  expect(doc.paths['/api/assets/{id}'].get.parameters).toEqual([{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]);
  expect((await t.anon({ url: '/api/openapi.json' })).statusCode).toBe(401);
});

describe('a key limited to one client', () => {
  it('works for that client and is refused on every route that reaches further', async () => {
    const mine = (await post(t, '/api/companies', { name: 'Mine' })).json().id, theirs = 'exampleco';
    const { key } = (await post(t, '/api/admin/api-keys', { name: 'k', scope: mine })).json(), ask = async (method: string, url: string, payload?: object) => t.anon({ method: method as 'GET', url, headers: { 'x-api-key': key }, ...(payload ? { payload } : {}) });
    const w = (await get(t, '/api/workspace')).json();
    expect((await ask('GET', '/api/companies')).json().items.map((c: { id: string }) => c.id)).toEqual([mine]);
    expect((await ask('GET', `/api/search?q=${encodeURIComponent(w.assets[0].name)}`)).json().asset).toEqual([]);
    const a = (await ask('POST', `/api/companies/${mine}/assets`, { layoutId: 'computer-assets', name: 'PC' })).json();
    expect([(await ask('GET', `/api/assets/${a.id}`)).statusCode, (await ask('PUT', `/api/companies/${mine}`, { phone: '1' })).statusCode, (await ask('PUT', `/api/records/asset/${a.id}/gold`, { on: true })).statusCode]).toEqual([200, 200, 200]);
    // Every route once, pointed at the other client's records.
    const real: Record<string, string> = { cid: theirs, type: 'asset', layoutId: 'computer-assets' }, first: Record<string, string> = { assets: w.assets[0].id, passwords: w.passwords[0].id, articles: w.articles[0].id, processes: w.processes[0].id, websites: w.websites[0].id, networks: w.networks[0].id, racks: w.racks[0].id, companies: theirs, records: w.assets[0].id };
    const open = new Set(['GET /api/asset-layouts', 'GET /api/labels', 'GET /api/auth/me', 'GET /api/openapi.json', 'GET /api/search', 'GET /api/companies', 'GET /api/password-targets', 'GET /api/global/passwords', 'POST /api/mcp', 'GET /api/mcp' /* only says 405 */]);
    for (const r of t.app.ctx.routes.filter((x) => !t.app.ctx.publicPaths.has(x.url) && !open.has(`${x.method} ${x.url}`))) {
      const id = first[r.url.split('/')[2]!] ?? 'x', url = r.url.replace(/:(\w+)/g, (_m, k: string) => (k === 'id' ? id : real[k] ?? 'x'));
      expect([r.method, r.url, (await ask(r.method, url, r.method === 'GET' ? undefined : {})).statusCode]).toEqual([r.method, r.url, 403]);
    }
    expect((await get(t, '/api/workspace')).json().assets.length).toBe(w.assets.length + 1); // nothing happened on the way
  });
});
