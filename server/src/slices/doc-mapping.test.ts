/* Where the documents of NinjaOne go in Atlas: by itself, by hand, and through the assistant. The stand-in has the
   shapes of its Public API 2.0 spec. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { looksSecret, pairFields, suggest } from '../integrations/doc-mapping.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { sendEdited } from '../integrations/doc-sync.js';
import { decryptSecret } from './crypto.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, id: string, docs: Rec[], templates: Rec[], writes: { path: string; body: any }[], clock: number;
const field = (fieldName: string, fieldLabel: string, fieldType = 'TEXT') => ({ fieldId: 1, fieldLabel, fieldName, fieldType, fieldApiPermission: 'READ_WRITE' });
const doc = (documentId: number, documentTemplateId: number, documentName: string, values: Rec, organizationId = 10) => ({ documentId, organizationId, documentTemplateId, documentName, documentUpdateTime: 1, fields: Object.entries(values).map(([name, value]) => ({ name, value })) });
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };

beforeEach(async () => {
  writes = []; clock = 1;
  templates = [
    { id: 1, name: 'Printing', fields: [field('ip', 'IP Addres'), field('model', 'Model'), field('path', 'Print Drivers Path'), field('contact', 'Support Phone'), field('notes', 'Notes')] },
    { id: 2, name: 'Wireless', fields: [field('ssid', 'SSID'), field('pw', 'Password'), field('guest', 'Bridge Mode', 'CHECKBOX')] },
    { id: 3, name: 'Server', fields: [field('role', 'Role'), field('notes', 'Notes', 'WYSIWYG')] },
    { id: 4, name: 'Beekeeping', fields: [field('hives', 'Hives', 'NUMERIC')] },
  ];
  docs = [doc(11, 1, 'Front desk', { ip: '192.0.2.9', model: 'M404', path: '\\\\srv\\drv', contact: '555-0100', notes: 'Tray 2 jams & sticks' }), doc(12, 2, 'Office', { ssid: 'Office', pw: 'wifi-pass-1', guest: true }),
    doc(13, 3, 'srv-app1', { role: 'Files', notes: { html: '<p>In rack <b>2</b></p>' } }), doc(14, 3, 'SRV-OLD', { role: 'Legacy' }), doc(15, 4, 'Roof', { hives: 3 })];
  vi.stubGlobal('fetch', async (input: URL | string, init: { method?: string; body?: string } = {}) => {
    const url = new URL(String(input)), path = url.pathname, method = init.method ?? 'GET', json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (path === '/ws/oauth/token') return json({ access_token: 'x', expires_in: 3600 });
    const body = init.body ? JSON.parse(init.body) : null; if (method !== 'GET') writes.push({ path, body });
    const orgs = (url.searchParams.get('organizationIds') ?? '').split(',');
    switch (`${method} ${path}`) {
      case 'GET /v2/organizations': return json([{ id: 10, name: 'ExampleCo' }].filter((o) => o.id > Number(url.searchParams.get('after') ?? 0)));
      case 'GET /v2/document-templates': return json(templates);
      case 'GET /v2/organization/documents': return json(docs.filter((d) => orgs.includes(String(d.organizationId))));
      case 'GET /v2/organization/10/documents': return json(docs.filter((d) => d.organizationId === 10));
      case 'GET /v2/queries/antivirus-status': case 'GET /v2/queries/software': return json({ results: [] });
      case 'PATCH /v2/organization/documents': { const d = docs.find((x) => x.documentId === body[0].documentId)!; if (body[0].documentName) d.documentName = body[0].documentName; for (const [name, value] of Object.entries(body[0].fields ?? {})) { d.fields = d.fields.filter((f: Rec) => f.name !== name); d.fields.push({ name, value }); } d.documentUpdateTime = ++clock; return json([d]); }
      case 'POST /v2/organization/documents': { const d = doc(100 + docs.length, body[0].documentTemplateId, body[0].documentName, body[0].fields); docs.push(d); return json([d]); }
    }
    return json([]);
  });
  t = await makeTestApp();
  id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: `c-${Math.random()}`, clientSecret: 's' }, schedule: 'manual' })).body.id;
  await call('POST', `/api/admin/integrations/${id}/sync`, {});
  await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '10', companyId: 'exampleco' }] });
});
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });

const mode = (way: string, more: Rec = {}) => call('PUT', `/api/admin/integrations/${id}`, { config: { docs: way, ...more } });
const sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'docs' })).body.runs[0] as Rec;
const layouts = async () => (await call('GET', '/api/asset-layouts')).body.items as Rec[];
const layout = async (name: string) => (await layouts()).find((l) => l.name === name || l.id === name)!;
const assets = async () => (await call('GET', '/api/workspace')).body.assets as Rec[];
const asset = async (name: string) => (await assets()).find((a) => a.name === name)!;
const value = (a: Rec, label: string) => { const f = a.fields.find((x: Rec) => x.l === label); return f?.html ?? f?.v; };
const mapping = async () => (await call('GET', `/api/admin/integrations/${id}/mapping`)).body as Rec;
const map = (list: Rec[], manual = true) => call('PUT', `/api/admin/integrations/${id}/mapping`, { manual, templates: list });
const edit = async (a: Rec, changes: Rec) => { const l = await layout(a.layout); return await call('PUT', `/api/assets/${a.id}`, { fields: l.fields.filter((f: Rec) => f.type !== 'secret' || f.label in changes).map((f: Rec) => ({ fieldId: f.id, value: changes[f.label] ?? value(a, f.label) ?? '' })) }); };
/** An asset another sync looks after. */
const device = async (name: string, layoutId = 'virtual-machines') => { const a = (await call('POST', '/api/companies/exampleco/assets', { layoutId, name, fields: [] })).body; await t.db.prepare("INSERT INTO asset_links (integration_id, external_id, source_id, asset_id) VALUES (?, ?, '10', ?)").run(id, `dev-${name}`, a.id); return a.id as string; };
const stored = async (assetId: string, label: string) => (await t.db.prepare('SELECT value FROM asset_fields WHERE asset_id = ? AND label = ?').get(assetId, label) as { value: string } | undefined)?.value;
/** What an update from the version before finds: every template in a layout of its own under “NinjaOne”, all in plain text. */
const before = async () => {
  await mode('in');
  await map((await mapping()).templates.map((x: Rec) => ({ id: x.id, to: 'own', device: false, fields: {}, secret: [] }))); await sync();
  await t.db.prepare('DELETE FROM doc_mappings').run(); await t.db.prepare("UPDATE doc_layouts SET chosen = ''").run();
  await t.db.prepare("UPDATE asset_layouts SET category = 'NinjaOne' WHERE id IN (SELECT layout_id FROM doc_layouts)").run();
  await t.db.prepare("UPDATE asset_layouts SET name = name || ' (NinjaOne)' WHERE id IN (SELECT layout_id FROM doc_layouts WHERE template_id = '1') AND name NOT ILIKE '%NinjaOne%'").run();
  await t.db.prepare("UPDATE asset_layouts SET name = 'Wireless (NinjaOne)' WHERE id IN (SELECT layout_id FROM doc_layouts WHERE template_id = '2')").run();
};

