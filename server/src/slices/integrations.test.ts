/* Integrations: provider registry, encrypted credentials, test / sync with a stubbed provider API, pulled objects. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

function stubFetch(responses: Record<string, { status?: number; body: unknown }>) {
  vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
    const u = new URL(String(url));
    const hit = { ...(responses[u.pathname] ?? responses[u.pathname.replace('/api/v1', '')] ?? { status: 404, body: { message: 'not found' } }) };
    if (u.searchParams.has('after')) hit.body = []; // NinjaOne: past the last one
    return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200, headers: { 'content-type': 'application/json' } });
  }));
}

describe('integrations', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { vi.unstubAllGlobals(); await t.close(); });

  it('rejects an unknown provider, a bad schedule, and an unknown company', async () => {
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'nope' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', schedule: 'weekly' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', companyId: 'nope' } })).statusCode).toBe(404);
    expect((await t.as(await t.addUser('u1@x.io'), { method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki' } })).statusCode).toBe(403);
  });

  it('stores credentials encrypted and never returns them', async () => {
    const created = await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', name: 'Lab Meraki', config: { baseUrl: 'https://api.meraki.com/api/v1' }, credentials: { apiKey: 'topsecret123' }, schedule: 'manual' } });
    expect(created.statusCode).toBe(201);
    const item = created.json();
    expect(item).toMatchObject({ name: 'Lab Meraki', provider: 'meraki', schedule: 'manual', hasCredentials: true, missingCredentials: [], status: 'active' });
    expect(JSON.stringify(item)).not.toContain('topsecret123');
    const stored = (await t.db.prepare('SELECT credentials FROM integrations WHERE id = ?').get(item.id) as { credentials: string }).credentials;
    expect(stored).not.toContain('topsecret123');
    expect(stored.startsWith('v1:')).toBe(true);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/integrations' })).json().items.find((i: { id: string }) => i.id === item.id)).toBeTruthy();
  });

  it('refuses to sync without credentials and reports a failed test as error status', async () => {
    const item = (await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', schedule: 'manual' } })).json();
    const noCreds = await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: {} });
    expect(noCreds.statusCode).toBe(400);
    const tested = await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/test` });
    expect(tested.json()).toEqual({ ok: false, message: 'Missing apiKey' });
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/integrations/${item.id}` })).json().status).toBe('error');
    expect((await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: {} })).statusCode).toBe(400);
  });

  it('tests, syncs and stores pulled objects through a stubbed provider API', async () => {
    stubFetch({
      '/ws/oauth/token': { body: { access_token: 't' } },
      '/v2/organizations': { body: [{ id: 1, name: 'Lab Org' }] },
      '/v2/devices-detailed': { body: [{ id: 1, organizationId: 1, nodeClass: 'WINDOWS_WORKSTATION', displayName: 'PC-01' }] },
      '/v2/queries/software': { body: { results: [{ deviceId: 1, name: 'Zoom', version: '6' }, { deviceId: 1, name: 'Acrobat' }] } },
    });
    const item = (await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'ninjaone', credentials: { clientId: 'a', clientSecret: 'b' }, schedule: 'manual' } })).json();
    expect((await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/test` })).json()).toEqual({ ok: true, message: 'Connected' });
    const devices = () => t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: { sync: 'devices' } });
    await devices();
    await t.asAdmin({ method: 'PUT', url: `/api/admin/integrations/${item.id}/sources`, payload: { items: [{ kind: 'organization', id: '1', companyId: 'exampleco' }] } });
    await devices();
    for (let i = 0; i < 2; i++) {
      const synced = await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: { sync: 'software' } });
      expect(synced.json().runs[0]).toMatchObject({ sync: 'software', status: 'ok', fetched: 2, upserted: 2 });
    }
    expect((await t.db.prepare('SELECT COUNT(*) n FROM integration_objects WHERE integration_id = ?').get(item.id) as { n: number }).n).toBe(2);
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/integrations/${item.id}/objects?kind=software` })).json().items.map((o: { name: string }) => o.name)).toEqual(['Acrobat', 'Zoom']);
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/integrations/${item.id}/runs` })).json().items.length).toBe(4);
    expect((await t.asAdmin({ method: 'GET', url: '/api/activity?action=ran%20integration' })).json().items[0].title).toBe('NinjaOne');
    expect((await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: { sync: 'nope' } })).statusCode).toBe(400);
  });

  it('records a provider error on the run and the integration', async () => {
    stubFetch({ '/api/v1/organizations': { status: 401, body: { message: 'Invalid API key' } } });
    const item = (await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', name: 'Broken Meraki', credentials: { apiKey: 'bad' }, schedule: 'manual' } })).json();
    const res = await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: { sync: 'assets' } });
    expect(res.json().runs[0]).toMatchObject({ sync: 'assets', status: 'error' });
    expect(res.json().runs[0].error).toContain('401');
    const after = (await t.asAdmin({ method: 'GET', url: `/api/admin/integrations/${item.id}` })).json();
    expect(after.status).toBe('error');
    expect(after.lastError).toContain('Invalid API key');
  });

  it('pauses, updates credentials and clears them', async () => {
    const item = (await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'meraki', credentials: { apiKey: 'one' }, schedule: 'hourly' } })).json();
    expect(item.next).toBeTruthy();
    const paused = await t.asAdmin({ method: 'PUT', url: `/api/admin/integrations/${item.id}`, payload: { status: 'paused' } });
    expect(paused.json()).toMatchObject({ status: 'paused', next: null });
    expect((await t.asAdmin({ method: 'POST', url: `/api/admin/integrations/${item.id}/sync`, payload: {} })).statusCode).toBe(400);
    const swapped = await t.asAdmin({ method: 'PUT', url: `/api/admin/integrations/${item.id}`, payload: { credentials: { apiKey: 'two' } } });
    expect(swapped.json().missingCredentials).toEqual([]);
    const cleared = await t.asAdmin({ method: 'PUT', url: `/api/admin/integrations/${item.id}`, payload: { clearCredentials: true, status: 'active' } });
    expect(cleared.json()).toMatchObject({ hasCredentials: false, missingCredentials: ['apiKey'], status: 'active' });
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/integrations/${item.id}` })).statusCode).toBe(200);
    expect((await t.db.prepare('SELECT COUNT(*) n FROM integration_runs WHERE integration_id = ?').get(item.id) as { n: number }).n).toBe(0);
  });
});
