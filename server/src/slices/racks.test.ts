import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('racks', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds Rack A with its reserved units and the two-unit server', async () => {
    const r = await get(t, '/api/companies/exampleco/racks');
    expect(r.json().items).toHaveLength(1);
    expect(r.json().items[0]).toMatchObject({ id: 'ba17d9eddc78', name: 'Server Room — Rack A', height: 42, start: 1, utilization: 12, power: null, draw: 0 });
    expect(r.json().items[0].units).toEqual({
      '1': { label: 'Cable management / patch panels' },
      '2': { label: 'Cable management / patch panels' },
      '3': { assetId: 'b950cad05d1e' },
      '4': { assetId: 'b950cad05d1e' },
      '8': { label: 'Reserved — future file server expansion' },
    });
    const detail = await get(t, '/api/racks/ba17d9eddc78');
    expect(detail.json().assetNames).toEqual({ '3': 'SRV-DC01 (Domain Controller)', '4': 'SRV-DC01 (Domain Controller)' });
    expect((await get(t, '/api/global/racks')).json().items[0].companyName).toBe('ExampleCo');
  });

  it('creates racks and validates height and start', async () => {
    const c = await post(t, '/api/companies/exampleco/racks', { name: 'Rack B', height: 24, start: 1 });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: 'Rack B', height: 24, start: 1, units: {}, utilization: 0 });
    const bad = await post(t, '/api/companies/exampleco/racks', { name: 'Rack C', height: 0 });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.height).toBeTruthy();
    expect((await post(t, '/api/companies/nope/racks', { name: 'Rack C', height: 12 })).statusCode).toBe(404);
  });

  it('places assets and reservations, one rack per asset', async () => {
    const rackB = (await get(t, '/api/companies/exampleco/racks')).json().items.find((r: { name: string }) => r.name === 'Rack B').id;
    const set = await put(t, `/api/racks/${rackB}/units`, { units: { '5': { label: 'UPS' }, '6': { assetId: 'b950cad05d1e' } } });
    expect(set.statusCode).toBe(409);
    expect(set.json().error.code).toBe('conflict');
    expect((await get(t, `/api/racks/${rackB}`)).json().units).toEqual({});

    const ok = await put(t, `/api/racks/${rackB}/units`, { units: { '5': { label: 'UPS' }, '6': { assetId: 'new-server' } } });
    expect(ok.statusCode).toBe(404); // unknown asset
    const otherCo = (await post(t, '/api/companies', { name: 'OtherCo' })).json().id;
    const ins = t.db.prepare('INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    await ins.run('new-server', 'exampleco', 'special-role-devices', 'SRV-NEW', '2026-05-30T02:22:00', '2026-05-30T02:22:00');
    await ins.run('other-server', otherCo, 'special-role-devices', 'SRV-OTHER', '2026-05-30T02:22:00', '2026-05-30T02:22:00');
    const done = await put(t, `/api/racks/${rackB}/units`, { units: { '5': { label: 'UPS' }, '6': { assetId: 'new-server' }, '7': { assetId: 'new-server' } } });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ units: { '5': { label: 'UPS' }, '6': { assetId: 'new-server' }, '7': { assetId: 'new-server' } }, utilization: 13 });
    expect((await get(t, '/api/racks/ba17d9eddc78')).json().units['3']).toEqual({ assetId: 'b950cad05d1e' });

    // a full replace drops what is no longer listed
    const replaced = await put(t, `/api/racks/${rackB}/units`, { units: { '1': { assetId: 'new-server' } } });
    expect(replaced.json().units).toEqual({ '1': { assetId: 'new-server' } });
    const wrongCompany = await put(t, `/api/racks/${rackB}/units`, { units: { '2': { assetId: 'other-server' } } });
    expect(wrongCompany.statusCode).toBe(404);

    for (const units of [{ '25': { label: 'x' } }, { '0': { label: 'x' } }, { '3': { assetId: 'a', label: 'b' } }, { '3': {} }]) {
      const r = await put(t, `/api/racks/${rackB}/units`, { units });
      expect(r.statusCode).toBe(400);
      expect(r.json().error.details.units).toBeTruthy();
    }
  });

  it('resizes (emptying units outside the new range) and deletes', async () => {
    const rackB = (await get(t, '/api/companies/exampleco/racks')).json().items.find((r: { name: string }) => r.name === 'Rack B').id;
    const small = await put(t, `/api/racks/${rackB}`, { start: 3 });
    expect(small.statusCode).toBe(200);
    expect(small.json()).toMatchObject({ start: 3, units: {} });
    expect((await del(t, `/api/racks/${rackB}`)).statusCode).toBe(200);
    expect((await get(t, `/api/racks/${rackB}`)).statusCode).toBe(404);
    expect((await del(t, '/api/racks/rack_missing')).statusCode).toBe(404);
    expect((await get(t, '/api/companies/exampleco/racks')).json().items).toHaveLength(1);
  });
});
