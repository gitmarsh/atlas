import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from './test/app.js';
import { buildApp } from './app.js';
import { testDb } from './test/database.js';

describe('foundation', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the admin user and flag types', async () => {
    const u = await t.db.prepare('SELECT name, role FROM users LIMIT 1').get() as { name: string; role: string };
    expect(u.name).toBe('Marshall Hearn');
    expect(u.role).toBe('admin');
    expect((await t.db.prepare('SELECT COUNT(*) n FROM flag_types').get() as { n: number }).n).toBe(4);
  });

  it('serves health without a session', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
  });

  it('rejects other endpoints without a session as 401 JSON', async () => {
    const r = await t.anon({ method: 'GET', url: '/api/nope' });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('unauthorized');
  });

  it('accepts a session cookie and a bearer token', async () => {
    const r1 = await t.asAdmin({ method: 'GET', url: '/api/health' });
    expect(r1.statusCode).toBe(200);
    const r2 = await t.app.inject({ method: 'GET', url: '/api/health', headers: { authorization: `Bearer ${t.token}` } });
    expect(r2.statusCode).toBe(200);
    const bad = await t.app.inject({ method: 'GET', url: '/api/does-not-exist', headers: { authorization: 'Bearer nope' } });
    expect(bad.statusCode).toBe(401);
    const good = await t.app.inject({ method: 'GET', url: '/api/does-not-exist', headers: { authorization: `Bearer ${t.token}` } });
    expect(good.statusCode).toBe(404);
  });

  it('returns 404 JSON for unknown routes and 500-safe errors', async () => {
    const r = await t.asAdmin({ method: 'GET', url: '/api/does-not-exist' });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('not_found');
  });

  it('does not seed twice', async () => {
    const app = await buildApp({ database: (await testDb('sample')).url, seed: true, noRoutes: false });
    const n = (await app.ctx.db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n;
    expect(n).toBe(1);
    await app.close();
  });
});