describe('what fits together', () => {
  it('knows the usual names of a template', () => {
    const all = [{ id: 'printing', name: 'Printing' }, { id: 'computer-assets', name: 'Computer Assets' }, { id: 'lay_1', name: 'Beekeeping' }];
    expect(suggest('Printers', all)).toMatchObject({ layoutId: 'printing', device: false });
    expect(suggest('Servers', all)).toMatchObject({ layoutId: 'computer-assets', device: true });
    expect(suggest('beekeeping', all)).toMatchObject({ layoutId: 'lay_1' });
    expect(suggest('Wireless', all)).toMatchObject({ layoutId: null, name: 'Wi-Fi Networks', category: 'Network' });
    expect(suggest('Domain', all)).toMatchObject({ layoutId: null, name: 'Domain' }); // the layout it would go to is not there
  });
  it('tells a password from a word about passwords', () => {
    for (const l of ['Password', 'WiFi Passphrase', 'Pre-Shared Key', 'Account PIN', 'Default Credentials', 'PSK']) expect([l, looksSecret(l, 'text')]).toEqual([l, true]);
    for (const l of ['Password policy', 'Password expires', 'Pinnacle ID', 'Shipping address', 'Key contact', 'Password manager']) expect([l, looksSecret(l, 'text')]).toEqual([l, false]);
    expect(looksSecret('Password', 'checkbox')).toBe(false);
  });
  it('pairs fields by name, never a value with a field that cannot hold it', () => {
    const f = (key: string, label: string, type = 'text') => ({ key, label, type: type as any, section: null, fixed: false }), x = (fid: string, label: string, type = 'text') => ({ id: fid, label, type: type as any, section: null, wide: false, expiry: false });
    expect(pairFields([f('a', 'LAN Gateway'), f('b', 'Notes', 'rich'), f('c', 'Speed'), f('d', 'Gateway')], [x('1', 'Gateway'), x('2', 'Notes'), x('3', 'Bandwidth')])).toEqual({ c: '3', d: '1' });
    expect(pairFields([f('a', 'Notes')], [x('1', 'Notes', 'rich')])).toEqual({ a: '1' });
    expect(pairFields([f('a', 'Path')], [x('1', 'Path', 'number')])).toEqual({});
  });
});

