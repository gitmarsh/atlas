import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from './slices/test-helpers.js';
import { testDb } from './test/database.js';

describe('workspace, search and dashboard', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('returns the shared collections in the prototype shape', async () => {
    const r = await t.asAdmin({ method: 'GET', url: '/api/workspace' });
    expect(r.statusCode).toBe(200);
    const ws = r.json();
    expect(ws.user.name).toBe('Marshall Hearn');
    expect(ws.instance).toBe('Atlas');
    expect(ws.flagTypes.map((f: { id: string }) => f.id)).toEqual(['critical', 'needs-review', 'break-glass', 'compliance']);
    expect(ws.flags.length).toBe(8);
    expect(ws.flags[0]).toMatchObject({ type: 'article', record: 'f60e8fa0aa38', flag: 'compliance', by: 'Atlas' });
    expect(ws.activity[0].action).toBe('signed in');
    expect(ws.integrations[0].name).toBe('Ninja');
    expect(ws.prefs.theme).toBe(''); // like the computer, until somebody chooses
  });

  it('searches by scope with the App.search semantics', async () => {
    const all = (await t.asAdmin({ method: 'GET', url: '/api/search?q=firewall' })).json();
    expect(all.password.map((p: { id: string }) => p.id)).toEqual(['4274ece643cd']);
    expect(all.asset.map((a: { id: string }) => a.id).length).toBe(1);
    const scoped = (await t.asAdmin({ method: 'GET', url: '/api/search?q=firewall&scope=asset' })).json();
    expect(scoped.password).toEqual([]);
    const deep = (await t.asAdmin({ method: 'GET', url: '/api/search?q=active&comprehensive=1' })).json();
    expect(deep.password.map((p: { id: string }) => p.id)).toEqual(['f19e7e5078d8']);
    expect((await t.asAdmin({ method: 'GET', url: '/api/search?q=' })).json().asset).toEqual([]);
    expect((await t.asAdmin({ method: 'GET', url: '/api/search?q=exampleco&scope=company' })).json().company[0].id).toBe('exampleco');
  });

  it('builds the dashboard blocks', async () => {
    const r = (await t.asAdmin({ method: 'GET', url: '/api/dashboard' })).json();
    expect(r.user.name).toBe('Marshall Hearn');
    expect(r.counts).toEqual({ activeClients: 1, activeArticles: 3, activeAssets: 22, activeWebsites: 1, quality: [0, 0, 0, 0, 1] });
    expect(r.flagged.length).toBe(8);
    expect(r.flagged[0].record.name).toBe('Security Incident Response Plan');
    expect(r.flagged[0].flag.id).toBe('compliance');
    expect(Array.isArray(r.expiring)).toBe(true);
    const exp = (await t.asAdmin({ method: 'GET', url: '/api/expirations?days=3650' })).json().items;
    expect(exp.map((e: { asset: string; type: string }) => [e.asset, e.type])).toContainEqual(['777fa63b9cb1', 'End Date']);
    expect(r.activity.length).toBe(4);
    expect(r.integrations[0].name).toBe('Ninja');
  });

  it('serves the prototype at / unless disabled', async () => {
    const { buildApp } = await import('./app.js');
    const app = await buildApp({ database: (await testDb('sample')).url, seed: true });
    const idx = await app.inject({ method: 'GET', url: '/' });
    expect(idx.statusCode).toBe(200);
    expect(idx.body).toContain('Sign in to your account');
    const js = await app.inject({ method: 'GET', url: '/assets/app-core.js' });
    expect(js.headers['content-type']).toContain('javascript');
    await app.close();
  });
});
