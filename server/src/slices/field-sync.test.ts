/* Custom fields and passwords of NinjaOne, against a stand-in that shows passwords to a signed-in person only. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { docsProvider } from '../integrations/doc-providers.js';
import { sendEdited } from '../integrations/doc-sync.js';
import { sendPasswordFields } from '../integrations/password-fields.js';
import { decryptSecret, resetSecretKey } from './crypto.js';
import { mapSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const HOME = 'https://atlas.example.com', DOTS = '**********';
let t: TestApp, id: string, writes: [string, string, any][], refresh: string, personSees: boolean, reports: boolean;
let home: Rec; // where each device and location is in NinjaOne
let docs: Rec[], values: Record<string, Rec>, defs: Rec[];
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, headers: r.headers as Rec, body: r.body && r.headers['content-type']?.toString().includes('json') ? r.json() : null }; };
const def = (name: string, label: string, type: string, definitionScope: string[], more: Rec = {}) => ({ entityType: 'NODE', name, label, type, definitionScope, apiPermission: 'READ_WRITE', ...more });
const secret = new Set(['bitlocker', 'admin', 'wifi', 'localAdmin', 'orgOnly', 'closed']);

beforeEach(async () => {
  vi.stubEnv('ATLAS_SECRET', 'a-secret-of-this-test'); resetSecretKey();
  writes = []; refresh = 'r1'; personSees = true; reports = true; home = { 1: 10, 2: 10, 100: 10, 200: 20 };
  defs = [def('assetTag', 'Asset tag', 'TEXT', ['NODE']), def('tier', 'Support tier', 'DROPDOWN', ['ORGANIZATION', 'NODE'], { content: { values: [{ id: 'g1', name: 'Gold' }, { id: 'g2', name: 'Silver' }] } }), def('bitlocker', 'BitLocker key', 'TEXT_ENCRYPTED', ['NODE']),
    def('alarm', 'Alarm company', 'TEXT', ['LOCATION']), def('wifi', 'Wi-Fi password', 'TEXT_ENCRYPTED', ['LOCATION']), def('owner', 'Owner', 'NODE_DROPDOWN', ['NODE']), def('hidden', 'Hidden', 'TEXT', ['NODE'], { apiPermission: 'NONE' }), def('serialNumber', 'Service tag', 'TEXT', ['NODE'], { apiPermission: 'READ_ONLY' })];
  values = { 'NODE:1': { assetTag: 'A-1', tier: 'g1', bitlocker: '111-222', serialNumber: 'custom' }, 'ORGANIZATION:10': { tier: 'g2' }, 'LOCATION:100': { alarm: 'Acme Alarms', wifi: 'guest1234' } };
  docs = [{ documentId: 50, organizationId: 10, documentTemplateId: 7, documentName: 'Firewall', documentUpdateTime: 1, fields: [{ name: 'model', value: 'FG-60F' }, { name: 'admin', value: 'hunter2' }] }];
  vi.stubGlobal('fetch', async (input: URL | string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const url = new URL(String(input)), path = url.pathname, method = init.method ?? 'GET', json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status });
    if (path === '/ws/oauth/token') {
      const f = new URLSearchParams(init.body);
      if (f.get('grant_type') === 'client_credentials') return json({ access_token: 'app', expires_in: 3600 });
      if (f.get('client_id') !== 'web' || f.get('client_secret') !== 'web-secret') return json({ error: 'invalid_client' }, 401);
      if (f.get('grant_type') === 'authorization_code' ? f.get('code') !== 'good' || f.get('redirect_uri') !== `${HOME}/api/admin/integrations/signin` : f.get('refresh_token') !== refresh) return json({ error: 'invalid_grant' }, 400);
      refresh = `r${Number(refresh.slice(1)) + 1}`;
      return json({ access_token: 'person', refresh_token: refresh, expires_in: 30 }); // over at once, so that every request renews it
    }
    const person = init.headers!.Authorization === 'Bearer person', sees = person && personSees, body = init.body ? JSON.parse(init.body) : null;
    const show = (name: string, v: unknown) => (secret.has(name) && !sees ? DOTS : v), shown = (f: Rec) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, show(k, v)]));
    if (method !== 'GET') { writes.push([person ? 'person' : 'app', `${method} ${path}`, body]); const names = path.endsWith('/documents') ? Object.keys(body[0].fields ?? {}) : Object.keys(body); if (!person && names.some((n) => secret.has(n))) return json({ message: 'secure' }, 403); }
    const entity = /^\/v2\/(?:device|organization)\/(\d+)(?:\/location\/(\d+))?\/custom-fields$/.exec(path);
    if (entity?.[2] && String(home[entity[2]]) !== entity[1]) return json({ message: 'not found' }, 404);
    if (entity) { const key = path.startsWith('/v2/device') ? `NODE:${entity[1]}` : entity[2] ? `LOCATION:${entity[2]}` : `ORGANIZATION:${entity[1]}`; if (method === 'PATCH') { values[key] = Object.fromEntries(Object.entries({ ...values[key], ...body }).filter(([, v]) => v !== null)); return json(null, 204); } return json(shown(values[key] ?? {})); }
    switch (`${method} ${path}`) {
      case 'GET /v2/organizations': return json(url.searchParams.get('after') ? [] : [{ id: 10, name: 'ExampleCo' }, { id: 20, name: 'Globex' }]);
      case 'GET /v2/locations': return json(url.searchParams.get('after') ? [] : [{ id: 100, name: 'HQ', organizationId: home[100] }, { id: 200, name: 'Elsewhere', organizationId: home[200] }]);
      case 'GET /v2/devices': return json(url.searchParams.get('after') ? [] : [1, 2].map((n) => ({ id: n, organizationId: home[n] })));
      case 'GET /v2/device/1': case 'GET /v2/device/2': return json({ id: Number(path.slice(11)), organizationId: home[path.slice(11)] });
      case 'GET /v2/devices-detailed': return json(url.searchParams.get('after') ? [] : [{ id: 1, organizationId: home[1], nodeClass: 'WINDOWS_WORKSTATION', approvalStatus: 'APPROVED', displayName: 'PC-1', system: { serialNumber: 'SN-12345' } }, { id: 2, organizationId: home[2], nodeClass: 'WINDOWS_WORKSTATION', approvalStatus: 'APPROVED', displayName: 'PC-2', system: { serialNumber: 'SN-67890' } }]);
      case 'GET /v2/queries/antivirus-status': case 'GET /v2/queries/software': return json({ results: [] });
      case 'GET /v2/device-custom-fields': return json(url.searchParams.get('scopes') === 'all' ? defs : defs.filter((d) => d.definitionScope.includes('NODE')));
      case 'GET /v2/queries/custom-fields': return json({ results: Object.entries(values).filter(([k]) => k.startsWith('NODE:')).map(([k, f]) => ({ deviceId: Number(k.slice(5)), fields: shown(f) })) });
      case 'GET /v2/queries/scoped-custom-fields': {
        const names = url.searchParams.get('fields')!.split(','), scopes = url.searchParams.get('scopes')!.split(',');
        return json({ results: reports ? Object.entries(values).map(([k, f]) => ({ scope: k.split(':')[0], entityId: Number(k.split(':')[1]), fields: Object.fromEntries(Object.entries(shown(f)).filter(([n]) => names.includes(n))) })).filter((r) => scopes.includes(r.scope!) && Object.keys(r.fields).length) : [] });
      }
      case 'GET /v2/document-templates': return json([{ id: 7, name: 'Edge box', fields: [{ fieldName: 'model', fieldLabel: 'Model', fieldType: 'TEXT' }, { fieldName: 'admin', fieldLabel: 'Admin password', fieldType: 'TEXT_ENCRYPTED' }] }]);
      case 'GET /v2/knowledgebase/global/articles': case 'GET /v2/knowledgebase/organization/articles': return json([]);
      case 'GET /v2/organization/documents': case 'GET /v2/organization/10/documents': return json(docs.map((d) => ({ ...d, fields: d.fields.map((f: Rec) => ({ ...f, value: show(f.name, f.value) })) })));
      case 'PATCH /v2/organization/documents': { const d = docs.find((x) => x.documentId === body[0].documentId)!; for (const [name, value] of Object.entries(body[0].fields ?? {})) d.fields = [...d.fields.filter((f: Rec) => f.name !== name), { name, value }]; d.documentUpdateTime++; return json([d]); }
      case 'POST /v2/organization/documents': { const d = { documentId: 60 + docs.length, organizationId: 10, documentTemplateId: 7, documentName: body[0].documentName, documentUpdateTime: 1, fields: Object.entries(body[0].fields).map(([name, value]) => ({ name, value })) }; docs.push(d); return json([d]); }
    }
    return json({ message: 'nope' }, 404);
  });
  t = await makeTestApp(); await t.db.prepare('DELETE FROM articles').run();
  id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: `c-${Math.random()}`, clientSecret: 's' }, schedule: 'manual' })).body.id;
  await sync('devices');
  await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '10', companyId: 'exampleco' }] });
  await sync('devices');
  return async () => { vi.unstubAllGlobals(); await t.close(); vi.unstubAllEnvs(); resetSecretKey(); };
});

const sync = async (key: string) => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: key })).body.runs?.[0] as Rec;
const set = (config: Rec) => call('PUT', `/api/admin/integrations/${id}`, { config });
const connection = async () => ((await call('GET', '/api/admin/integrations')).body.items as Rec[]).find((i) => i.id === id)!;
const signIn = async () => {
  const { url } = (await call('PUT', `/api/admin/integrations/${id}/signin`, { address: HOME, clientId: 'web', clientSecret: 'web-secret' })).body, q = new URL(url).searchParams;
  return { url: new URL(url), back: await call('GET', `/api/admin/integrations/signin?code=good&state=${q.get('state')}`) };
};
const asset = async (name: string) => ((await call('GET', '/api/workspace')).body.assets as Rec[]).find((a) => a.name === name)!;
const cell = (a: Rec, label: string) => a.fields.find((x: Rec) => x.l === label) as Rec | undefined;
const layoutOf = async (a: Rec) => ((await call('GET', '/api/asset-layouts')).body.items as Rec[]).find((l) => l.id === a.layout)!;
/** What the page does: every field, and a secret only when it was typed. */
const edit = async (name: string, changes: Rec) => { const a = await asset(name), l = await layoutOf(a); return await call('PUT', `/api/assets/${a.id}`, { fields: l.fields.filter((f: Rec) => f.type !== 'secret' || f.label in changes).map((f: Rec) => ({ fieldId: f.id, value: changes[f.label] ?? cell(a, f.label)?.v ?? '' })) }); };
const revealed = async (name: string, label: string) => { const a = await asset(name), f = (await layoutOf(a)).fields.find((x: Rec) => x.label === label); return (await call('GET', `/api/assets/${a.id}/fields/${f.id}/reveal`)).body.value; };
const map = (organization: string, companyId: string) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: organization, companyId }] });
const newClient = async (name: string) => { await call('POST', '/api/companies', { name }); return (await t.db.prepare('SELECT id FROM companies WHERE name = ?').get(name) as Rec).id as string; };
const clientOf = async (name: string) => (await t.db.prepare('SELECT company_id AS c FROM assets WHERE name = ?').get(name) as Rec).c as string;
const tick = () => new Promise((r) => setTimeout(r, 5));
const ALL = 'assetTag,tier,bitlocker,alarm,wifi,serialNumber';