describe('by itself', () => {
  it('puts documents where such records already are, and a password where it is encrypted', async () => {
    const vm = await device('SRV-APP1'); await mode('in'); await sync();
    expect((await layouts()).some((l) => l.category === 'NinjaOne')).toBe(false);
    const p = await asset('Front desk'), pl = await layout('printing');
    expect(p.layout).toBe('printing');
    expect(['IP Address', 'Make/Model', 'Drivers Path', 'Notes', 'Support Phone'].map((l) => value(p, l))).toEqual(['192.0.2.9', 'M404', '\\\\srv\\drv', 'Tray 2 jams & sticks', '555-0100']);
    expect(pl.fields.filter((f: Rec) => /ip addres|notes/i.test(f.label)).length).toBe(2);
    const w = await asset('Office'), wl = await layout(w.layout);
    expect(wl).toMatchObject({ name: 'Wi-Fi Networks', category: 'Network' });
    expect(w.fields.find((f: Rec) => f.l === 'Password')).toMatchObject({ t: 'secret', has: true, v: '' });
    expect(decryptSecret((await stored(w.id, 'Password'))!)).toBe('wifi-pass-1');
    expect(JSON.stringify(await assets())).not.toContain('wifi-pass-1');
    // One server is a machine Atlas knows, the other one is not.
    const s = await asset('SRV-APP1');
    expect([s.id, s.layout, value(s, 'Role')]).toEqual([vm, 'virtual-machines', 'Files']);
    expect(JSON.stringify(s.fields)).toContain('<p>In rack <b>2</b></p>');
    expect((await assets()).filter((a) => a.name.toLowerCase() === 'srv-app1')).toHaveLength(1);
    expect((await asset('SRV-OLD')).layout).toBe('computer-assets');
    expect(await layout((await asset('Roof')).layout)).toMatchObject({ name: 'Beekeeping', category: 'Services' });
    expect(await sync()).toMatchObject({ status: 'ok', note: null });
  });

  it('moves what an earlier version put aside, keeps every record, and does it once', async () => {
    const vm = await device('SRV-APP1'); await before();
    const was = await assets(), old = await asset('Front desk'), wifi = was.find((a) => a.name === 'Office')!;
    expect([(await layout(old.layout)).category, (await layout(wifi.layout)).category, await stored(wifi.id, 'Password')]).toEqual(['NinjaOne', 'NinjaOne', 'wifi-pass-1']);
    await sync();
    const p = await asset('Front desk');
    expect([p.id, p.layout, value(p, 'IP Address'), value(p, 'Notes')]).toEqual([old.id, 'printing', '192.0.2.9', 'Tray 2 jams & sticks']);
    expect((await layouts()).filter((l) => l.category === 'NinjaOne' || /NinjaOne\)/.test(l.name))).toEqual([]);
    expect([(await asset('Office')).id, decryptSecret((await stored(wifi.id, 'Password'))!)]).toEqual([wifi.id, 'wifi-pass-1']);
    expect(JSON.stringify(await t.db.prepare('SELECT value, html FROM asset_fields').all())).not.toContain('wifi-pass-1');
    // The document of a known machine is on the machine now, and its copy is gone.
    expect((await assets()).filter((a) => /srv-app1/i.test(a.name)).map((a) => [a.id, value(a, 'Role')])).toEqual([[vm, 'Files']]);
    expect((await assets()).length).toBe(was.length - 1);
    const now = JSON.stringify([await assets(), await layouts()]);
    expect(await sync()).toMatchObject({ status: 'ok', note: null, upserted: 0 });
    expect(JSON.stringify([await assets(), await layouts()])).toBe(now);
  });

  it('keeps what somebody added to a record, also in fields of their own', async () => {
    await device('SRV-APP1'); await before();
    const s = (await assets()).find((a) => a.name === 'srv-app1')!, f = await asset('Front desk'), fl = await layout(f.layout);
    await call('POST', `/api/assets/${s.id}/comments`, { text: 'Ask Grace first' });
    await call('PUT', `/api/admin/asset-layouts/${fl.id}`, { ...fl, fields: [...fl.fields, { id: 'mine', label: 'Floor', type: 'text' }] });
    expect((await edit(f, { Floor: '3rd' })).status).toBe(200);
    await sync();
    expect((await assets()).find((a) => a.id === s.id)?.comments).toHaveLength(1);
    expect(value(await asset('Front desk'), 'Floor')).toBe('3rd');
  });
});

