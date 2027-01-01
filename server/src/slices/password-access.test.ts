/* Per-client password access: what a user without access can learn through every route, and how groups combine. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

describe('password access', () => {
  let t: TestApp, tech: string, techId: string, other: string, pw: string, acme: string, acmePw: string, assetId: string;
  type M = 'GET' | 'POST' | 'PUT' | 'DELETE';
  const admin = async (method: M, url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, text: r.body, body: r.body ? r.json() : null }; };
  const as = async (token: string, method: M, url: string, payload?: object) => { const r = await t.as(token, { method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, text: r.body, body: r.body ? r.json() : null }; };
  const group = async (o: object) => (await admin('POST', '/api/admin/groups', { memberIds: [techId], ...o })).body.id as string;
  const seen = async (token = tech) => (await as(token, 'GET', '/api/global/passwords')).body.items.map((p: { name: string }) => p.name).filter((n: string) => /^(Zebra|Acme)/.test(n)).sort();

  beforeAll(async () => {
    t = await makeTestApp();
    tech = await t.addUser('tech@x.io'); other = await t.addUser('other@x.io');
    techId = (await t.db.prepare("SELECT id FROM users WHERE email = 'tech@x.io'").get() as { id: string }).id;
    assetId = 'b950cad05d1e';
    pw = (await admin('POST', '/api/companies/exampleco/passwords', { name: 'Zebra login', username: 'zebra-user', password: 'zebra-secret', notes: 'zebra-note' })).body.id;
    acme = (await admin('POST', '/api/companies', { name: 'Acme' })).body.id;
    acmePw = (await admin('POST', `/api/companies/${acme}/passwords`, { name: 'Acme login', password: 'acme-secret' })).body.id;
    await admin('POST', '/api/flags', { type: 'password', recordId: pw, flagTypeId: (await t.db.prepare('SELECT id FROM flag_types LIMIT 1').get() as { id: string }).id, description: 'zebra-flag' });
    await admin('POST', '/api/relations', { a: { type: 'asset', id: assetId }, b: { type: 'password', id: pw } });
    await admin('GET', `/api/passwords/${pw}/reveal`);
    // Left over from before access was taken away.
    await t.db.prepare("INSERT INTO favorites (user_id, record_type, record_id, created_at) VALUES (?, 'password', ?, '2026-01-01')").run(techId, pw);
    await t.db.prepare("INSERT INTO recents (user_id, record_type, record_id, updated_at) VALUES (?, 'password', ?, '2026-01-01')").run(techId, pw);
  });
  afterAll(async () => { await t.close(); });

  const LISTS = ['/api/workspace', '/api/dashboard', '/api/activity', '/api/activity?type=password', '/api/activity?action=related', '/api/flags', '/api/flags/review', '/api/favorites', '/api/recents',
    '/api/global/passwords', '/api/password-targets', '/api/search?q=zebra', '/api/search?q=zebra&comprehensive=1', '/api/relations/asset/b950cad05d1e', '/api/companies', '/api/assets/b950cad05d1e'];

  it('gives an ordinary user nothing by default: no secret and no name, on any route', async () => {
    for (const url of LISTS) {
      const r = await as(tech, 'GET', url);
      expect([url, r.status, /zebra/i.test(r.text.replace(/"q":"[^"]*"/, ''))]).toEqual([url, 200, false]);
      if (/workspace|activity$|flags$|global|search/.test(url)) expect([url, /zebra/i.test((await admin('GET', url)).text)]).toEqual([url, true]);
    }
    expect((await as(tech, 'GET', '/api/workspace')).body).toMatchObject({ passwordAccess: [], passwords: [], relations: [], user: { role: 'user' }, users: [], groups: [], apiKeys: [] });
  });

  it('answers direct requests as if the record did not exist', async () => {
    const flag = (await admin('GET', `/api/flags?type=password&recordId=${pw}`)).body.items[0].id, rel = (await admin('GET', `/api/relations/password/${pw}`)).body.items[0].relationId;
    const ref = { type: 'password', id: pw };
    for (const [m, url, body] of [
      ['GET', `/api/passwords/${pw}`], ['GET', `/api/passwords/${pw}/reveal`], ['PUT', `/api/passwords/${pw}`, { password: 'x' }], ['DELETE', `/api/passwords/${pw}`],
      ['GET', `/api/records/password/${pw}`], ['GET', `/api/relations/password/${pw}`], ['POST', `/api/favorites/password/${pw}`], ['POST', '/api/recents', ref],
      ['POST', '/api/flags', { type: 'password', recordId: pw, flagTypeId: 'x' }], ['DELETE', `/api/flags/${flag}`], ['DELETE', `/api/relations/${rel}`],
      ['POST', '/api/relations', { a: { type: 'company', id: 'exampleco' }, b: ref }],
    ] as [M, string, object?][]) expect([m, url, (await as(tech, m, url, body)).status]).toEqual([m, url, 404]);
    expect((await as(tech, 'GET', '/api/companies/exampleco/passwords')).status).toBe(403);
    expect((await as(tech, 'POST', '/api/companies/exampleco/passwords', { name: 'x' })).status).toBe(403);
    expect((await as(tech, 'DELETE', '/api/companies/exampleco')).status).toBe(403); // would delete them unseen
    expect((await admin('GET', `/api/passwords/${pw}/reveal`)).body.password).toBe('zebra-secret');
  });

  it('opens exactly the clients of an allow group, at once, and closes them again', async () => {
    const g = await group({ name: 'Acme team', clientIds: [acme] });
    expect(await seen()).toEqual(['Acme login']);
    expect((await as(tech, 'GET', `/api/passwords/${acmePw}/reveal`)).body.password).toBe('acme-secret');
    expect((await as(tech, 'GET', `/api/passwords/${pw}/reveal`)).status).toBe(404);
    expect((await as(tech, 'GET', '/api/workspace')).body.passwordAccess).toEqual([acme]);
    expect(await seen(other)).toEqual([]);
    await admin('PUT', `/api/admin/groups/${g}`, { clientIds: [acme, 'exampleco'] });
    expect(await seen()).toEqual(['Acme login', 'Zebra login']);
    await admin('PUT', `/api/admin/groups/${g}`, { name: 'Renamed' }); // a partial change keeps the clients
    expect(await seen()).toEqual(['Acme login', 'Zebra login']);
    await admin('PUT', `/api/admin/groups/${g}`, { memberIds: [] });
    expect(await seen()).toEqual([]);
    await admin('DELETE', `/api/admin/groups/${g}`);
  });

  it('lets a deny group win over "all clients"', async () => {
    const all = await group({ name: 'Everyone', allClients: true });
    expect(await seen()).toEqual(['Acme login', 'Zebra login']);
    const deny = await group({ name: 'Not Acme', type: 'deny', clientIds: [acme] });
    expect(await seen()).toEqual(['Zebra login']);
    await admin('PUT', `/api/admin/groups/${deny}`, { allClients: true });
    expect(await seen()).toEqual([]);
    await admin('DELETE', `/api/admin/groups/${all}`); await admin('DELETE', `/api/admin/groups/${deny}`);
  });

  it('validates groups, reports their clients and keeps group management for administrators', async () => {
    expect((await admin('POST', '/api/admin/groups', { name: 'Bad', clientIds: ['nope'] })).status).toBe(400);
    expect((await admin('GET', '/api/admin/groups')).body.items.some((g: { name: string }) => g.name === 'Bad')).toBe(false);
    const g = await group({ name: 'Listed', clientIds: [acme] });
    expect((await admin('GET', '/api/workspace')).body.groups.find((x: { id: string }) => x.id === g)).toMatchObject({ allClients: false, clientIds: [acme] });
    expect((await as(tech, 'PUT', `/api/admin/groups/${g}`, { allClients: true })).status).toBe(403);
    await admin('DELETE', `/api/admin/groups/${g}`);
  });

  it('holds an API key to its client, and keeps it out of the admin routes', async () => {
    const { key } = (await admin('POST', '/api/admin/api-keys', { name: 'Acme only', scope: acme })).body;
    const call = async (url: string, method: M = 'GET', payload?: object) => { const r = await t.anon({ method, url, headers: { 'x-api-key': key }, ...(payload ? { payload } : {}) }); return { status: r.statusCode, text: r.body }; };
    expect((await call(`/api/passwords/${acmePw}/reveal`)).text).toContain('acme-secret');
    expect((await call(`/api/passwords/${pw}/reveal`)).status).toBe(403);
    expect((await call('/api/workspace')).text).not.toMatch(/zebra/i);
    expect((await call('/api/admin/api-keys', 'POST', { name: 'Wider' })).status).toBe(403);
    expect((await call('/api/admin/flag-types')).status).toBe(403);
  });

  it('keeps vault entries to their owner, administrators included', async () => {
    const v = (await as(tech, 'POST', '/api/vault', { name: 'Private bank', password: 'x' })).body.id;
    expect((await admin('GET', `/api/records/vault/${v}`)).status).toBe(404);
    expect((await admin('GET', '/api/activity')).text).not.toContain('Private bank');
    expect((await as(tech, 'GET', '/api/activity')).text).toContain('Private bank');
  });
});
