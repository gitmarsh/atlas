import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('websites', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the example site with the monitoring fields the prototype adds', async () => {
    const r = await get(t, '/api/companies/exampleco/websites');
    expect(r.json().items).toHaveLength(1);
    expect(r.json().items[0]).toMatchObject({ id: 'web-1', name: 'https://www.example.com', status: 'execution expired', checked: '2026-07-12T22:00:00', domainExpires: '2026-08-12', sslExpires: '2026-08-29' });
    expect((await get(t, '/api/global/websites')).json().items[0].companyName).toBe('ExampleCo');
  });

  it('creates, records a check result, updates and deletes', async () => {
    const c = await post(t, '/api/companies/exampleco/websites', { name: 'https://portal.exampleco.com', notes: 'customer portal' });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ company: 'exampleco', status: '', monitored: null, checked: null, domainExpires: null, sslExpires: null });

    const u = await put(t, `/api/websites/${c.json().id}`, { status: 'up', checked: '2026-07-20T10:00:00Z', domainExpires: '2027-01-01', notes: 'Portal (monitored)' });
    expect(u.statusCode).toBe(200);
    expect(u.json()).toMatchObject({ status: 'up', checked: '2026-07-20T10:00:00Z', domainExpires: '2027-01-01', notes: 'Portal (monitored)', sslExpires: null, companyName: 'ExampleCo' });

    const clear = await put(t, `/api/websites/${c.json().id}`, { domainExpires: null });
    expect(clear.json().domainExpires).toBeNull();

    expect((await del(t, `/api/websites/${c.json().id}`)).statusCode).toBe(200);
    expect((await get(t, `/api/websites/${c.json().id}`)).statusCode).toBe(404);
    expect((await get(t, '/api/companies/exampleco/websites')).json().items).toHaveLength(1);
  });

  it('validates URLs and dates', async () => {
    const bad = await post(t, '/api/companies/exampleco/websites', { name: 'portal.exampleco.com' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.name).toBeTruthy();
    const badDate = await put(t, '/api/websites/web-1', { domainExpires: 'August 12 2026' });
    expect(badDate.statusCode).toBe(400);
    expect(badDate.json().error.details.domainExpires).toBeTruthy();
    const badTime = await put(t, '/api/websites/web-1', { checked: 'yesterday' });
    expect(badTime.statusCode).toBe(400);
    expect((await post(t, '/api/companies/nope/websites', { name: 'https://x.example' })).statusCode).toBe(404);
  });
});