describe('a machine with a document on it', () => {
  it('is the one with the agent when NinjaOne lists it as a virtual machine too, and nobody when that does not tell', async () => {
    const seen = async (name: string, type: string, n: number) => { const vm = await device(`${name}#${n}`), f = (await layout('virtual-machines')).fields.find((x: Rec) => x.label === 'Device type') ?? {}; await t.db.prepare('UPDATE assets SET name = ? WHERE id = ?').run(name, vm);
      await t.db.prepare("DELETE FROM asset_fields WHERE asset_id = ? AND label = 'Device type'").run(vm); await t.db.prepare("INSERT INTO asset_fields (id, asset_id, position, label, value, field_id) VALUES (?, ?, 999, 'Device type', ?, ?)").run(`t-${n}`, vm, type, f.id ?? 'dt'); return vm; };
    await seen('SRV-APP1', 'Hyper-V virtual machine', 1); const agent = await seen('SRV-APP1', 'Windows server', 2); await seen('SRV-OLD', 'Windows server', 3); await seen('SRV-OLD', 'Windows server', 4);
    await mode('in'); await sync();
    expect((await assets()).filter((a) => value(a, 'Role')).map((a) => [a.name, a.id === agent, a.layout])).toEqual(expect.arrayContaining([['SRV-APP1', true, 'virtual-machines'], ['SRV-OLD', false, 'computer-assets']]));
  });
  it('stays its own: only the copied fields are read-only, and it outlives the document', async () => {
    const vm = await device('SRV-APP1'); await mode('in'); await sync();
    const s = await asset('SRV-APP1');
    expect(s.doc).toMatchObject({ mode: 'in', device: true });
    expect((await edit(s, { Role: 'Mine' })).status).toBe(409);
    const own = (await layout('virtual-machines')).fields.find((f: Rec) => f.type === 'text' && f.label !== 'Role').label;
    expect((await edit(s, { [own]: 'typed here' })).status).toBe(200);
    docs = docs.filter((d) => d.documentId !== 13); await sync();
    expect([(await asset('SRV-APP1'))?.id, value(await asset('SRV-APP1'), own)]).toEqual([vm, 'typed here']);
  });
  it('is not brought back by its document after it was archived', async () => {
    const vm = await device('SRV-APP1'); await mode('in'); await sync();
    await t.db.prepare("UPDATE assets SET archived_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(vm); await sync();
    expect((await t.db.prepare('SELECT archived_at FROM assets WHERE id = ?').get(vm) as Rec).archived_at).not.toBeNull();
  });
});

describe('by hand', () => {
  it('says where everything goes, and changes nothing by looking', async () => {
    await device('SRV-APP1'); await mode('in'); const m = await mapping();
    expect(m.manual).toBe(false);
    expect(m.templates.map((x: Rec) => [x.name, x.to, x.device, x.documents])).toEqual([['Beekeeping', 'own', false, 1], ['Printing', 'printing', false, 1], ['Server', 'computer-assets', true, 2], ['Wireless', 'own', false, 1]]);
    const w = m.templates.find((x: Rec) => x.name === 'Wireless');
    expect(w.fields.map((f: Rec) => [f.label, f.to, f.secret])).toEqual([['SSID', 'new', false], ['Password', 'new', true], ['Bridge Mode', 'new', false]]);
    expect(m.layouts.find((l: Rec) => l.id === 'printing').fields.length).toBeGreaterThan(3);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM doc_layouts').get()).toEqual({ n: 0 });
  });

  it('follows a person, field by field, and goes back', async () => {
    await mode('in'); await sync(); const was = await asset('Roof'), p = await asset('Front desk');
    const vendors = await layout('vendors'), notes = vendors.fields.find((f: Rec) => f.type === 'rich' || f.type === 'textarea');
    expect((await map([{ id: '4', to: 'vendors', device: false, fields: {}, secret: [] }, { id: '1', to: 'vendors', device: false, fields: { 'f:ip': 'no', 'f:notes': notes.id, 'f:model': 'new' }, secret: ['f:contact'] }])).status).toBe(200);
    await sync();
    const roof = await asset('Roof'), desk = await asset('Front desk');
    expect([roof.id, roof.layout, value(roof, 'Hives'), desk.id, desk.layout, value(desk, notes.label), value(desk, 'Model')]).toEqual([was.id, 'vendors', '3', p.id, 'vendors', 'Tray 2 jams & sticks', 'M404']);
    expect(desk.fields.some((f: Rec) => /ip addres/i.test(f.l ?? ''))).toBe(false);
    expect(decryptSecret((await stored(desk.id, 'Support Phone'))!)).toBe('555-0100');
    expect((await mapping()).manual).toBe(true);
    expect((await layouts()).some((l) => l.name === 'Beekeeping')).toBe(false);
    expect((await layout('printing')).fields.some((f: Rec) => f.label === 'Support Phone')).toBe(false); // it was only there for this
    expect(await sync()).toMatchObject({ note: null });

    await map([], false); await sync();
    const back = await asset('Front desk');
    expect([back.id, back.layout, value(back, 'IP Address'), value(back, 'Support Phone'), value(back, 'Notes')]).toEqual([p.id, 'printing', '192.0.2.9', '555-0100', 'Tray 2 jams & sticks']);
    expect((await layout('vendors')).fields.map((f: Rec) => f.id)).toEqual(vendors.fields.map((f: Rec) => f.id));
    expect((await mapping()).manual).toBe(false);
  });

  it('takes a document off a machine again', async () => {
    const vm = await device('SRV-APP1'); await mode('in'); await sync();
    await map([{ id: '3', to: 'computer-assets', device: false, fields: {}, secret: [] }]); await sync();
    const both = (await assets()).filter((a) => /srv-app1/i.test(a.name));
    expect(both).toHaveLength(2);
    expect(both.map((a) => [a.id === vm, value(a, 'Role') || ''])).toEqual(expect.arrayContaining([[true, ''], [false, 'Files']]));
    expect(await sync()).toMatchObject({ note: null });
  });

  it('refuses what cannot work', async () => {
    await mode('in');
    const safe = (await call('POST', '/api/admin/asset-layouts', { name: 'Safe', fields: [{ id: 'code', label: 'Code', type: 'secret' }, { id: 'n', label: 'Count', type: 'number' }] })).body;
    const no = async (more: Rec) => (await map([{ id: '1', to: safe.id, device: false, fields: {}, secret: [], ...more }])).status;
    expect(await no({ to: 'nowhere' })).toBe(400);
    expect(await no({ fields: { 'f:model': 'nope' } })).toBe(400);
    expect(await no({ fields: { 'f:model': 'n' } })).toBe(400);
    expect(await no({ fields: { 'f:model': 'code' } })).toBe(400); // not without encrypting it
    expect(await no({ fields: { 'f:model': 'code', 'f:ip': 'code' }, secret: ['f:model', 'f:ip'] })).toBe(400); // two into one
    expect(await no({ fields: { 'f:model': 'code' }, secret: ['f:model'] })).toBe(200);
    const tech = await t.addUser('tech@example.com');
    expect((await t.as(tech, { method: 'GET', url: `/api/admin/integrations/${id}/mapping` })).statusCode).toBe(403);
  });
});

describe('both ways', () => {
  it('sends an edit back to the field it came from, a password as the text it is there', async () => {
    await mode('both'); await sync(); await new Promise((r) => setTimeout(r, 5));
    expect((await edit(await asset('Office'), { Password: 'wifi-pass-2' })).status).toBe(200);
    expect((await edit(await asset('Front desk'), { 'Make/Model': 'M507' })).status).toBe(200);
    await sendEdited(t.db, docsProvider, new Set<string>());
    expect(writes.map((x) => x.body[0])).toEqual(expect.arrayContaining([{ documentId: 12, fields: { pw: 'wifi-pass-2' } }, { documentId: 11, fields: { model: 'M507' } }]));
    expect(writes).toHaveLength(2);
    expect(await sync()).toMatchObject({ status: 'ok' });
    expect(decryptSecret((await stored((await asset('Office')).id, 'Password'))!)).toBe('wifi-pass-2');
  });
  it('does not send records of a shared layout by accident', async () => {
    await call('POST', '/api/companies/exampleco/assets', { layoutId: 'printing', name: 'Made by hand', fields: [] }); await device('Seen by a sync', 'printing');
    await before(); await mode('both', { docsNew: true }); writes = []; await sync();
    expect(writes).toEqual([]);
    expect((await call('GET', `/api/admin/integrations/${id}`)).body.config.docsNew).toBeUndefined();
    const only = (await call('POST', `/api/admin/integrations/${id}/preview`, {})).body.there.added.map((x: Rec) => x.name);
    expect(only).toContain('Made by hand'); expect(only).not.toContain('Seen by a sync'); // offered, and only sent once somebody agrees
  });
});

describe('through the assistant', () => {
  const says = (...answers: object[]) => { const seen: Rec[] = [], ninja = fetch; vi.stubGlobal('fetch', async (u: URL | string, init: { body: string }) => { if (!String(u).startsWith('https://api.anthropic.com')) return ninja(u, init); seen.push(JSON.parse(init.body)); return new Response(JSON.stringify(answers.shift()), { status: 200 }); }); return seen; };
  const use = (name: string, input: object) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name, input }] }), done = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Shall I?' }] };
  const ask = async (as?: string) => { const o = { method: 'POST' as const, url: '/api/assistant', payload: { turns: [{ role: 'user', text: 'Put the printers under Vendors' }] } }; return (as ? await t.as(as, o) : await t.asAdmin(o)).json(); };
  beforeEach(async () => { await mode('in'); await call('PUT', '/api/admin/ai', { provider: 'anthropic', key: 'sk-ant-x' }); });

  it('proposes a change, and only a click of an administrator makes it', async () => {
    const seen = says(use('mapping', {}), use('propose_mapping', { template: 'Printing', layout: 'Vendors', fields: [{ from: 'IP Addres', to: 'leave out' }, { from: 'Support Phone', encrypt: true }] }), done);
    const r = await ask(), shown = seen[1]!.messages.at(-1).content[0].content as string;
    expect(shown).toContain('Printing'); expect(shown).not.toMatch(/wifi-pass-1|192\.0\.2\.9/); // where things go, not what is in them
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]).toMatchObject({ kind: 'mapping', connection: id, title: expect.stringContaining('Printing') });
    expect((await mapping()).manual).toBe(false); // nothing happened yet
    expect((await call('PUT', `/api/admin/integrations/${id}/mapping`, r.proposals[0].body)).status).toBe(200);
    const m = await mapping(), p = m.templates.find((x: Rec) => x.name === 'Printing');
    expect([p.to, p.fields.find((f: Rec) => f.label === 'IP Addres').to, p.fields.find((f: Rec) => f.label === 'Support Phone').secret]).toEqual(['vendors', 'no', true]);
    expect(m.templates.find((x: Rec) => x.name === 'Server')).toMatchObject({ to: 'computer-assets', device: true }); // the others stay as they were
  });
  it('says what does not exist instead of guessing, and offers this to administrators only', async () => {
    const seen = says(use('propose_mapping', { template: 'Printing', layout: 'Moon base' }), done, done);
    expect((await ask()).proposals ?? []).toEqual([]);
    expect(seen[1]!.messages.at(-1).content[0]).toMatchObject({ is_error: true, content: expect.stringContaining('Moon base') });
    await ask(await t.addUser('tech@example.com'));
    expect(seen[0]!.tools.map((x: Rec) => x.name)).toContain('propose_mapping');
    expect(seen[2]!.tools.map((x: Rec) => x.name)).toEqual(['search', 'read', 'list', 'expiring']);
  });
});
