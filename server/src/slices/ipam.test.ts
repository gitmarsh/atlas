import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('ipam', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the office LAN with the prototype allocation', async () => {
    const r = await get(t, '/api/companies/exampleco/networks');
    expect(r.json().items).toHaveLength(1);
    expect(r.json().items[0]).toMatchObject({ id: 'net-1', cidr: '192.168.1.0/24', assigned: 4, available: 250, utilization: 2, firstFree: '192.168.1.6', mask: '255.255.255.0', wildcard: '0.0.0.255', usable: 254, subnets: 0 });
    expect((await get(t, '/api/global/networks')).json().items[0].companyName).toBe('ExampleCo');
  });

  it('creates networks with masked host bits and rejects bad CIDRs', async () => {
    const c = await post(t, '/api/companies/exampleco/networks', { cidr: '10.10.10.77/28', name: 'DMZ', vlan: '10', notes: 'n', assigned: 3 });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ cidr: '10.10.10.64/28', vlan: '10', assigned: 3, usable: 14, utilization: 21, firstFree: '10.10.10.68', available: 11 });
    const bad = await post(t, '/api/companies/exampleco/networks', { cidr: '10.0.0.0/40', name: 'x' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.cidr).toBeTruthy();
    expect((await post(t, '/api/companies/nope/networks', { cidr: '10.0.0.0/8', name: 'x' })).statusCode).toBe(404);
  });

  it('adds subnets inside the parent only and counts their addresses', async () => {
    const id = await c0(t);
    const s = await post(t, `/api/networks/${id}/subnets`, { cidr: '10.10.10.72/30', name: 'printers' });
    expect(s.statusCode).toBe(201);
    expect(s.json()).toMatchObject({ cidr: '10.10.10.72/30', name: 'printers', createdBy: 'Marshall Hearn' });
    const outside = await post(t, `/api/networks/${id}/subnets`, { cidr: '10.10.10.0/28' });
    expect(outside.statusCode).toBe(400);
    expect(outside.json().error.details.cidr).toMatch(/inside/);
    const detail = await get(t, `/api/networks/${id}`);
    expect(detail.json().subnetItems).toHaveLength(1);
    // 3 tracked + 4 addresses of the subnet, each counted because a subnet uses its network and broadcast too
    expect(detail.json()).toMatchObject({ assigned: 7, available: 7, utilization: 50, firstFree: '10.10.10.68', subnets: 1 });
    const list = await get(t, `/api/networks/${id}/subnets`);
    expect(list.json().items).toHaveLength(1);
    expect((await del(t, `/api/networks/${id}/subnets/${s.json().id}`)).statusCode).toBe(200);
    expect((await del(t, `/api/networks/${id}/subnets/${s.json().id}`)).statusCode).toBe(404);
    expect((await get(t, `/api/networks/${id}`)).json().assigned).toBe(3);
  });

  it('refuses to shrink a network below its subnets and deletes with them', async () => {
    const id = await c0(t);
    const s = (await post(t, `/api/networks/${id}/subnets`, { cidr: '10.10.10.72/30' })).json();
    const shrink = await put(t, `/api/networks/${id}`, { cidr: '10.10.10.64/30' });
    expect(shrink.statusCode).toBe(400);
    expect(shrink.json().error.details.cidr).toMatch(/Subnet 10\.10\.10\.72\/30/);
    const ok = await put(t, `/api/networks/${id}`, { name: 'DMZ VLAN', notes: 'changed' });
    expect(ok.json()).toMatchObject({ name: 'DMZ VLAN', notes: 'changed', assigned: 7 });
    expect((await del(t, `/api/networks/${id}`)).statusCode).toBe(200);
    expect((await get(t, `/api/networks/${id}`)).statusCode).toBe(404);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM networks WHERE id = ?').get(s.id)).toEqual({ n: 0 });
    expect((await get(t, '/api/companies/exampleco/networks')).json().items).toHaveLength(1);
  });

  it('manages VLANs with unique tags per company', async () => {
    const v = await post(t, '/api/companies/exampleco/vlans', { name: 'Voice', tag: 20 });
    expect(v.statusCode).toBe(201);
    expect(v.json()).toMatchObject({ name: 'Voice', tag: 20, company: 'exampleco' });
    const dup = await post(t, '/api/companies/exampleco/vlans', { name: 'Voice 2', tag: 20 });
    expect(dup.statusCode).toBe(400);
    expect(dup.json().error.details.tag).toBeTruthy();
    const badTag = await post(t, '/api/companies/exampleco/vlans', { name: 'X', tag: 5000 });
    expect(badTag.statusCode).toBe(400);
    const u = await put(t, `/api/vlans/${v.json().id}`, { name: 'VoIP', tag: 21 });
    expect(u.json()).toMatchObject({ name: 'VoIP', tag: 21 });
    expect((await get(t, '/api/companies/exampleco/vlans')).json().items).toHaveLength(1);
    expect((await del(t, `/api/vlans/${v.json().id}`)).statusCode).toBe(200);
    expect((await get(t, '/api/companies/exampleco/vlans')).json().items).toEqual([]);
    expect((await put(t, '/api/vlans/nope', { name: 'x' })).statusCode).toBe(404);
  });
});

/** The network created by the "creates networks" test (which runs first). */
async function c0(t: TestApp): Promise<string> {
  const row = await t.db.prepare("SELECT id FROM networks WHERE name = 'DMZ'").get() as { id: string } | undefined;
  if (!row) throw new Error('DMZ network missing; run the create test first');
  return row.id;
}
