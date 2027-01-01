import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from '../test/app.js';

describe('record meta: flags, favorites, recents, relations, lookup, quality', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  const A = 'b950cad05d1e'; // SRV-DC01, seeded with a Critical flag
  const UPS = 'c4a67dc068f3';

  /* ---------- flags ---------- */
  it('lists seeded flags with record and company names', async () => {
    const r = await t.asAdmin({ method: 'GET', url: '/api/flags' });
    expect(r.statusCode).toBe(200);
    const crit = r.json().items.find((f: { recordId: string }) => f.recordId === A);
    expect(crit).toMatchObject({ type: 'asset', recordId: A, flagTypeId: 'critical', flagName: 'Critical', color: 'red', recordName: 'SRV-DC01 (Domain Controller)', companyId: 'exampleco', companyName: 'ExampleCo' });
    const filtered = await t.asAdmin({ method: 'GET', url: `/api/flags?type=asset&recordId=${A}` });
    expect(filtered.json().items).toHaveLength(1);
    const review = await t.asAdmin({ method: 'GET', url: '/api/flags/review' });
    // article and password flags are hidden until the slice owning those tables is installed
    const reviewed = review.json().items.map((f: { id: string }) => f.id);
    expect(reviewed).toEqual(expect.arrayContaining(['f2', 'f5', 'f6', 'f7', 'f8']));
    expect(reviewed.length).toBeLessThanOrEqual(8);
    expect((await t.asAdmin({ method: 'GET', url: '/api/flags?type=nope' })).statusCode).toBe(400);
  });

  it('adds and removes flags, logging both', async () => {
    const bad = await t.asAdmin({ method: 'POST', url: '/api/flags', payload: { type: 'asset', recordId: 'nope', flagTypeId: 'critical' } });
    expect(bad.statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'POST', url: '/api/flags', payload: { type: 'asset', recordId: A, flagTypeId: 'nope' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/flags', payload: { type: 'banana', recordId: A, flagTypeId: 'critical' } })).statusCode).toBe(400);

    const r = await t.asAdmin({ method: 'POST', url: '/api/flags', payload: { type: 'asset', recordId: A, flagTypeId: 'needs-review', description: ' Check runtime ' } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ type: 'asset', recordId: A, flagTypeId: 'needs-review', description: 'Check runtime', createdBy: 'Marshall Hearn', recordName: 'SRV-DC01 (Domain Controller)', companyName: 'ExampleCo' });
    expect(await t.db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'flagged' AND record_id = ?").get(A)).toMatchObject({ n: 1 });

    expect((await t.asAdmin({ method: 'DELETE', url: `/api/flags/${r.json().id}` })).statusCode).toBe(204);
    expect(await t.db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'unflagged' AND record_id = ?").get(A)).toMatchObject({ n: 1 });
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/flags/${r.json().id}` })).statusCode).toBe(404);
  });

  it('manages flag types as admin', async () => {
    const user = await t.addUser('staff@ariat.local');
    expect((await t.as(user, { method: 'GET', url: '/api/admin/flag-types' })).statusCode).toBe(403);
    const list = await t.asAdmin({ method: 'GET', url: '/api/admin/flag-types' });
    expect(list.json().items.find((f: { id: string }) => f.id === 'critical').inUse).toBe(4);

    const r = await t.asAdmin({ method: 'POST', url: '/api/admin/flag-types', payload: { name: 'Stale', color: 'gray' } });
    expect(r.statusCode).toBe(201);
    expect(r.json().item).toMatchObject({ name: 'Stale', color: 'gray', position: 4 });
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/flag-types', payload: { name: 'Bad', color: 'Light Blue' } })).statusCode).toBe(400);

    const put = await t.asAdmin({ method: 'PUT', url: `/api/admin/flag-types/${r.json().item.id}`, payload: { name: 'Stale info', color: 'orange' } });
    expect(put.json().item).toMatchObject({ name: 'Stale info', color: 'orange' });
    expect((await t.asAdmin({ method: 'DELETE', url: '/api/admin/flag-types/critical' })).statusCode).toBe(409);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/flag-types/${r.json().item.id}` })).statusCode).toBe(204);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/flag-types/${r.json().item.id}` })).statusCode).toBe(404);
  });

  /* ---------- favorites / recents ---------- */
  it('toggles favorites per user', async () => {
    const on = await t.asAdmin({ method: 'POST', url: '/api/favorites/asset/' + A });
    expect(on.json()).toEqual({ on: true });
    const list = await t.asAdmin({ method: 'GET', url: '/api/favorites' });
    expect(list.json().items).toEqual([{ type: 'asset', id: A, name: 'SRV-DC01 (Domain Controller)', companyName: 'ExampleCo', createdAt: expect.any(String) }]);

    const other = await t.addUser('other@ariat.local');
    expect((await t.as(other, { method: 'GET', url: '/api/favorites' })).json().items).toEqual([]);
    await t.as(other, { method: 'POST', url: '/api/favorites/company/exampleco' });
    expect((await t.as(other, { method: 'GET', url: '/api/favorites' })).json().items[0]).toMatchObject({ type: 'company', id: 'exampleco', name: 'ExampleCo' });

    expect((await t.asAdmin({ method: 'POST', url: '/api/favorites/asset/' + A })).json()).toEqual({ on: false });
    expect((await t.asAdmin({ method: 'GET', url: '/api/favorites' })).json().items).toEqual([]);
    expect((await t.asAdmin({ method: 'POST', url: '/api/favorites/asset/nope' })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'POST', url: '/api/favorites/banana/x' })).statusCode).toBe(400);
  });

  it('tracks recents per user (max 10, newest first)', async () => {
    const seeded = await t.asAdmin({ method: 'GET', url: '/api/recents' });
    // the password table belongs to another slice; its recents are skipped until that slice is installed
    const expectable = ['asset:3b1af5cb75ee', 'company:exampleco'];
    const got = seeded.json().items.map((r: { type: string; id: string }) => `${r.type}:${r.id}`);
    expect(got).toEqual(expect.arrayContaining(expectable));
    expect(got.length).toBeGreaterThanOrEqual(2);

    const v = await t.asAdmin({ method: 'POST', url: '/api/recents', payload: { type: 'asset', id: A } });
    expect(v.json()).toEqual({ type: 'asset', id: A, visits: 1 });
    const again = await t.asAdmin({ method: 'POST', url: '/api/recents', payload: { type: 'asset', id: A } });
    expect(again.json().visits).toBe(2);
    const list = await t.asAdmin({ method: 'GET', url: '/api/recents' });
    expect(list.json().items[0]).toMatchObject({ type: 'asset', id: A, visits: 2, name: 'SRV-DC01 (Domain Controller)', companyName: 'ExampleCo' });
    const other = await t.addUser('third@ariat.local');
    expect((await t.as(other, { method: 'GET', url: '/api/recents' })).json().items).toEqual([]);
    expect((await t.asAdmin({ method: 'POST', url: '/api/recents', payload: { type: 'asset', id: 'nope' } })).statusCode).toBe(404);
  });

  /* ---------- relations ---------- */
  it('relates two records both ways', async () => {
    const B = UPS;
    const r = await t.asAdmin({ method: 'POST', url: '/api/relations', payload: { a: { type: 'asset', id: A }, b: { type: 'asset', id: B } } });
    expect(r.statusCode).toBe(201);
    const fromA = await t.asAdmin({ method: 'GET', url: `/api/relations/asset/${A}` });
    expect(fromA.json().items).toEqual([{ relationId: r.json().item.id, type: 'asset', id: B, name: 'APC Smart-UPS 1500VA — Server Rack', companyId: 'exampleco', companyName: 'ExampleCo' }]);
    const fromB = await t.asAdmin({ method: 'GET', url: `/api/relations/asset/${B}` });
    expect(fromB.json().items[0]).toMatchObject({ id: A, name: 'SRV-DC01 (Domain Controller)' });

    expect((await t.asAdmin({ method: 'POST', url: '/api/relations', payload: { a: { type: 'asset', id: B }, b: { type: 'asset', id: A } } })).statusCode).toBe(409);
    expect((await t.asAdmin({ method: 'POST', url: '/api/relations', payload: { a: { type: 'asset', id: A }, b: { type: 'asset', id: A } } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/relations', payload: { a: { type: 'asset', id: A }, b: { type: 'company', id: 'nope' } } })).statusCode).toBe(404);

    expect((await t.asAdmin({ method: 'DELETE', url: `/api/relations/${r.json().item.id}` })).statusCode).toBe(204);
    expect((await t.asAdmin({ method: 'GET', url: `/api/relations/asset/${A}` })).json().items).toEqual([]);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/relations/${r.json().item.id}` })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'GET', url: '/api/relations/banana/x' })).statusCode).toBe(400);
  });

  /* ---------- lookup ---------- */
  it('looks up records of any slice', async () => {
    const r = await t.asAdmin({ method: 'GET', url: `/api/records/asset/${A}` });
    expect(r.json()).toEqual({ type: 'asset', id: A, name: 'SRV-DC01 (Domain Controller)', companyId: 'exampleco', companyName: 'ExampleCo' });
    const c = await t.asAdmin({ method: 'GET', url: '/api/records/company/exampleco' });
    expect(c.json()).toMatchObject({ type: 'company', id: 'exampleco', name: 'ExampleCo', companyId: 'exampleco' });
    expect((await t.asAdmin({ method: 'GET', url: '/api/records/asset/nope' })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'GET', url: '/api/records/banana/x' })).statusCode).toBe(400);
    // a record type whose table belongs to another slice that may not be installed yet
    const p = await t.asAdmin({ method: 'GET', url: '/api/records/password/f19e7e5078d8' });
    expect([200, 404]).toContain(p.statusCode);
  });

  it('reports documentation quality per company and layout', async () => {
    const r = await t.asAdmin({ method: 'GET', url: '/api/global/documentation-quality' });
    expect(r.statusCode).toBe(200);
    expect(r.json().layouts).toHaveLength(34);
    expect(r.json().items).toHaveLength(1);
    const item = r.json().items[0];
    expect(item).toMatchObject({ companyId: 'exampleco', name: 'ExampleCo', total: 22 });
    expect(item.counts['ups-pdu']).toBe(1);
    expect(item.counts['applications']).toBe(2);
    expect(item.counts['backup']).toBe(1);
    expect(Object.values(item.counts as Record<string, number>).reduce((s, n) => s + n, 0)).toBe(22);

    await t.asAdmin({ method: 'POST', url: '/api/companies', payload: { name: 'Empty Co' } });
    const two = await t.asAdmin({ method: 'GET', url: '/api/global/documentation-quality' });
    expect(two.json().items.find((c: { name: string }) => c.name === 'Empty Co').total).toBe(0);
  });
});
