import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from '../test/app.js';

describe('companies, layouts, assets', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the prototype companies, layouts and assets with their ids', async () => {
    const r = await t.asAdmin({ method: 'GET', url: '/api/companies?archived=all' });
    expect(r.statusCode).toBe(200);
    expect(r.json().items.map((c: { id: string }) => c.id)).toEqual(['exampleco']);
    const lay = await t.asAdmin({ method: 'GET', url: '/api/asset-layouts' });
    expect(lay.json().items).toHaveLength(34);
    const ups = lay.json().items.find((l: { id: string }) => l.id === 'ups-pdu');
    expect(ups.fields.find((f: { label: string }) => f.label === 'Next Battery Replacement')).toMatchObject({ type: 'date', expiry: true });
    expect(ups.fields.find((f: { label: string }) => f.label === 'Serial Number').type).toBe('text');
    const assets = await t.asAdmin({ method: 'GET', url: '/api/companies/exampleco/assets/ups-pdu' });
    const item = assets.json().items[0];
    expect(item.id).toBe('c4a67dc068f3');
    expect(item.fields[0]).toEqual({ l: 'Model', v: 'Smart-UPS SMT1500RM2UC', full: 0 });
    expect(item.companyName).toBe('ExampleCo');
  });

  it('requires a session', async () => {
    const r = await t.anon({ method: 'GET', url: '/api/companies' });
    expect(r.statusCode).toBe(401);
  });

  /* ---------- companies ---------- */
  it('creates, reads, updates and archives a company', async () => {
    const bad = await t.asAdmin({ method: 'POST', url: '/api/companies', payload: { name: '  ', type: 'Client' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.name).toBe('Name is required');

    const r = await t.asAdmin({ method: 'POST', url: '/api/companies', payload: { name: ' Acme Corp ', type: 'MSP', city: 'Austin', website: 'acme.example' } });
    expect(r.statusCode).toBe(201);
    const c = r.json();
    expect(c).toMatchObject({ name: 'Acme Corp', type: 'MSP', city: 'Austin', archived: false });
    expect(c.createdBy).toBe('Marshall Hearn');
    const cid = c.id as string;

    const got = await t.asAdmin({ method: 'GET', url: `/api/companies/${cid}` });
    expect(got.json().name).toBe('Acme Corp');

    const list = await t.asAdmin({ method: 'GET', url: '/api/companies' });
    expect(list.json().items.map((x: { id: string }) => x.id)).toContain(cid);

    const put = await t.asAdmin({ method: 'PUT', url: `/api/companies/${cid}`, payload: { name: 'Acme Corporation', phone: '555' } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ name: 'Acme Corporation', phone: '555', city: 'Austin', type: 'MSP' });

    const arch = await t.asAdmin({ method: 'POST', url: `/api/companies/${cid}/archive`, payload: { archived: true } });
    expect(arch.json().archived).toBe(true);
    const active = await t.asAdmin({ method: 'GET', url: '/api/companies' });
    expect(active.json().items.map((x: { id: string }) => x.id)).not.toContain(cid);
    const archived = await t.asAdmin({ method: 'GET', url: '/api/companies?archived=true' });
    expect(archived.json().items.map((x: { id: string }) => x.id)).toEqual([cid]);

    const bulk = await t.asAdmin({ method: 'POST', url: '/api/companies/bulk', payload: { ids: [cid, 'nope'], archived: false } });
    expect(bulk.json()).toEqual({ updated: 1 });
    expect((await t.asAdmin({ method: 'GET', url: `/api/companies/${cid}` })).json().archived).toBe(false);

    const activity = await t.db.prepare("SELECT action, title FROM activity_log WHERE record_type = 'company' AND record_id = ? ORDER BY created_at, rowid").all(cid) as { action: string }[];
    expect(activity.map((a) => a.action)).toEqual(['created', 'updated', 'archived', 'restored']);
  });

  it('answers 404 for unknown companies and 400 for bad bodies', async () => {
    expect((await t.asAdmin({ method: 'GET', url: '/api/companies/nope' })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'PUT', url: '/api/companies/nope', payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/archive', payload: { archived: 'yes' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/companies/bulk', payload: { ids: [] } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'GET', url: '/api/companies/nope/assets/backup' })).statusCode).toBe(404);
  });

  /* ---------- asset layouts ---------- */
  it('manages layouts as admin only', async () => {
    const user = await t.addUser('someone@ariat.local');
    expect((await t.as(user, { method: 'POST', url: '/api/admin/asset-layouts', payload: { name: 'X' } })).statusCode).toBe(403);
    expect((await t.as(user, { method: 'GET', url: '/api/admin/asset-layouts' })).statusCode).toBe(403);
    expect((await t.as(user, { method: 'GET', url: '/api/asset-layouts' })).statusCode).toBe(200);

    const fields = [
      { id: 'name', label: 'Hostname', section: null, type: 'text', wide: false, expiry: false },
      { id: 'port', label: 'Port', section: null, type: 'number', wide: false, expiry: false },
      { id: 'exp', label: 'Renewal Date', section: 'Support', type: 'date', wide: false, expiry: true },
    ];
    const bad = await t.asAdmin({ method: 'POST', url: '/api/admin/asset-layouts', payload: { name: 'Servers', fields: [{ ...fields[0]! }, { ...fields[0]!, id: 'b' }] } });
    expect(bad.statusCode).toBe(400);
    const r = await t.asAdmin({ method: 'POST', url: '/api/admin/asset-layouts', payload: { name: 'Servers', icon: 'database', listColumns: ['Hostname'], fields } });
    expect(r.statusCode).toBe(201);
    const lid = r.json().id as string;
    expect(r.json()).toMatchObject({ name: 'Servers', icon: 'database', listColumns: ['Hostname'], assetCount: 0 });
    expect(r.json().fields).toHaveLength(3);

    const put = await t.asAdmin({ method: 'PUT', url: `/api/admin/asset-layouts/${lid}`, payload: { name: 'Servers & hosts', fields, desc: 'desc' } });
    expect(put.json()).toMatchObject({ name: 'Servers & hosts', desc: 'desc', listColumns: [] });

    const asset = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: lid, name: 'SRV-1', fields: [{ fieldId: 'port', value: '443' }] } });
    expect(asset.statusCode).toBe(201);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/asset-layouts/${lid}` })).statusCode).toBe(409);
    expect((await t.asAdmin({ method: 'DELETE', url: '/api/assets/' + asset.json().id })).statusCode).toBe(204);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/asset-layouts/${lid}` })).statusCode).toBe(204);
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/asset-layouts/${lid}` })).statusCode).toBe(404);
  });

  /* ---------- assets ---------- */
  it('creates assets from the layout template and validates values', async () => {
    const layout = (await t.asAdmin({ method: 'GET', url: '/api/asset-layouts' })).json().items.find((l: { id: string }) => l.id === 'computer-assets');
    const fid = (label: string) => layout.fields.find((f: { label: string }) => f.label === label).id;
    const fields = [{ fieldId: fid('Model'), value: 'OptiPlex' }, { fieldId: fid('Notes'), value: 'notes here' }];
    const bad = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: 'computer-assets', name: 'PC-1', fields: [{ fieldId: 'nope', value: 'x' }, { fieldId: 'fld_databases_1', value: 'x' }] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details).toEqual({ 'fields.0.fieldId': expect.any(String), 'fields.1.fieldId': expect.any(String) });

    const r = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: 'computer-assets', name: 'PC-1', fields } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ company: 'exampleco', layout: 'computer-assets', name: 'PC-1', createdBy: 'Marshall Hearn' });
    const labels = r.json().fields.map((f: { l?: string }) => f.l);
    expect(labels.slice(0, 3)).toEqual(['Brand', 'Model', 'Memory']);
    expect(labels.at(-1)).toBe('Notes');
    const notes = r.json().fields.at(-1);
    expect(notes).toMatchObject({ l: 'Notes', v: 'notes here', full: 1 });

    const num = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: 'databases', name: 'DB-2', fields: [{ fieldId: 'fld_databases_2', value: 'abc' }] } });
    expect(num.statusCode).toBe(400);
    expect(num.json().error.details['fields.fld_databases_2']).toBe('Enter a number');
    expect((await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: 'databases', name: '' } })).statusCode).toBe(400);
  });

  it('updates assets, keeps rich html for unchanged values and links urls', async () => {
    const id = '4c171eda986e'; // Dell vendor with rich notes and a mailto href
    const before = (await t.asAdmin({ method: 'GET', url: `/api/assets/${id}` })).json();
    const rich = before.fields.find((f: { l: string }) => f.l === 'Notes');
    expect(rich.html).toContain('<p>');
    const poc = before.fields.find((f: { l: string }) => f.l === 'POC Email Address');
    expect(poc.href).toBe('mailto:mike.tran@dell.com');

    const fieldIds = (await t.asAdmin({ method: 'GET', url: '/api/asset-layouts' })).json().items.find((l: { id: string }) => l.id === 'vendors').fields as { id: string; label: string }[];
    const keep = before.fields.filter((f: { l?: string }) => f.l).map((f: { l: string; v: string }) => ({ fieldId: fieldIds.find((x) => x.label === f.l)!.id, value: f.v }));
    const r = await t.asAdmin({ method: 'PUT', url: `/api/assets/${id}`, payload: { name: 'Dell', fields: keep.map((f: { fieldId: string; value: string }) => (fieldIds.find((x) => x.id === f.fieldId)!.label === 'Webpage' ? { fieldId: f.fieldId, value: 'https://www.dell.com/en-us' } : f)) } });
    expect(r.statusCode).toBe(200);
    expect(r.json().name).toBe('Dell');
    expect(r.json().updatedBy).toBe('Marshall Hearn');
    expect(r.json().fields.find((f: { l: string }) => f.l === 'Notes').html).toBe(rich.html);
    expect(r.json().fields.find((f: { l: string }) => f.l === 'Webpage').href).toBe('https://www.dell.com/en-us');
    expect(r.json().comments).toEqual([]);

    expect((await t.asAdmin({ method: 'PUT', url: `/api/assets/${id}`, payload: {} })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'PUT', url: '/api/assets/nope', payload: { name: 'x' } })).statusCode).toBe(404);
  });

  it('keeps what a field held that was taken out of the layout, and shows a date under Expirations as soon as the field counts', async () => {
    const f = (id: string, label: string, type: string, expiry = false) => ({ id, label, section: null, type, wide: false, expiry });
    const put = (fields: object[]) => t.asAdmin({ method: 'PUT', url: `/api/admin/asset-layouts/${lid}`, payload: { name: 'Boxes', fields } });
    const lid = (await t.asAdmin({ method: 'POST', url: '/api/admin/asset-layouts', payload: { name: 'Boxes', fields: [f('a', 'Model', 'text'), f('b', 'Ends', 'date'), f('c', 'Key', 'secret')] } })).json().id as string;
    const id = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: lid, name: 'Box', fields: [{ fieldId: 'a', value: 'X1' }, { fieldId: 'b', value: '2031-05-06' }, { fieldId: 'c', value: 'k3y' }] } })).json().id as string;
    const expires = async () => ((await t.asAdmin({ method: 'GET', url: '/api/expirations' })).json().items as { asset: string; date: string }[]).filter((x) => x.asset === id).map((x) => x.date);
    const save = async (fields: object[]) => { const r = await t.asAdmin({ method: 'PUT', url: `/api/assets/${id}`, payload: { fields } }); expect(r.statusCode).toBe(200); return r.json().fields as { l: string; v: string }[]; };
    expect(await expires()).toEqual([]); await put([f('a', 'Model', 'text'), f('b', 'Ends', 'date', true), f('c', 'Key', 'secret')]); expect(await expires()).toEqual(['2031-05-06']);
    await put([f('a', 'Model', 'text')]); expect(await expires()).toEqual([]);
    for (const v of ['X2', 'X3']) expect((await save([{ fieldId: 'a', value: v }])).map((x) => [x.l, x.v])).toEqual([['Model', v], ['Ends', '2031-05-06']]); // and the secret is not shown
    await put([f('a', 'Model', 'text'), f('b', 'Ends', 'date', true), f('c', 'Key', 'secret')]); expect(await expires()).toEqual(['2031-05-06']);
    expect((await t.asAdmin({ method: 'GET', url: `/api/assets/${id}/fields/c/reveal` })).json().value).toBe('k3y');
    expect((await save([{ fieldId: 'a', value: '' }, { fieldId: 'b', value: '' }])).filter((x) => x.v)).toEqual([]);
  });

  it('adds and removes comments', async () => {
    const id = '7fdf133bf0ef';
    const r = await t.asAdmin({ method: 'POST', url: `/api/assets/${id}/comments`, payload: { text: ' Swapped the drive ' } });
    expect(r.statusCode).toBe(201);
    expect(r.json().item).toMatchObject({ who: 'Marshall Hearn', text: 'Swapped the drive' });
    expect(r.json().item.at).toMatch(/^\d{4}-/);
    const list = await t.asAdmin({ method: 'GET', url: `/api/assets/${id}/comments` });
    expect(list.json().items).toHaveLength(1);
    expect((await t.asAdmin({ method: 'POST', url: `/api/assets/${id}/comments`, payload: { text: '  ' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/assets/${id}/comments/nope` })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/assets/${id}/comments/${r.json().item.id}` })).statusCode).toBe(204);
    expect((await t.asAdmin({ method: 'GET', url: `/api/assets/${id}/comments` })).json().items).toHaveLength(0);
  });

  it('lists assets per company and globally', async () => {
    const perCompany = await t.asAdmin({ method: 'GET', url: '/api/global/assets/applications' });
    expect(perCompany.json().items.map((a: { id: string }) => a.id).sort()).toEqual(['551710fb6fee', '6ed30255b967']);
    expect(perCompany.json().items[0].companyName).toBe('ExampleCo');
    const unknown = await t.asAdmin({ method: 'GET', url: '/api/global/assets/nope' });
    expect(unknown.statusCode).toBe(404);
  });

  it('derives expirations from expiry fields', async () => {
    const all = await t.asAdmin({ method: 'GET', url: '/api/expirations' });
    expect(all.json().items.map((e: { type: string; date: string }) => [e.type, e.date])).toEqual([
      ['Renewal Date', '2026-08-01'], ['Next Battery Replacement', '2027-06-10'], ['End Date', '2028-01-14'],
    ]);
    expect(all.json().items[0]).toMatchObject({ asset: '16aaaa01b63a', assetName: 'Cyber Liability — Coalition', companyId: 'exampleco', companyName: 'ExampleCo' });
    const soon = await t.asAdmin({ method: 'GET', url: '/api/expirations?days=30' });
    expect(soon.statusCode).toBe(200);
    const one = await t.asAdmin({ method: 'GET', url: '/api/expirations?companyId=exampleco' });
    expect(one.json().items).toHaveLength(3);
    expect((await t.asAdmin({ method: 'GET', url: '/api/expirations?days=abc' })).statusCode).toBe(400);
  });

  it('imports and exports CSV', async () => {
    const csv = 'Name,Model,Memory,Port\r\nPC-Import-1,"Dell, Inc.",16 GB,\r\nPC-Import-2,,,x\r\n';
    const bad = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets/import', payload: { layoutId: 'databases', csv } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details['row3.Port']).toBe('Enter a number');

    const r = await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets/import', payload: { layoutId: 'computer-assets', csv } });
    expect(r.json()).toEqual({ imported: 2 });
    const list = await t.asAdmin({ method: 'GET', url: '/api/companies/exampleco/assets/computer-assets' });
    const imported = list.json().items.find((a: { name: string }) => a.name === 'PC-Import-1');
    expect(imported.fields.find((f: { l: string }) => f.l === 'Model').v).toBe('Dell, Inc.');
    expect(imported.fields.find((f: { l: string }) => f.l === 'Memory').v).toBe('16 GB');

    expect((await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets/import', payload: { layoutId: 'computer-assets', csv: 'Model,Memory\n' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets/import', payload: { layoutId: 'computer-assets', csv: 'a,b\n1,2\n' } })).statusCode).toBe(400);

    const exp = await t.asAdmin({ method: 'GET', url: '/api/companies/exampleco/assets/computer-assets/export.csv' });
    expect(exp.statusCode).toBe(200);
    expect(exp.headers['content-type']).toContain('text/csv');
    expect(exp.body.split('\n')[0]).toBe('name,Brand,Model,Memory,Hard drive size,Service tag,Operating system,Notes');
    expect(exp.body).toContain('PC-Import-1,,"Dell, Inc.",16 GB,,,');
    expect((await t.asAdmin({ method: 'GET', url: '/api/companies/nope/assets/computer-assets/export.csv' })).statusCode).toBe(404);
  });

  it('deletes assets with their fields, comments and flags', async () => {
    const id = 'b23deacead95'; // flagged asset
    expect(await t.db.prepare('SELECT COUNT(*) n FROM flags WHERE record_id = ?').get(id)).toMatchObject({ n: 1 });
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/assets/${id}` })).statusCode).toBe(204);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM assets WHERE id = ?').get(id)).toMatchObject({ n: 0 });
    expect(await t.db.prepare('SELECT COUNT(*) n FROM asset_fields WHERE asset_id = ?').get(id)).toMatchObject({ n: 0 });
    expect(await t.db.prepare('SELECT COUNT(*) n FROM flags WHERE record_id = ?').get(id)).toMatchObject({ n: 0 });
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/assets/${id}` })).statusCode).toBe(404);
  });

  it('cascades company deletion to its assets and record meta', async () => {
    const r = await t.asAdmin({ method: 'POST', url: '/api/companies', payload: { name: 'Doomed Co' } });
    const cid = r.json().id;
    const a = await t.asAdmin({ method: 'POST', url: `/api/companies/${cid}/assets`, payload: { layoutId: 'backup', name: 'Job' } });
    await t.asAdmin({ method: 'POST', url: '/api/flags', payload: { type: 'asset', recordId: a.json().id, flagTypeId: 'critical', description: '' } });
    await t.asAdmin({ method: 'POST', url: '/api/favorites/company/' + cid });
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/companies/${cid}` })).statusCode).toBe(204);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM assets WHERE company_id = ?').get(cid)).toMatchObject({ n: 0 });
    expect(await t.db.prepare('SELECT COUNT(*) n FROM asset_fields WHERE asset_id = ?').get(a.json().id)).toMatchObject({ n: 0 });
    expect(await t.db.prepare('SELECT COUNT(*) n FROM flags WHERE record_id = ?').get(a.json().id)).toMatchObject({ n: 0 });
    expect(await t.db.prepare('SELECT COUNT(*) n FROM favorites WHERE record_id = ?').get(cid)).toMatchObject({ n: 0 });
    expect(await t.db.prepare("SELECT action FROM activity_log WHERE record_type IS NULL AND title = 'Doomed Co' ORDER BY created_at DESC LIMIT 1").get()).toMatchObject({ action: 'deleted' });
    expect((await t.asAdmin({ method: 'GET', url: `/api/companies/${cid}` })).statusCode).toBe(404);
  });
});
