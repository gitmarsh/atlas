import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from './slices/test-helpers.js';

describe('workspace: companies, layouts, assets, expirations, relations (slice B)', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('returns the slice B collections with the seeded counts in the prototype shape', async () => {
    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    const seed = await t.db.prepare('SELECT COUNT(*) n FROM companies').get() as { n: number };
    expect(seed.n).toBe(1);
    expect(ws.companies.length).toBe(1);
    expect(ws.companies[0]).toMatchObject({ id: 'exampleco', name: 'ExampleCo', type: 'Client', idNumber: 'EC-001', city: 'Austin', archived: false });
    expect(ws.companies[0].notes).toContain('<h3>Hours of Operation</h3>');
    expect(ws.layouts.length).toBe(34);
    const apps = ws.layouts.find((l: { id: string }) => l.id === 'applications');
    expect(ws.layouts[0].id).toBe('active-directory-identity'); // by name
    expect(apps).toMatchObject({ id: 'applications', name: 'Applications', icon: 'applications' });
    expect(ws.layouts.filter((l: { id: string; icon: string }) => l.icon !== l.id)).toEqual([]); // each has its own colour icon
    expect(apps.cols).toEqual(['Category', 'Version', 'Importance']);
    expect(apps.fields.length).toBeGreaterThan(0);
    expect(ws.assets.length).toBe(22);
    const backup = ws.assets.find((a: { layout: string }) => a.layout === 'backup');
    expect(backup).toMatchObject({ id: '0b4fa68fe6bf', company: 'exampleco', name: 'Nightly Server Backup', createdBy: 'Atlas' });
    expect(backup.fields[0]).toMatchObject({ l: 'Backup Type' });
    expect(backup.fields.find((f: { l?: string }) => f.l === 'Backup Description')).toMatchObject({ full: 1 });
    expect(backup.fields.some((f: { h?: string }) => f.h === 'Local Backup')).toBe(true);
    expect(Array.isArray(backup.comments)).toBe(true);
    // derived from the expiry fields, so it also catches the renewal date the prototype's static list missed
    expect(ws.expirations.map((e: { asset: string; type: string }) => [e.asset, e.type])).toEqual(expect.arrayContaining([['777fa63b9cb1', 'End Date'], ['c4a67dc068f3', 'Next Battery Replacement']]));
    expect(ws.expirations.length).toBe(5);
    expect(ws.expirations[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ws.relations).toEqual([]);
  });

  it('reflects created, related and deleted records on the next load', async () => {
    const companyId = (await t.asAdmin({ method: 'POST', url: '/api/companies', payload: { name: 'Wireframe Ltd', city: 'Leeds' } })).json().id;
    const asset = (await t.asAdmin({ method: 'POST', url: `/api/companies/${companyId}/assets`, payload: { layoutId: 'applications', name: 'Acme Suite', fields: [{ fieldId: 'fld_applications_2', value: '2030-01-01' }] } })).json();
    await t.asAdmin({ method: 'POST', url: '/api/relations', payload: { a: { type: 'company', id: companyId }, b: { type: 'asset', id: asset.id } } });
    let ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.companies.length).toBe(2);
    expect(ws.assets.length).toBe(23);
    expect(ws.assets.find((a: { id: string }) => a.id === asset.id).companyName).toBe('Wireframe Ltd');
    expect(ws.relations).toEqual([{ id: expect.any(String), a: { type: 'company', id: companyId }, b: { type: 'asset', id: asset.id } }]);

    await t.asAdmin({ method: 'DELETE', url: `/api/companies/${companyId}` });
    ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.companies.length).toBe(1);
    expect(ws.assets.length).toBe(22);
    expect(ws.relations).toEqual([]);
  });
});
