/* A sync can take longer than a proxy or a tunnel in front of Atlas keeps a request open. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, id: string, open: () => void, held: Promise<void>, broken = false;
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await t.asAdmin({ method, url: `/api/admin/integrations${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, ...(r.json() as Rec) } as Rec; };
const until = async () => { for (let i = 0; i < 100; i++) { const r = await call('GET', `/${id}/sync`); if (!r.running) return r; await new Promise((f) => setTimeout(f, 10)); } throw new Error('still running'); };

beforeEach(async () => {
  t = await makeTestApp(); broken = false; held = new Promise((r) => { open = r; });
  vi.stubGlobal('fetch', async (u: URL | string) => { if (String(u).includes('/oauth/')) return new Response(JSON.stringify({ access_token: 'x', expires_in: 3600 })); await held; return broken ? new Response('{}', { status: 403 }) : new Response('[]'); });
  id = (await call('POST', '', { provider: 'ninjaone', name: 'NinjaOne', credentials: { clientId: 'a', clientSecret: 'b' }, schedule: 'manual', config: { scripts: true } })).id;
});
afterEach(async () => { open(); vi.unstubAllGlobals(); await t.close(); });

it('answers at once and tells later how it went', async () => {
  expect(await call('POST', `/${id}/sync`, { sync: 'scripts', wait: false })).toMatchObject({ status: 202, running: true });
  expect(await call('GET', `/${id}/sync`)).toMatchObject({ running: true, runs: [] });
  expect((await call('POST', `/${id}/sync`, { sync: 'scripts', wait: false })).status).toBe(409);
  open(); expect(await until()).toMatchObject({ running: false, error: null, runs: [{ sync: 'scripts', status: 'ok' }] });
});

it('tells about a sync that failed, and one that could not begin', async () => {
  broken = true; open(); await call('POST', `/${id}/sync`, { sync: 'scripts', wait: false });
  expect((await until()).runs).toMatchObject([{ sync: 'scripts', status: 'error', error: expect.any(String) }]);
  expect(await call('POST', `/${id}/sync`, { sync: 'nonsense', wait: false })).toMatchObject({ status: 400 });
  expect((await call('GET', '/nobody/sync')).status).toBe(404);
});

it('still waits for programs that expect the result', async () => {
  open(); expect(await call('POST', `/${id}/sync`, { sync: 'scripts' })).toMatchObject({ status: 200, runs: [{ status: 'ok' }] });
});

it('says so when Atlas was restarted in the middle', async () => {
  await t.db.prepare("INSERT INTO integration_runs (id, integration_id, started_at, status, sync, error) VALUES ('r1', ?, '2026-01-01T00:00:00Z', 'error', 'scripts', 'Interrupted by a server restart')").run(id);
  expect(await call('GET', `/${id}/sync`)).toMatchObject({ running: false, runs: [], error: expect.stringContaining('restarted') });
});
