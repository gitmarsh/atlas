/* The client portal: an account of a client sees what is shared with that client, and reaches no other route. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, get, post, put, type TestApp } from './test-helpers.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let t: TestApp, token = '', other = '', w: any;
const ask = (url: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) => t.as(token, { method, url, ...(payload ? { payload } : {}) });
beforeAll(async () => {
  t = await makeTestApp(); w = (await get(t, '/api/workspace')).json();
  other = (await post(t, '/api/companies', { name: 'Rival' })).json().id;
  expect((await post(t, '/api/admin/users', { name: 'Pat', email: 'pat@client.com', role: 'portal', password: 'pat-password' })).json().error.details.companyId).toContain('Choose the client');
  await post(t, '/api/admin/users', { name: 'Pat', email: 'pat@client.com', role: 'portal', companyId: 'exampleco', password: 'pat-password' });
  token = (await t.anon({ method: 'POST', url: '/api/auth/login', payload: { email: 'pat@client.com', password: 'pat-password' } })).json().token;
});
afterAll(async () => { await t.close(); });

describe('client portal', () => {
  it('refuses a portal account on every route there is outside the portal', async () => {
    const real: Record<string, string> = { cid: 'exampleco', id: w.passwords[0].id, type: 'password' }, staff = t.app.ctx.routes.filter((r) => !/^\/api\/(portal|auth)(\/|$)/.test(r.url) && !t.app.ctx.publicPaths.has(r.url));
    expect(staff.length).toBeGreaterThan(150);
    for (const r of staff) {
      const url = r.url.replace(/:(\w+)/g, (_m, k: string) => real[k] ?? 'x'), got = await t.as(token, { method: r.method as 'GET', url, ...(r.method === 'GET' ? {} : { payload: {} }) });
      expect([r.method, r.url, got.json().error?.code]).toEqual([r.method, r.url, 'portal_only']);
    }
    expect((await ask('/api/auth/me')).statusCode).toBe(200);
    expect((await t.asAdmin({ url: '/api/portal' })).statusCode).toBe(403); // and staff have no client of their own
  });

  it('shows the overview, marked articles, chosen layouts and single records of the own client only', async () => {
    const empty = (await ask('/api/portal')).json();
    expect([empty.company.name, empty.articles, empty.assets, empty.passwords]).toEqual(['ExampleCo', [], [], []]);
    await put(t, '/api/companies/exampleco', { portalNotes: `<p>Welcome</p><img src="data:image/png;base64,${PNG}">` });
    const article = (cid: string | null, name: string, pub: boolean) => post(t, cid ? `/api/companies/${cid}/articles` : '/api/kb', { name, public: pub, html: `<img src="data:image/png;base64,${PNG}">` });
    await article('exampleco', 'How to print', true); const hidden = (await article('exampleco', 'Internal', false)).json(); await article(null, 'For all', true); await article(other, 'Theirs', true);
    await put(t, '/api/admin/settings/portal', { layouts: ['computer-assets'] });
    const nas = w.assets.find((a: { layout: string }) => a.layout === 'nas'), pw = w.passwords[0];
    await put(t, `/api/records/asset/${nas.id}/portal`, { on: true }); await put(t, `/api/records/password/${pw.id}/portal`, { on: true });
    const p = (await ask('/api/portal')).json();
    expect(p.articles.map((a: { name: string }) => a.name)).toEqual(['For all', 'How to print']);
    expect([...new Set(p.assets.map((a: { layout: string }) => a.layout))]).toEqual(['Computer Assets', 'NAS']);
    expect(p.passwords).toEqual([{ id: pw.id, name: pw.name, username: pw.username, url: pw.url, hasOtp: false }]);
    const pics = [...JSON.stringify(p).matchAll(/\/api\/portal\/files\/file_\w+/g)].map((m) => m[0]);
    expect(pics).toHaveLength(3);
    for (const url of pics) expect((await ask(url)).statusCode).toBe(200);
    const secret = /file_\w+/.exec(hidden.html)![0];
    expect((await ask(`/api/portal/files/${secret}`)).statusCode).toBe(404);
  });

  it('reveals only shared passwords and writes it down', async () => {
    const [a, b] = w.passwords;
    await put(t, `/api/passwords/${a.id}`, { password: 'open-sesame' });
    expect((await ask(`/api/portal/passwords/${a.id}/reveal`)).json()).toEqual({ password: 'open-sesame' });
    expect((await ask(`/api/portal/passwords/${b.id}/reveal`)).statusCode).toBe(404);
    expect((await get(t, '/api/activity')).json().items.some((e: { who: string; action: string }) => e.who === 'Pat (portal)' && e.action === 'revealed')).toBe(true);
    await post(t, `/api/records/password/${a.id}/move`, { companyId: other }); // now another client's
    expect((await ask(`/api/portal/passwords/${a.id}/reveal`)).statusCode).toBe(404);
  });

  it('never shows secret fields, and ends with the client', async () => {
    const layout = (await post(t, '/api/admin/asset-layouts', { name: 'Doors', fields: [{ id: 'f1', label: 'Door code', type: 'secret' }, { id: 'f2', label: 'Where', type: 'text' }] })).json();
    await post(t, '/api/companies/exampleco/assets', { layoutId: layout.id, name: 'Front', fields: [{ fieldId: 'f1', value: '4711' }, { fieldId: 'f2', value: 'Lobby' }] });
    await put(t, '/api/admin/settings/portal', { layouts: [layout.id] });
    const door = (await ask('/api/portal')).json().assets.find((a: { name: string }) => a.name === 'Front');
    expect(door.fields).toEqual([{ l: 'Where', v: 'Lobby', full: 0 }]);
    await post(t, '/api/companies/exampleco/archive', { archived: true });
    expect((await ask('/api/portal')).statusCode).toBe(403);
    await t.asAdmin({ method: 'DELETE', url: '/api/companies/exampleco' });
    expect((await ask('/api/auth/me')).statusCode).toBe(401);
  });
});