describe('custom fields', () => {
  it('lists what can be chosen', async () => {
    const items = (await call('GET', `/api/admin/integrations/${id}/custom-fields`)).body.items as Rec[];
    expect(items.map((f) => [f.label, f.scopes.join('+'), f.secret, f.writable])).toEqual([['Alarm company', 'location', false, true], ['Asset tag', 'node', false, true], ['BitLocker key', 'node', true, true], ['Service tag', 'node', false, false], ['Support tier', 'organization+node', false, true], ['Wi-Fi password', 'location', true, true]]);
  });

  it('one way: devices as before, organizations and locations as assets of their own', async () => {
    await set({ customFields: ALL, fields: 'in' }); await sync('devices');
    expect((await sync('fields'))).toMatchObject({ status: 'ok', note: '1 added, 1 updated' });
    expect(cell(await asset('PC-1'), 'Asset tag')!.v).toBe('A-1'); expect((await asset('PC-1')).doc).toBeNull();
    expect((await edit('PC-1', { 'Asset tag': 'mine' })).status).toBe(200); // what is typed into a device stays, as always
    const org = await asset('ExampleCo'), hq = await asset('HQ');
    expect([cell(org, 'Support tier')!.v, cell(hq, 'Alarm company')!.v, cell(hq, 'Wi-Fi password'), org.doc.mode]).toEqual(['Silver', 'Acme Alarms', undefined, 'in']);
    expect(await asset('Elsewhere')).toBeUndefined();
    expect((await edit('ExampleCo', { 'Support tier': 'Gold' })).status).toBe(409);
    expect([writes, (await sync('fields')).upserted]).toEqual([[], 0]);
  });

  it('puts the fields of a location on its record, which otherwise stays open to changes', async () => {
    await set({ customFields: ALL, fields: 'in' }); await sync('devices'); await sync('fields');
    const mine = (await call('GET', '/api/workspace')).body.assets.filter((a: Rec) => a.name === 'HQ');
    expect(mine.map((a: Rec) => a.layout)).toEqual(['locations']);
    expect((await asset('HQ')).doc).toMatchObject({ mode: 'in', device: true });
    expect((await edit('HQ', { 'Door Code': '1234' })).status).toBe(200);
    expect([cell(await asset('HQ'), 'Door Code')!.v, cell(await asset('HQ'), 'Alarm company')!.v]).toEqual(['1234', 'Acme Alarms']);
    expect(cell(await asset('PC-1'), 'Alarm company')).toBeUndefined(); expect(cell(await asset('HQ'), 'Asset tag')).toBeUndefined();
  });

  it('both ways: each side gets what the other changed, and a clash is asked about', async () => {
    await set({ customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields'); await tick();
    expect((await asset('PC-2')).doc).toMatchObject({ mode: 'both', clash: 0, device: true });
    await edit('PC-2', { 'Asset tag': 'A-2', 'Support tier': 'silver' }); await edit('ExampleCo', { 'Support tier': 'Gold' }); await edit('HQ', { 'Alarm company': '' });
    await sendEdited(t.db, docsProvider, new Set());
    expect([values['NODE:2'], values['ORGANIZATION:10'], values['LOCATION:100']]).toEqual([{ assetTag: 'A-2', tier: 'g2' }, { tier: 'g1' }, { wifi: 'guest1234' }]);
    values['NODE:1']!.assetTag = 'A-9'; writes = []; await sync('fields');
    expect([cell(await asset('PC-1'), 'Asset tag')!.v, writes]).toEqual(['A-9', []]);
    await tick(); await edit('PC-1', { 'Asset tag': 'here' }); values['NODE:1']!.assetTag = 'there';
    expect((await sync('fields')).note).toBe('1 needs a decision');
    const pc = await asset('PC-1'); expect((await call('GET', `/api/assets/${pc.id}/sync`)).body.fields).toMatchObject([{ label: 'Asset tag', atlas: 'here', theirs: 'there' }]);
    await call('POST', `/api/assets/${pc.id}/sync`, { keep: 'atlas' }); expect(values['NODE:1']!.assetTag).toBe('here');
    // The device sync does not see these fields any more, so nothing goes back and forth.
    writes = []; await sync('devices'); await sync('fields'); expect([writes, cell(await asset('PC-1'), 'Asset tag')!.v]).toEqual([[], 'here']);
  });

  it('never fights with the device sync over a field both would fill', async () => {
    await set({ customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields');
    const a = await asset('PC-1');
    expect([cell(a, 'Service tag')!.v, cell(a, 'Service tag 2')!.v]).toEqual(['SN-12345', 'custom']); expect(writes).toEqual([]);
  });

  it('does not empty Atlas when a report comes back empty, and leaves a field alone that is no longer chosen', async () => {
    await set({ customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields');
    reports = false; await sync('fields'); expect([cell(await asset('PC-1'), 'Asset tag')!.v, cell(await asset('ExampleCo'), 'Support tier')!.v]).toEqual(['A-1', 'Silver']);
    reports = true; await set({ customFields: 'tier', fields: 'both' }); await tick(); await edit('PC-1', { 'Asset tag': 'ours now' }); await sendEdited(t.db, docsProvider, new Set()); await sync('fields');
    expect([writes, values['NODE:1']!.assetTag, cell(await asset('PC-1'), 'Asset tag')!.v]).toEqual([[], 'A-1', 'ours now']);
    await set({ customFields: ALL }); await sync('devices'); expect((await call('POST', `/api/admin/integrations/${id}/sync`, {})).body.runs.map((r: Rec) => r.sync)).toEqual(['devices', 'software']);
  });

  it('picks up the same assets again when fields are chosen again, and lets go of them meanwhile', async () => {
    await set({ customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields'); const hq = await asset('HQ');
    await set({ customFields: 'tier', fields: 'both' }); await sync('fields'); expect((await asset('HQ')).doc).toBeNull();
    await tick(); await edit('HQ', { 'Alarm company': 'typed meanwhile' }); await sendEdited(t.db, docsProvider, new Set()); expect(values['LOCATION:100']!.alarm).toBe('Acme Alarms');
    await set({ customFields: ALL, fields: 'both' }); await sync('fields');
    expect((await t.db.prepare("SELECT id FROM assets WHERE name = 'HQ'").all() as Rec[]).map((r) => r.id)).toEqual([hq.id]); expect([values['LOCATION:100']!.alarm, (await asset('HQ')).doc.mode]).toEqual(['typed meanwhile', 'both']);
  });

  it('are ordinary again as soon as none is chosen', async () => {
    await set({ customFields: ALL, fields: 'in' }); await sync('fields'); await set({ customFields: '', fields: 'in' }); await sync('fields');
    expect([(await asset('HQ')).doc, (await edit('HQ', { 'Alarm company': 'x' })).status]).toEqual([null, 200]);
  });

  it('keeps an archived or deleted one out, and a device can still be archived', async () => {
    await set({ customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields');
    await call('DELETE', `/api/assets/${(await asset('ExampleCo')).id}`); await sync('fields'); expect(await asset('ExampleCo')).toBeUndefined();
    await set({ customFields: ALL, fields: 'in', secrets: true }); await signIn(); await sync('fields');
    const pc = await asset('PC-1'); expect(pc.doc).toMatchObject({ mode: 'in', device: true });
    expect((await call('POST', '/api/records/archive', { items: [{ type: 'asset', id: pc.id }], archived: true })).status).toBe(200);
  });
});

describe('passwords', () => {
  it('stay out until they are asked for', async () => {
    await set({ docs: 'both', customFields: ALL, fields: 'both' }); await sync('devices'); await sync('fields'); await sync('docs');
    const l = await layoutOf(await asset('Firewall')); expect(l.fields.map((f: Rec) => f.label)).toEqual(['Model']);
    expect(JSON.stringify(await t.db.prepare('SELECT value FROM asset_fields').all())).not.toContain(DOTS);
  });

  it('are said to be missing while nobody is signed in, and everything else still syncs', async () => {
    await set({ docs: 'both', secrets: true });
    expect(await sync('docs')).toMatchObject({ status: 'ok', note: expect.stringContaining('passwords left out: Nobody is signed in') });
    expect(cell(await asset('Firewall'), 'Admin password')).toMatchObject({ t: 'secret', has: false }); expect(cell(await asset('Firewall'), 'Model')!.v).toBe('FG-60F');
    await tick(); await edit('Firewall', { 'Admin password': 'typed here' }); await sync('docs');
    expect(docs[0]!.fields).toContainEqual({ name: 'admin', value: 'hunter2' }); // not overwritten unseen
  });

  it('come in encrypted once somebody signed in, and go back as that person', async () => {
    await set({ docs: 'both', customFields: ALL, fields: 'both', secrets: true });
    const { url, back } = await signIn();
    expect([url.origin + url.pathname, url.searchParams.get('scope'), url.searchParams.get('redirect_uri')]).toEqual(['https://app.ninjarmm.com/ws/oauth/authorize', 'monitoring management offline_access', `${HOME}/api/admin/integrations/signin`]);
    expect([back.status, back.headers.location, (await connection()).signedIn]).toEqual([302, '/#/admin/integrations/signed-in', true]);
    expect(JSON.stringify(await connection())).not.toMatch(/web-secret|r\d"/);
    await sync('devices'); await sync('fields'); await sync('docs');
    expect([await revealed('PC-1', 'BitLocker key'), await revealed('HQ', 'Wi-Fi password'), await revealed('Firewall', 'Admin password')]).toEqual(['111-222', 'guest1234', 'hunter2']);
    const dump = JSON.stringify(await mapSeq(['asset_fields', 'doc_links', 'integrations', 'integration_runs', 'activity_log'], (x) => t.db.prepare(`SELECT * FROM ${x}`).all())) + JSON.stringify((await call('GET', '/api/workspace')).body);
    for (const s of ['hunter2', 'guest1234', '111-222', 'web-secret']) expect(dump).not.toContain(s);
    await tick(); await edit('Firewall', { 'Admin password': 'n3w  pass', Model: 'FG-80F' }); await edit('HQ', { 'Wi-Fi password': '' }); await sendEdited(t.db, docsProvider, new Set());
    expect(writes.map(([who, what, b]) => [who, what, JSON.stringify(b).includes('n3w  pass')])).toEqual(expect.arrayContaining([['app', 'PATCH /v2/organization/documents', false], ['person', 'PATCH /v2/organization/documents', true], ['person', 'PATCH /v2/organization/10/location/100/custom-fields', false]]));
    expect([docs[0]!.fields.find((f: Rec) => f.name === 'admin').value, values['LOCATION:100']]).toEqual(['n3w  pass', { alarm: 'Acme Alarms' }]);
    docs[0]!.fields.find((f: Rec) => f.name === 'admin').value = 'n3w pass'; writes = []; await sync('docs'); await sync('fields');
    expect([await revealed('Firewall', 'Admin password'), writes]).toEqual(['n3w pass', []]);
  });

  it('are never replaced by dots', async () => {
    await set({ docs: 'both', secrets: true }); await signIn(); await sync('docs'); personSees = false;
    expect((await sync('docs')).note).toContain('only dots'); expect(await revealed('Firewall', 'Admin password')).toBe('hunter2'); expect(writes).toEqual([]);
  });

  it('are never sent over one that cannot be seen', async () => {
    await set({ docs: 'both', customFields: ALL, fields: 'both', secrets: true }); await signIn(); await sync('devices'); await sync('fields'); await sync('docs'); await tick();
    personSees = false; values['LOCATION:100']!.wifi = 'rotated there'; await edit('Firewall', { 'Admin password': 'ours' }); await edit('HQ', { 'Wi-Fi password': 'ours' });
    await sendEdited(t.db, docsProvider, new Set()); await sync('docs'); await sync('fields');
    expect([docs[0]!.fields.find((f: Rec) => f.name === 'admin').value, values['LOCATION:100']!.wifi, writes]).toEqual(['hunter2', 'rotated there', []]);
    for (const n of ['Firewall', 'HQ']) expect((await asset(n)).doc.problem, n).toContain('could not be compared');
    personSees = true; await sync('docs'); await sync('fields');
    expect([docs[0]!.fields.find((f: Rec) => f.name === 'admin').value, values['LOCATION:100']!.wifi, (await asset('Firewall')).doc.problem, (await asset('HQ')).doc.clash]).toEqual(['ours', 'rotated there', '', 1]);
  });

  it('reach a field that was still empty in NinjaOne', async () => {
    delete values['LOCATION:100']!.wifi; await set({ customFields: ALL, fields: 'both', secrets: true }); await signIn(); await sync('devices'); await sync('fields'); await tick();
    await edit('HQ', { 'Wi-Fi password': 'first' }); await edit('PC-2', { 'BitLocker key': '333' }); await sendEdited(t.db, docsProvider, new Set()); expect([values['LOCATION:100']!.wifi, values['NODE:2']?.bitlocker]).toEqual(['first', '333']);
  });

  it.each(['both', 'in'])('that were emptied in NinjaOne do not stay unnoticed (%s)', async (mode) => {
    await set({ customFields: ALL, fields: mode, secrets: true }); await signIn(); await sync('devices'); await sync('fields');
    delete values['LOCATION:100']!.wifi; delete values['NODE:1']!.bitlocker; await sync('fields'); const has = [await revealed('HQ', 'Wi-Fi password'), await revealed('PC-1', 'BitLocker key')], clash = [(await asset('HQ')).doc.clash, (await asset('PC-1')).doc.clash];
    expect([has, clash]).toEqual(mode === 'in' ? [['', ''], [0, 0]] : [['guest1234', '111-222'], [1, 1]]);
    expect(writes).toEqual([]);
  });

  it('that a new document could not take are sent once somebody is signed in', async () => {
    await set({ docs: 'both', docsNew: true, secrets: true }); await sync('docs');
    const l = await layoutOf(await asset('Firewall')), of = (label: string) => l.fields.find((f: Rec) => f.label === label).id;
    await call('POST', '/api/companies/exampleco/assets', { layoutId: l.id, name: 'Branch', fields: [{ fieldId: of('Model'), value: 'FG-40F' }, { fieldId: of('Admin password'), value: 'br4nch' }] });
    await sync('docs'); expect([docs.length, docs[1]!.fields]).toEqual([2, [{ name: 'model', value: 'FG-40F' }]]);
    await signIn(); await sync('docs'); expect([docs.length, docs[1]!.fields]).toEqual([2, [{ name: 'model', value: 'FG-40F' }, { name: 'admin', value: 'br4nch' }]]);
  });

  it('are compared only by people who may see them', async () => {
    await set({ docs: 'both', secrets: true }); await signIn(); await sync('docs'); await tick();
    await edit('Firewall', { 'Admin password': 'ours' }); docs[0]!.fields.find((f: Rec) => f.name === 'admin').value = 'theirs';
    expect((await sync('docs')).note).toContain('1 needs a decision'); const a = await asset('Firewall');
    expect((await call('GET', `/api/assets/${a.id}/sync`)).body.fields).toEqual([{ field: 's:admin', label: 'Admin password', rich: false, secret: true, atlas: '', theirs: '' }]);
    expect((await call('GET', `/api/assets/${a.id}/sync?reveal=1`)).body.fields[0]).toMatchObject({ atlas: 'ours', theirs: 'theirs' });
    await call('POST', '/api/admin/users', { name: 'Kim', email: 'kim@example.com', role: 'user', password: 'kim-has-a-password' });
    const login = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'kim@example.com', password: 'kim-has-a-password' } }), cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const kim = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    expect([login.statusCode, (await kim('GET', `/api/assets/${a.id}/sync?reveal=1`)).statusCode, (await kim('POST', `/api/assets/${a.id}/sync`, { keep: 'theirs' })).statusCode]).toEqual([200, 403, 403]);
    await call('POST', `/api/assets/${a.id}/sync`, { keep: 'theirs' }); expect(await revealed('Firewall', 'Admin password')).toBe('theirs');
    // Atlas does not know of this one yet. What counts is what is decided, not what was known.
    await tick(); await edit('Firewall', { 'Admin password': 'ours 2' }); docs[0]!.fields.find((f: Rec) => f.name === 'admin').value = 'theirs 2'; writes = [];
    expect((await asset('Firewall')).doc.clash).toBe(0); for (const keep of ['atlas', 'theirs']) expect((await kim('POST', `/api/assets/${a.id}/sync`, { keep })).statusCode, keep).toBe(403);
    expect([await revealed('Firewall', 'Admin password'), writes]).toEqual(['ours 2', []]);
  });

  it('refuse a sign-in that is not the one that was begun, and say when it has ended', async () => {
    expect((await call('GET', '/api/admin/integrations/signin?code=good&state=made-up')).headers.location).toBe('/#/admin/integrations/signin-expired');
    const state = new URL((await call('PUT', `/api/admin/integrations/${id}/signin`, { address: HOME, clientId: 'web', clientSecret: 'web-secret' })).body.url).searchParams.get('state');
    expect((await call('GET', `/api/admin/integrations/signin?code=bad&state=${state}`)).headers.location).toBe('/#/admin/integrations/signin-refused');
    expect((await call('GET', `/api/admin/integrations/signin?code=good&state=${state}`)).headers.location).toBe('/#/admin/integrations/signin-expired'); // once
    await set({ docs: 'in', secrets: true }); await signIn(); refresh = 'r99';
    expect((await sync('docs')).note).toContain('has ended. Sign in again');
    expect((await call('DELETE', `/api/admin/integrations/${id}/signin`)).body.signedIn).toBe(false);
    const stored = JSON.parse(decryptSecret((await t.db.prepare('SELECT credentials FROM integrations WHERE id = ?').get(id))!.credentials as string)) as Rec; expect(Object.keys(stored).sort()).toEqual(['clientId', 'clientSecret', 'webClientId', 'webClientSecret']);
  });
});

describe('something that goes to another client', () => {
  beforeEach(async () => { await signIn(); });

  it.each(['in', 'both'])('takes its organization and location details along (%s)', async (mode) => {
    await set({ customFields: ALL, fields: mode, secrets: true }); await sync('devices'); await sync('fields');
    const other = await newClient('Other'); await map('10', other); values['LOCATION:100']!.wifi = 'of the other'; await sync('fields');
    expect([await clientOf('ExampleCo'), await clientOf('HQ'), await revealed('HQ', 'Wi-Fi password')]).toEqual([other, other, 'of the other']);
  });

  it('takes a location along that moved to another organization', async () => {
    await set({ customFields: ALL, fields: 'both', secrets: true }); await sync('fields');
    const other = await newClient('Other'); await map('20', other); home[100] = 20; await sync('fields'); expect([await clientOf('HQ'), await clientOf('ExampleCo')]).toEqual([other, 'exampleco']);
    await tick(); await edit('HQ', { 'Alarm company': 'New Alarms' }); await sendEdited(t.db, docsProvider, new Set()); expect(values['LOCATION:100']!.alarm).toBe('New Alarms');
  });

  it('sends nothing typed before the next run moved it, and says so', async () => {
    await set({ docs: 'both', customFields: ALL, fields: 'both', secrets: true }); await sync('devices'); await sync('fields'); await sync('docs'); await tick();
    const other = await newClient('Other'); await map('10', other); writes = [];
    await edit('HQ', { 'Wi-Fi password': 'ours' }); await edit('Firewall', { 'Admin password': 'ours' }); await edit('PC-1', { 'BitLocker key': 'ours' });
    await sendEdited(t.db, docsProvider, new Set()); expect(writes).toEqual([]);
    for (const n of ['HQ', 'Firewall', 'PC-1']) { const a = await asset(n); expect(a.doc.problem, n).toContain('another client'); expect((await call('GET', `/api/assets/${a.id}/sync`)).status, n).toBe(409); expect((await call('POST', `/api/assets/${a.id}/sync`, { keep: 'atlas' })).status, n).toBe(409); }
    expect(writes).toEqual([]);
    await sync('devices'); await sync('fields'); await sync('docs');
    for (const n of ['HQ', 'Firewall', 'PC-1']) expect([await clientOf(n), (await asset(n)).doc.problem], n).toEqual([other, '']);
  });

  it('never gets what was typed for the old client, not even after its asset moved', async () => {
    await set({ docs: 'both', customFields: ALL, fields: 'both', secrets: true }); await sync('devices'); await sync('fields'); await sync('docs'); await tick();
    await edit('PC-1', { 'BitLocker key': 'typed' }); await edit('HQ', { 'Wi-Fi password': 'typed' }); await edit('Firewall', { 'Admin password': 'typed' }); await edit('PC-2', { 'BitLocker key': 'typed first' });
    const other = await newClient('Other'); await map('10', other); writes = [];
    for (const run of [1, 2]) { await sync('devices'); await sync('fields'); await sync('docs'); await sendEdited(t.db, docsProvider, new Set()); for (const n of ['PC-1', 'PC-2', 'HQ', 'Firewall']) expect([n, run, await clientOf(n), (await asset(n)).doc.clash]).toEqual([n, run, other, 1]); }
    expect(writes).toEqual([]);
    await call('POST', `/api/assets/${(await asset('PC-1')).id}/sync`, { keep: 'theirs' }); expect(await revealed('PC-1', 'BitLocker key')).toBe('111-222');
    await call('POST', `/api/assets/${(await asset('HQ')).id}/sync`, { keep: 'atlas' }); expect(values['LOCATION:100']!.wifi).toBe('typed'); // now somebody said so
  });

  it('leaves a device alone that moved, until its asset did too', async () => {
    await set({ customFields: ALL, fields: 'both', secrets: true }); await sync('devices'); await sync('fields'); await tick();
    const other = await newClient('Other'); await map('20', other); home[1] = 20; values['NODE:1']!.bitlocker = 'of the other'; writes = [];
    expect((await sync('fields')).note).toContain('1 left alone, with another client in NinjaOne'); expect(await revealed('PC-1', 'BitLocker key')).toBe('111-222');
    await edit('PC-1', { 'BitLocker key': 'ours' }); await sendEdited(t.db, docsProvider, new Set()); expect(writes).toEqual([]);
    values['NODE:1']!.bitlocker = '111-222'; await sync('devices'); await sync('fields'); expect([await clientOf('PC-1'), (await asset('PC-1')).doc.problem]).toEqual([other, '']);
  });
});

describe('a password that is a field in NinjaOne too', () => {
  let pw: Rec;
  const add = (entity: string, field: string, more: Rec = {}) => call('POST', `/api/passwords/${pw.id}/fields`, { integrationId: id, entity, field, ...more });
  const change = async (password: string) => { await tick(); await call('PUT', `/api/passwords/${pw.id}`, { password }); await tick(); };
  const now = async () => (await call('GET', `/api/passwords/${pw.id}/reveal`)).body.password as string;
  const links = async () => (await call('GET', `/api/passwords/${pw.id}/fields`)).body.items as Rec[];
  const script = async (language: string, body: string, params: Rec[], o: Rec = {}) => { const s = (await call('POST', '/api/scripts', { name: 'Run', language, body, params })).body; return (await call('POST', `/api/scripts/${s.id}/fill`, { companyId: 'exampleco', ninja: true, ...o })).body as Rec; };
  const P = (name = 'Field Admin', type = 'secret') => ({ name: 'Pass', type, required: true, source: { from: 'password', name, part: 'password' } });
  beforeEach(async () => {
    defs.push(def('localAdmin', 'Local admin password', 'TEXT_ENCRYPTED', ['NODE', 'ORGANIZATION'], { scriptPermission: 'READ_WRITE' }), def('orgOnly', 'Organization only', 'TEXT_ENCRYPTED', ['ORGANIZATION'], { scriptPermission: 'READ_ONLY' }), def('closed', 'Closed to scripts', 'TEXT_ENCRYPTED', ['NODE'], { scriptPermission: 'NONE' }));
    pw = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Field Admin', username: "o'admin", password: 'first-1' })).body;
  });

  it('is offered with the places and secret fields of its client, after the sign-in', async () => {
    const targets = async () => (await call('GET', `/api/passwords/${pw.id}/field-targets`)).body.items as Rec[];
    expect((await targets()).find((x) => x.id === id)).toMatchObject({ signedIn: false, places: [] }); expect((await add('organization:10', 'localAdmin')).status).toBe(409);
    await signIn(); const x = (await targets()).find((y) => y.id === id)!;
    expect([x.places.map((p: Rec) => p.id), x.fields.map((f: Rec) => f.name)]).toEqual([['organization:10', 'location:100', 'node:1', 'node:2'], ['bitlocker', 'wifi', 'localAdmin', 'orgOnly', 'closed']]);
    for (const [e, f] of [['organization:20', 'localAdmin'], ['organization:10', 'bitlocker'], ['organization:10', 'tier']]) expect((await add(e!, f!)).status, `${e} ${f}`).toBe(400);
  });

  it('stays the same on both sides, also when a script in NinjaOne changes it', async () => {
    await signIn(); expect((await add('organization:10', 'localAdmin')).body.items).toMatchObject([{ place: 'ExampleCo', label: 'Local admin password', clash: false, problem: '', unreadable: '' }]);
    expect(values['ORGANIZATION:10']!.localAdmin).toBe('first-1'); expect((await add('organization:10', 'localAdmin')).status).toBe(409);
    await change('second-2'); await sendPasswordFields(t.db, new Set()); expect(values['ORGANIZATION:10']!.localAdmin).toBe('second-2');
    values['ORGANIZATION:10']!.localAdmin = 'rotated-3';
    const runs = (await call('POST', `/api/admin/integrations/${id}/sync`, {})).body.runs as Rec[]; expect(runs.at(-1)).toMatchObject({ sync: 'passwords', status: 'ok', note: '1 password taken from NinjaOne' });
    const past = (await call('GET', `/api/passwords/${pw.id}/history`)).body.items as Rec[]; expect([await now(), past[0]!.by]).toEqual(['rotated-3', 'Ninja']);
    expect((await call('GET', `/api/passwords/${pw.id}/history/${past[0]!.id}/reveal`)).body.password).toBe('second-2');
    writes = []; await sync('passwords'); await sendPasswordFields(t.db, new Set()); expect(writes).toEqual([]);
    const dump = JSON.stringify(await mapSeq(['password_fields', 'integrations', 'integration_runs', 'activity_log', 'provider_fields'], (x) => t.db.prepare(`SELECT * FROM ${x}`).all())); for (const v of ['first-1', 'second-2', 'rotated-3']) expect(dump).not.toContain(v);
  });

  it('asks when both changed it or one side was emptied, and before it replaces what is there', async () => {
    await signIn(); values['NODE:1']!.localAdmin = 'old there';
    expect((await add('node:1', 'localAdmin')).body.error).toMatchObject({ code: 'differs' }); expect([values['NODE:1']!.localAdmin, await links()]).toEqual(['old there', []]);
    await add('node:1', 'localAdmin', { replace: 'theirs' }); expect(await now()).toBe('old there');
    await change('mine'); values['NODE:1']!.localAdmin = 'theirs'; expect((await sync('passwords')).note).toBe('1 needs a decision'); const [l] = await links(); expect(l!.clash).toBe(true);
    await call('POST', `/api/passwords/${pw.id}/fields/${l!.id}`, { keep: 'atlas' }); expect([values['NODE:1']!.localAdmin, (await links())[0]!.clash]).toEqual(['mine', false]);
    delete values['NODE:1']!.localAdmin; expect((await sync('passwords')).note).toBe('1 needs a decision'); expect(await now()).toBe('mine');
    await call('DELETE', `/api/passwords/${pw.id}/fields/${l!.id}`); expect([await links(), (await call('POST', `/api/admin/integrations/${id}/sync`, {})).body.runs.map((r: Rec) => r.sync)]).toEqual([[], ['devices', 'software']]);
  });

  it('says why it could not be kept the same', async () => {
    await signIn(); await add('organization:10', 'localAdmin'); await change('newer'); personSees = false; await sendPasswordFields(t.db, new Set());
    expect((await links())[0]!.problem).toContain('only dots'); expect(await now()).toBe('newer'); personSees = true; await sync('passwords'); expect([values['ORGANIZATION:10']!.localAdmin, (await links())[0]!.problem]).toEqual(['newer', '']);
    const kim = await t.addUser('kim@example.com'); expect((await t.as(kim, { method: 'POST', url: `/api/passwords/${pw.id}/fields`, payload: { integrationId: id, entity: 'node:1', field: 'localAdmin' } })).statusCode).toBe(403);
  });

  it.each(['node:1', 'location:100'])('stays with its client when %s moves to another one', async (entity) => {
    defs.find((d) => d.name === 'localAdmin')!.definitionScope.push('LOCATION'); const key = entity.replace('node', 'NODE').replace('location', 'LOCATION');
    await signIn(); await add(entity, 'localAdmin'); await add('organization:10', 'localAdmin');
    const other = await newClient('Other'); await map('20', other); home[entity.split(':')[1]!] = 20; writes = [];
    await change('second-2'); await sendPasswordFields(t.db, new Set()); expect([values[key]!.localAdmin, values['ORGANIZATION:10']!.localAdmin, writes.length]).toEqual(['first-1', 'second-2', 1]);
    values[key]!.localAdmin = 'of the other'; expect((await sync('passwords')).note).toContain('belongs to another client'); await sync('devices'); await sync('passwords'); expect(await now()).toBe('second-2');
    const l = (await links()).find((x) => x.problem)!; expect(l.problem).toContain('belongs to another client');
    for (const keep of ['atlas', 'theirs']) await call('POST', `/api/passwords/${pw.id}/fields/${l.id}`, { keep }); expect([values[key]!.localAdmin, await now()]).toEqual(['of the other', 'second-2']);
  });

  it('is not written into a field that was made anew as plain text, and not by a paused connection', async () => {
    await signIn(); await add('organization:10', 'localAdmin'); const d = defs.find((x) => x.name === 'localAdmin')!; d.type = 'TEXT'; writes = [];
    await change('second-2'); await sendPasswordFields(t.db, new Set()); expect([writes, (await links())[0]!.problem]).toEqual([[], expect.stringContaining('no longer a secret field')]);
    await sync('passwords'); await call('POST', `/api/passwords/${pw.id}/fields/${(await links())[0]!.id}`, { keep: 'atlas' }); expect([writes, await now()]).toEqual([[], 'second-2']);
    expect((await script('powershell', '{{Pass}}', [P()])).ready).toBe(false);
    d.type = 'TEXT_ENCRYPTED'; await call('PUT', `/api/admin/integrations/${id}`, { status: 'paused' });
    expect([(await call('POST', `/api/passwords/${pw.id}/fields/${(await links())[0]!.id}`, { keep: 'atlas' })).status, writes]).toEqual([409, []]);
  });

  it('follows a device that moves within its client, and is not put on one that has just left', async () => {
    await signIn(); await add('node:1', 'localAdmin'); await map('20', 'exampleco'); home[1] = 20; await change('second-2'); await sendPasswordFields(t.db, new Set());
    expect([values['NODE:1']!.localAdmin, (await links())[0]!.problem]).toEqual(['second-2', '']);
    await map('20', await newClient('Other')); home[2] = 20; writes = []; expect((await add('node:2', 'localAdmin')).status).toBe(409); expect(writes).toEqual([]);
  });

  it('is read by the script when it runs, and is not in it', async () => {
    await signIn(); await add('organization:10', 'localAdmin'); await add('node:1', 'localAdmin');
    const ps = await script('powershell', '$a = {{Pass}}\n$b = "x {{Pass}}"\n$c = {{Login}}', [P(), { ...P('Field Admin', 'login'), name: 'Login' }], { reveal: true });
    expect(ps.body).toBe("$a = (Ninja-Property-Get localAdmin)\n$b = \"x $(Ninja-Property-Get localAdmin)\"\n$c = (New-Object System.Management.Automation.PSCredential('o''admin', (ConvertTo-SecureString (Ninja-Property-Get localAdmin) -AsPlainText -Force)))");
    expect([ps.ready, ps.secrets, ps.values[0].read]).toEqual([true, 0, 'Read in NinjaOne when it runs']); expect(JSON.stringify(ps)).not.toContain('first-1');
    const sh = await script('bash', "p={{Pass}}\ncurl -u {{Login}} \"https://x/?k={{Pass}}\"", [P(), { ...P('Field Admin', 'login'), name: 'Login' }]), cli = '"${NINJA_DATA_PATH:-/opt/NinjaRMMAgent/programdata}/ninjarmm-cli" get localAdmin';
    expect(sh.body).toBe(`p="$(${cli})"\ncurl -u 'o'\\''admin:'"$(${cli})" "https://x/?k=$(${cli})"`);
    expect((await script('powershell', "$a = '{{Pass}}'", [P()])).problems[0].what).toContain('double quotes'); expect((await script('python', 'a = {{Pass}}', [P()])).problems[0].what).toContain('Only PowerShell and Bash');
    const outside = await script('powershell', 'param($Pass)', [P()]); expect([outside.ready, outside.problems[0].what]).toEqual([false, expect.stringContaining('Write {{Pass}} in the script')]);
    const plain = await script('powershell', '$a = {{Pass}}', [P()], { ninja: false, reveal: true }); expect([plain.body, plain.secrets]).toEqual(["$a = 'first-1'", 1]);
  });

  it('is not read from a field scripts cannot see, and a password outside NinjaOne is said to be written in', async () => {
    await signIn(); await add('organization:10', 'orgOnly'); const ask = async () => (await script('powershell', '{{Pass}}', [P()])).values[0] as Rec;
    expect((await ask()).error).toContain('Add “Device” to its definition scope'); await add('node:1', 'closed'); expect((await links()).map((l) => !!l.unreadable)).toEqual([true, true]);
    await add('node:2', 'localAdmin'); expect(await ask()).toMatchObject({ error: '', read: 'Read in NinjaOne when it runs, only on PC-2' });
    await call('POST', '/api/companies/exampleco/passwords', { name: 'Only here', password: 'zzz' }); expect((await script('powershell', '{{Pass}}', [P('Only here')])).values[0]).toMatchObject({ secret: true, read: 'Not in NinjaOne, so it is written into the script' });
  });

  it('works the same for a secret custom field that is synced into an asset', async () => {
    defs.find((d) => d.name === 'wifi')!.definitionScope = ['LOCATION', 'NODE'];
    await set({ customFields: ALL, fields: 'both', secrets: true }); await signIn(); await sync('fields'); const hq = await asset('HQ');
    const r = await script('powershell', '$w = {{Pass}}', [{ name: 'Pass', type: 'secret', source: { from: 'asset', id: hq.id, field: 'Wi-Fi password' } }]); expect([r.body, r.secrets]).toEqual(['$w = (Ninja-Property-Get wifi)', 0]);
    // Not the same on both sides: the script waits, instead of carrying the password in plain text.
    const ask = async () => { const x = await script('powershell', '$w = {{Pass}}', [{ name: 'Pass', type: 'secret', source: { from: 'asset', id: hq.id, field: 'Wi-Fi password' } }]); return [x.ready, x.values[0].error]; };
    await tick(); await edit('HQ', { 'Wi-Fi password': 'ours' }); expect(await ask()).toEqual([false, expect.stringContaining('not the one in NinjaOne yet')]);
    values['LOCATION:100']!.wifi = 'theirs'; await sync('fields'); expect(await ask()).toEqual([false, expect.stringContaining('Decide')]);
    await call('POST', `/api/assets/${hq.id}/sync`, { keep: 'atlas' }); expect(await ask()).toEqual([true, '']);
    await t.db.prepare("UPDATE doc_links SET problem = 'Something is wrong' WHERE record_id = ?").run(hq.id); expect(await ask()).toEqual([false, 'Something is wrong']);
  });
});
