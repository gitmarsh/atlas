/* Custom fields and passwords of NinjaOne, against a stand-in that shows passwords to a signed-in person only. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { docsProvider } from '../integrations/doc-providers.js';
import { sendEdited } from '../integrations/doc-sync.js';
import { decryptSecret, resetSecretKey } from './crypto.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const HOME = 'https://atlas.example.com', DOTS = '**********';
let t: TestApp, id: string, writes: [string, string, any][], refresh: string, personSees: boolean, reports: boolean;
let docs: Rec[], values: Record<string, Rec>, defs: Rec[];
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, headers: r.headers as Rec, body: r.body && r.headers['content-type']?.toString().includes('json') ? r.json() : null }; };
const def = (name: string, label: string, type: string, definitionScope: string[], more: Rec = {}) => ({ entityType: 'NODE', name, label, type, definitionScope, apiPermission: 'READ_WRITE', ...more });
const secret = new Set(['bitlocker', 'admin', 'wifi']);

beforeEach(async () => {
  vi.stubEnv('ATLAS_SECRET', 'a-secret-of-this-test'); resetSecretKey();
  writes = []; refresh = 'r1'; personSees = true; reports = true;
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
    if (entity) { const key = path.startsWith('/v2/device') ? `NODE:${entity[1]}` : entity[2] ? `LOCATION:${entity[2]}` : `ORGANIZATION:${entity[1]}`; if (method === 'PATCH') { values[key] = Object.fromEntries(Object.entries({ ...values[key], ...body }).filter(([, v]) => v !== null)); return json(null, 204); } return json(shown(values[key] ?? {})); }
    switch (`${method} ${path}`) {
      case 'GET /v2/organizations': return json(url.searchParams.get('after') ? [] : [{ id: 10, name: 'ExampleCo' }, { id: 20, name: 'Globex' }]);
      case 'GET /v2/locations': return json([{ id: 100, name: 'HQ', organizationId: 10 }, { id: 200, name: 'Elsewhere', organizationId: 20 }]);
      case 'GET /v2/devices-detailed': return json([{ id: 1, organizationId: 10, nodeClass: 'WINDOWS_WORKSTATION', approvalStatus: 'APPROVED', displayName: 'PC-1', system: { serialNumber: 'SN-12345' } }, { id: 2, organizationId: 10, nodeClass: 'WINDOWS_WORKSTATION', approvalStatus: 'APPROVED', displayName: 'PC-2', system: { serialNumber: 'SN-67890' } }]);
      case 'GET /v2/queries/antivirus-status': case 'GET /v2/queries/software': return json({ results: [] });
      case 'GET /v2/device-custom-fields': return json(url.searchParams.get('scopes') === 'all' ? defs : defs.filter((d) => d.definitionScope.includes('NODE')));
      case 'GET /v2/queries/custom-fields': return json({ results: Object.entries(values).filter(([k]) => k.startsWith('NODE:')).map(([k, f]) => ({ deviceId: Number(k.slice(5)), fields: shown(f) })) });
      case 'GET /v2/queries/scoped-custom-fields': {
        const names = url.searchParams.get('fields')!.split(','), scopes = url.searchParams.get('scopes')!.split(',');
        return json({ results: reports ? Object.entries(values).map(([k, f]) => ({ scope: k.split(':')[0], entityId: Number(k.split(':')[1]), fields: Object.fromEntries(Object.entries(shown(f)).filter(([n]) => names.includes(n))) })).filter((r) => scopes.includes(r.scope!) && Object.keys(r.fields).length) : [] });
      }
      case 'GET /v2/document-templates': return json([{ id: 7, name: 'Firewall', fields: [{ fieldName: 'model', fieldLabel: 'Model', fieldType: 'TEXT' }, { fieldName: 'admin', fieldLabel: 'Admin password', fieldType: 'TEXT_ENCRYPTED' }] }]);
      case 'GET /v2/knowledgebase/global/articles': case 'GET /v2/knowledgebase/organization/articles': return json([]);
      case 'GET /v2/organization/documents': case 'GET /v2/organization/10/documents': return json(docs.map((d) => ({ ...d, fields: d.fields.map((f: Rec) => ({ ...f, value: show(f.name, f.value) })) })));
      case 'PATCH /v2/organization/documents': { const d = docs.find((x) => x.documentId === body[0].documentId)!; for (const [name, value] of Object.entries(body[0].fields ?? {})) d.fields = [...d.fields.filter((f: Rec) => f.name !== name), { name, value }]; d.documentUpdateTime++; return json([d]); }
      case 'POST /v2/organization/documents': { const d = { documentId: 60 + docs.length, organizationId: 10, documentTemplateId: 7, documentName: body[0].documentName, documentUpdateTime: 1, fields: Object.entries(body[0].fields).map(([name, value]) => ({ name, value })) }; docs.push(d); return json([d]); }
    }
    return json({ message: 'nope' }, 404);
  });
  t = await makeTestApp(); t.db.prepare('DELETE FROM articles').run();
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
const edit = async (name: string, changes: Rec) => { const a = await asset(name), l = await layoutOf(a); return call('PUT', `/api/assets/${a.id}`, { fields: l.fields.filter((f: Rec) => f.type !== 'secret' || f.label in changes).map((f: Rec) => ({ fieldId: f.id, value: changes[f.label] ?? cell(a, f.label)?.v ?? '' })) }); };
const revealed = async (name: string, label: string) => { const a = await asset(name), f = (await layoutOf(a)).fields.find((x: Rec) => x.label === label); return (await call('GET', `/api/assets/${a.id}/fields/${f.id}/reveal`)).body.value; };
const tick = () => new Promise((r) => setTimeout(r, 5));
const ALL = 'assetTag,tier,bitlocker,alarm,wifi,serialNumber';

describe('custom fields', () => {
  it('lists what can be chosen', async () => {
    const items = (await call('GET', `/api/admin/integrations/${id}/custom-fields`)).body.items as Rec[];
    expect(items.map((f) => [f.label, f.scopes.join('+'), f.secret, f.writable])).toEqual([['Alarm company', 'location', false, true], ['Asset tag', 'node', false, true], ['BitLocker key', 'node', true, true], ['Service tag', 'node', false, false], ['Support tier', 'organization+node', false, true], ['Wi-Fi password', 'location', true, true]]);
  });

  it('one way: devices as before, organizations and locations as assets of their own', async () => {
    await set({ customFields: ALL, fields: 'in' }); await sync('devices');
    expect((await sync('fields'))).toMatchObject({ status: 'ok', note: '2 added' });
    expect(cell(await asset('PC-1'), 'Asset tag')!.v).toBe('A-1'); expect((await asset('PC-1')).doc).toBeNull();
    expect((await edit('PC-1', { 'Asset tag': 'mine' })).status).toBe(200); // what is typed into a device stays, as always
    const org = await asset('ExampleCo'), hq = await asset('HQ');
    expect([cell(org, 'Support tier')!.v, cell(hq, 'Alarm company')!.v, cell(hq, 'Wi-Fi password'), org.doc.mode]).toEqual(['Silver', 'Acme Alarms', undefined, 'in']);
    expect(await asset('Elsewhere')).toBeUndefined();
    expect((await edit('ExampleCo', { 'Support tier': 'Gold' })).status).toBe(409);
    expect([writes, (await sync('fields')).upserted]).toEqual([[], 0]);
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
    expect(JSON.stringify(t.db.prepare('SELECT value FROM asset_fields').all())).not.toContain(DOTS);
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
    const dump = JSON.stringify(['asset_fields', 'doc_links', 'integrations', 'integration_runs', 'activity_log'].map((x) => t.db.prepare(`SELECT * FROM ${x}`).all())) + JSON.stringify((await call('GET', '/api/workspace')).body);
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
  });

  it('refuse a sign-in that is not the one that was begun, and say when it has ended', async () => {
    expect((await call('GET', '/api/admin/integrations/signin?code=good&state=made-up')).headers.location).toBe('/#/admin/integrations/signin-expired');
    const state = new URL((await call('PUT', `/api/admin/integrations/${id}/signin`, { address: HOME, clientId: 'web', clientSecret: 'web-secret' })).body.url).searchParams.get('state');
    expect((await call('GET', `/api/admin/integrations/signin?code=bad&state=${state}`)).headers.location).toBe('/#/admin/integrations/signin-refused');
    expect((await call('GET', `/api/admin/integrations/signin?code=good&state=${state}`)).headers.location).toBe('/#/admin/integrations/signin-expired'); // once
    await set({ docs: 'in', secrets: true }); await signIn(); refresh = 'r99';
    expect((await sync('docs')).note).toContain('has ended. Sign in again');
    expect((await call('DELETE', `/api/admin/integrations/${id}/signin`)).body.signedIn).toBe(false);
    const stored = JSON.parse(decryptSecret(t.db.prepare('SELECT credentials FROM integrations WHERE id = ?').get(id)!.credentials as string)) as Rec; expect(Object.keys(stored).sort()).toEqual(['clientId', 'clientSecret', 'webClientId', 'webClientSecret']);
  });
});
