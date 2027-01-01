import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('passwords', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the prototype password records under their original ids', async () => {
    const r = await get(t, '/api/companies/exampleco/passwords');
    expect(r.statusCode).toBe(200);
    const items = r.json().items;
    expect(items).toHaveLength(5);
    const domain = items.find((p: { id: string }) => p.id === 'f19e7e5078d8');
    expect(domain.name).toBe('Domain Admin (AD)');
    expect(domain.assetId).toBe('b950cad05d1e');
    expect(domain.assetName).toBe('SRV-DC01 (Domain Controller)');
    expect(domain.hasPassword).toBe(false);
    expect('password' in domain).toBe(false);
    expect(domain.createdBy).toBe('Marshall Hearn');
  });

  it('lists every company with companyName', async () => {
    const r = await get(t, '/api/global/passwords');
    expect(r.json().items.map((p: { companyName: string }) => p.companyName)).toEqual(Array(5).fill('ExampleCo'));
  });

  it('creates, reveals, updates and deletes a password', async () => {
    const c = await post(t, '/api/companies/exampleco/passwords', { name: 'Router Admin', username: 'root', password: 's3cret!', url: 'https://192.168.1.1', notes: 'perimeter' });
    expect(c.statusCode).toBe(201);
    const item = c.json();
    expect(item.id).toMatch(/^pw_/);
    expect(item.hasPassword).toBe(true);
    expect(JSON.stringify(item)).not.toContain('s3cret!');

    // the value is encrypted at rest
    const raw = await t.db.prepare('SELECT secret FROM passwords WHERE id = ?').get(item.id) as { secret: string };
    expect(raw.secret).toMatch(/^v1:/);
    expect(raw.secret).not.toContain('s3cret!');

    const rev = await get(t, `/api/passwords/${item.id}/reveal`);
    expect(rev.json()).toEqual({ password: 's3cret!' });
    const revealed = await t.db.prepare("SELECT action, record_type, record_id FROM activity_log WHERE action = 'revealed'").all() as unknown[];
    expect(revealed).toEqual([
      { action: 'revealed', record_type: 'password', record_id: item.id },
    ]);

    const u = await put(t, `/api/passwords/${item.id}`, { name: 'Router Admin (new)', password: 'changed' });
    expect(u.statusCode).toBe(200);
    expect(u.json().name).toBe('Router Admin (new)');
    expect(u.json().url).toBe('https://192.168.1.1');
    expect((await get(t, `/api/passwords/${item.id}/reveal`)).json().password).toBe('changed');
    expect(u.json().updated > item.created).toBe(true);

    const d = await del(t, `/api/passwords/${item.id}`);
    expect(d.statusCode).toBe(200);
    expect((await get(t, `/api/passwords/${item.id}`)).statusCode).toBe(404);
    expect((await get(t, '/api/companies/exampleco/passwords')).json().items).toHaveLength(5);
  });

  it('404s for unknown records and companies', async () => {
    expect((await get(t, '/api/passwords/pw_missing')).statusCode).toBe(404);
    expect((await get(t, '/api/passwords/pw_missing/reveal')).statusCode).toBe(404);
    expect((await get(t, '/api/companies/nope/passwords')).statusCode).toBe(404);
    expect((await post(t, '/api/companies/nope/passwords', { name: 'x' })).statusCode).toBe(404);
    expect((await del(t, '/api/passwords/pw_missing')).statusCode).toBe(404);
  });

  it('400s on validation failures with field details', async () => {
    const r = await post(t, '/api/companies/exampleco/passwords', { name: '', url: 'not-a-url' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.details.name).toBeTruthy();
    expect(r.json().error.details.url).toBeTruthy();
    // an unknown parent asset is a 404, not a 400
    const a = await post(t, '/api/companies/exampleco/passwords', { name: 'x', assetId: 'asset-missing' });
    expect(a.statusCode).toBe(404);
  });
});
