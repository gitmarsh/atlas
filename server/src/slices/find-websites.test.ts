/* Websites that Atlas finds by itself, from the domains it knows of each client. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clientDomains, findWebsites } from '../automation/find-websites.js';
import type { Probes } from '../automation/monitor.js';
import { newId } from '../db.js';
import { eachSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, up: Set<string>, asked: string[];
const probes = { http: async (url: string) => { asked.push(url); return up.has(url) ? { ok: true, code: 200, ms: 5, error: '' } : { ok: false, code: 0, ms: 5, error: 'The name does not exist in DNS' }; } } as unknown as Probes;
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() }; };
const client = async (name: string, website = '') => (await call('POST', '/api/companies', { name, type: 'Client', website })).body.id as string;
/** An asset the way a connection makes it. */
async function asset(company: string, layout: string, fields: Rec): Promise<string> {
  const id = newId('ast'); let n = 0;
  await t.db.prepare("INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at) VALUES (?, ?, ?, 'x', '2026-01-01', '2026-01-01')").run(id, company, layout);
  for (const [label, value] of Object.entries(fields)) await t.db.prepare('INSERT INTO asset_fields (id, asset_id, position, label, value, "full") VALUES (?, ?, ?, ?, ?, 0)').run(newId('af'), id, n++, label, value);
  return id;
}
const tenant = (company: string, main: string, all: string[] = [main]) => asset(company, 'cloud-accounts', { 'Default domain': main, Domains: all.join('\n') });
const people = (company: string, ...mails: string[]) => eachSeq(mails, async (m) => await asset(company, 'people', { 'Email Address': m }));
const sites = async (company: string) => (await t.db.prepare('SELECT name, monitor, notes FROM websites WHERE company_id = ? ORDER BY name').all(company) as Rec[]).map((r) => ({ ...r }));

beforeEach(async () => {
  t = await makeTestApp(); up = new Set(); asked = [];
  await t.db.exec("DELETE FROM websites; DELETE FROM assets; UPDATE companies SET website = ''");
  return async () => { await t.close(); };
});
afterEach(() => { asked = []; });

describe('the domains of a client', () => {
  it('come from its website, its Microsoft 365 tenant, and else from the addresses of its people', async () => {
    const a = await client('A', 'https://www.acme.com/about'), b = await client('B'), c = await client('C'), d = await client('D');
    await tenant(a, 'acme.com', ['acme.com', 'acme.onmicrosoft.com', 'acme.mail.onmicrosoft.com', 'sip.acme.com', 'acme-shop.co.uk']);
    await tenant(b, 'globex.onmicrosoft.com', ['globex.onmicrosoft.com', 'globex.com']); await people(b, 'x@elsewhere.com', 'y@elsewhere.com');
    await people(c, 'ann@initech.com', 'Bob@Initech.com', 'c@gmail.com', 'd@supplier.com'); await people(d, 'one@gmail.com', 'two@gmail.com', 'x@hooli.com');
    const of = async (id: string) => (await clientDomains(t.db)).filter((x) => x.company === id).map((x) => x.domain);
    expect([await of(a), await of(b), await of(c), await of(d)]).toEqual([['acme.com', 'acme-shop.co.uk'], ['globex.com'], ['initech.com'], []]);
  });
  it('count for one client: the one with the better claim, and for nobody when that is not clear', async () => {
    const a = await client('A'), b = await client('B'), c = await client('C');
    await tenant(a, 'acme.com', ['acme.com', 'shared.com']); await tenant(b, 'b.com', ['b.com', 'acme.com', 'shared.com']); await people(c, 'x@b.com', 'y@b.com');
    expect((await clientDomains(t.db)).map((x) => [x.company, x.domain])).toEqual([[a, 'acme.com'], [b, 'b.com']]);
  });
  it('are never names of an internal network, and not those of an archived client or asset', async () => {
    const a = await client('A'), b = await client('B'); await tenant(a, 'acme.local', ['acme.local', 'intranet']); await tenant(b, 'b.com');
    await t.db.prepare("UPDATE companies SET archived = 1 WHERE id = ?").run(b); await asset(a, 'computer-assets', { Domain: 'ad.acme.com' });
    const old = await tenant(a, 'old.com'); await t.db.prepare("UPDATE assets SET archived_at = '2026-01-01' WHERE id = ?").run(old);
    expect(await clientDomains(t.db)).toEqual([]);
  });
});

