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

  it('keeps what a person knows about a site, and shows what Atlas found where nobody typed anything', async () => {
    const details = { dns: { a: [], aaaa: [], mx: [{ priority: 0, exchange: 'example-com.mail.protection.outlook.com' }], ns: ['ns51.domaincontrol.com', 'ns52.domaincontrol.com'], spf: '', dmarc: '', dkim: [] }, domain: { registrar: 'GoDaddy.com, LLC', registered: '2001-02-03', locked: true, dnssec: false }, owner: 'Example Hosting LLC', page: { title: 'Example', platform: 'Wix', server: 'nginx', url: 'https://shop.example.net/start' } };
    await t.db.prepare("UPDATE websites SET details = ? WHERE id = 'web-1'").run(JSON.stringify(details));
    const r = await put(t, '/api/websites/web-1', { info: { purpose: 'Main website', managedBy: 'Agency Ltd', hosting: 'Our own server', adminUrl: 'https://www.example.com/wp-admin', autoRenew: 'Yes' } });
    expect(r.json().info).toEqual({ purpose: 'Main website', managedBy: 'Agency Ltd', hosting: 'Our own server', adminUrl: 'https://www.example.com/wp-admin', autoRenew: 'Yes' });
    expect(r.json().found).toEqual({ registrar: 'GoDaddy.com, LLC', registered: '2001-02-03', transferLock: 'Yes', dnssec: 'No', dnsProvider: 'GoDaddy', emailProvider: 'Microsoft 365', hosting: 'Example Hosting LLC', platform: 'Wix', title: 'Example', server: 'nginx', redirectsTo: 'https://shop.example.net/start' });
    // One field at a time; empty takes it back.
    expect((await put(t, '/api/websites/web-1', { info: { hosting: '', cost: '20 USD a year' } })).json().info).toEqual({ purpose: 'Main website', managedBy: 'Agency Ltd', adminUrl: 'https://www.example.com/wp-admin', autoRenew: 'Yes', cost: '20 USD a year' });
    expect((await get(t, '/api/workspace')).json().websites[0]).toMatchObject({ info: { cost: '20 USD a year' }, found: { emailProvider: 'Microsoft 365' } });
    for (const info of [{ adminUrl: 'javascript:alert(1)' }, { autoRenew: 'maybe' }, { nonsense: 'x' }]) expect((await put(t, '/api/websites/web-1', { info })).statusCode).toBe(400);
    // Another address is another site: what was found goes, what was typed stays.
    const moved = (await put(t, '/api/websites/web-1', { name: 'https://other.example' })).json(); expect([moved.found, moved.info.managedBy]).toEqual([{}, 'Agency Ltd']);
    expect((await post(t, '/api/companies/exampleco/websites', { name: 'https://new.example', info: { purpose: 'Online shop' } })).json().info).toEqual({ purpose: 'Online shop' });
  });

  it('a purpose renamed in its list is renamed on the sites', async () => {
    await put(t, '/api/websites/web-1', { info: { purpose: 'Online shop' } });
    const list = (await get(t, '/api/workspace')).json().lists.find((l: { id: string }) => l.id === 'list-website-purpose');
    expect(list.entries.map((e: { name: string }) => e.name)).toContain('Main website');
    await put(t, '/api/admin/lists/list-website-purpose', { name: list.name, entries: list.entries.map((e: { id: string; name: string }) => (e.name === 'Online shop' ? { ...e, name: 'Web shop' } : e)) });
    expect((await get(t, '/api/websites/web-1')).json().info.purpose).toBe('Web shop');
  });
});