describe('finding websites', () => {
  it('watches what answers, with www when only that does, and says where it came from', async () => {
    const a = await client('A'); await tenant(a, 'acme.com', ['acme.com', 'acme.org', 'mailonly.com']);
    up = new Set(['https://acme.com', 'https://www.acme.org']);
    expect(await findWebsites(t.db, probes)).toMatchObject({ added: [{ name: 'https://acme.com' }, { name: 'https://www.acme.org' }], silent: [{ domain: 'mailonly.com' }] });
    expect(await sites(a)).toEqual([{ name: 'https://acme.com', monitor: 1, notes: 'Found by Atlas: default domain of the Microsoft 365 tenant' }, { name: 'https://www.acme.org', monitor: 1, notes: 'Found by Atlas: domain of the Microsoft 365 tenant' }]);
    // Once is enough. What did not answer is asked again after a week, or by hand.
    asked = []; expect((await findWebsites(t.db, probes)).added).toEqual([]); expect(asked).toEqual([]);
    up.add('https://mailonly.com'); await t.db.prepare("UPDATE website_domains SET tried_at = '2026-01-01T00:00:00.000Z' WHERE website_id IS NULL").run();
    expect((await findWebsites(t.db, probes)).added).toMatchObject([{ name: 'https://mailonly.com' }]);
  });
  it('does not let a domain that never answers hold up the others', async () => {
    const a = await client('A'), names = Array.from({ length: 12 }, (_, i) => `d${String(i).padStart(2, '0')}.com`); await tenant(a, names[0]!, names);
    let free = () => {}; const stuck = new Promise<void>((r) => { free = r; });
    const slow = { http: async (url: string) => { if (url.includes('d00.com')) await stuck; return { ok: !url.includes('d00.com'), code: 200, ms: 1, error: '' }; } };
    const round = findWebsites(t.db, slow);
    await expect.poll(async () => (await sites(a)).length).toBe(11);
    free(); expect((await round).silent).toEqual([{ company: a, domain: 'd00.com' }]);
  });
  it('leaves alone what is there, and does not bring back what somebody deleted', async () => {
    const a = await client('A'); await tenant(a, 'acme.com', ['acme.com', 'acme.org']); up = new Set(['https://acme.com', 'https://acme.org']);
    await call('POST', `/api/companies/${a}/websites`, { name: 'https://portal.acme.com/login' });
    await findWebsites(t.db, probes);
    expect((await sites(a)).map((s) => [s.name, s.monitor])).toEqual([['https://acme.org', 1], ['https://portal.acme.com/login', 0]]);
    await call('DELETE', `/api/websites/${(await t.db.prepare("SELECT id FROM websites WHERE name = 'https://acme.org'").get() as Rec).id}`);
    expect((await findWebsites(t.db, probes, { again: true })).added).toEqual([]);
    expect(await sites(a)).toHaveLength(1);
  });
  it('can be turned off, and asked for by hand', async () => {
    const a = await client('A'); await tenant(a, 'acme.com'); up = new Set(['https://acme.com']);
    expect((await call('GET', '/api/admin/settings/general')).body.findWebsites).toBe(true);
    await call('PUT', '/api/admin/settings/general', { findWebsites: false });
    expect(await findWebsites(t.db, probes, { scheduled: true })).toEqual({ added: [], silent: [] });
    expect((await findWebsites(t.db, probes, { company: 'other' })).added).toEqual([]);
    expect((await findWebsites(t.db, probes, { company: a })).added).toHaveLength(1);
    expect(await call('POST', '/api/websites/find', { companyId: 'exampleco' })).toEqual({ status: 200, body: { added: [], silent: [] } });
    expect((await call('POST', '/api/websites/find', { companyId: 'nope' })).status).toBe(404);
  });
});
