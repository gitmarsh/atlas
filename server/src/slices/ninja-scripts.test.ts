/* Scripts out of NinjaOne. Its API gives everything about a script except the code. The answers have the shape of GET /v2/automation/scripts. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, theirs: Rec[], id: string;
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return r.body ? r.json() : null; };
const sync = async () => ((await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'scripts' })).runs as Rec[])[0]!;
const lib = async () => (await call('GET', '/api/workspace')).scripts as Rec[];
const named = async (name: string) => (await lib()).find((s) => s.name === name)!;
const at = (day: string) => Date.parse(`${day}T10:00:00Z`) / 1000;
const variable = (name: string, more: Rec = {}) => ({ id: `v-${name}`, name, description: '', type: 'TEXT', source: 'LITERAL', defaultValue: null, required: false, valueList: null, ...more });
const script = (n: number, name: string, more: Rec = {}) => ({ id: n, name, description: `About ${name}`, active: true, language: 'powershell', architecture: ['64'], operatingSystems: ['Windows'], scriptParameters: [], scriptVariables: [], createdBy: 'Sam Lee', lastUpdatedBy: 'Kim Roe', createdOn: at('2026-01-01'), updatedOn: at('2026-02-01'), ...more });

beforeEach(async () => {
  t = await makeTestApp(); await t.db.prepare('DELETE FROM scripts').run();
  theirs = [script(101, 'Clean up disks'), script(102, 'Join Wi-Fi', { language: 'sh', operatingSystems: ['Mac'] }), script(103, 'Old one', { language: 'batchfile' }), script(9, 'Reboot', { language: 'native' })];
  vi.stubGlobal('fetch', async (u: URL | string) => {
    const path = new URL(String(u)).pathname, json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    return path === '/ws/oauth/token' ? json({ access_token: 'x', expires_in: 3600 }) : path === '/v2/automation/scripts' ? json(theirs) : json({ error: 'no such page' }, 404);
  });
  id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'NinjaOne', credentials: { clientId: 'a', clientSecret: 'b' }, schedule: 'manual', config: { scripts: true } })).id;
});
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });

it('brings the scripts of the MSP into the library, says that the code is missing, and leaves the built-in ones out', async () => {
  expect(await sync()).toMatchObject({ status: 'ok', fetched: 3, upserted: 3, note: '3 added, 3 without their code yet' });
  expect((await lib()).map((s) => [s.name, s.language, s.company, s.category, s.description, s.synced.code])).toEqual([['Clean up disks', 'powershell', '', 'NinjaOne', 'About Clean up disks', 'missing'], ['Join Wi-Fi', 'bash', '', 'NinjaOne', 'About Join Wi-Fi', 'missing'], ['Old one', 'batch', '', 'NinjaOne', 'About Old one', 'missing']]);
  expect((await named('Clean up disks')).synced).toEqual({ from: 'NinjaOne', code: 'missing', gone: false, changed: '2026-02-01T10:00:00.000Z', by: 'Kim Roe', systems: ['Windows'], presets: [], url: 'https://app.ninjarmm.com/#/editor/script/101' });
  expect(await sync()).toMatchObject({ upserted: 0, note: '3 without their code yet' });
});

it('links to the address people sign in at', async () => {
  await call('PUT', `/api/admin/integrations/${id}`, { config: { scripts: true, webUrl: 'https://msp.example.com' } }); await sync();
  expect((await named('Clean up disks')).synced.url).toBe('https://msp.example.com/#/editor/script/101');
});

it('is off until somebody turns it on', async () => {
  await call('PUT', `/api/admin/integrations/${id}`, { config: {} });
  expect((await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'scripts' })).error).toBeTruthy();
  expect(await lib()).toEqual([]);
});

it('knows when the code in NinjaOne is newer than the copy', async () => {
  await sync(); const s = await named('Clean up disks');
  expect((await call('PUT', `/api/scripts/${s.id}`, { body: 'Get-Volume' })).synced.code).toBe('same'); // the first text is the copy
  await sync(); expect((await named('Clean up disks')).synced.code).toBe('same');
  theirs[0]!.updatedOn = at('2026-03-01');
  expect(await sync()).toMatchObject({ note: '2 without their code yet, 1 with newer code in NinjaOne' });
  expect((await named('Clean up disks')).synced.code).toBe('older');
  // An ordinary change here does not mean that somebody looked there.
  expect((await call('PUT', `/api/scripts/${s.id}`, { body: 'Get-Volume | Sort Size' })).synced.code).toBe('older');
  expect((await call('PUT', `/api/scripts/${s.id}`, { current: true })).synced.code).toBe('same');
});

it('turns variables into parameters, and keeps no password', async () => {
  theirs = [script(101, 'New user', { scriptVariables: [
    variable('User Name', { required: true, description: 'As in Active Directory' }), variable('days', { type: 'INTEGER', defaultValue: '30' }), variable('Force it', { type: 'CHECKBOX', defaultValue: 'true' }),
    variable('Mode', { type: 'DROPDOWN', valueList: ['Fast', 'Slow'], defaultValue: 'Fast' }), variable('Admin Password', { defaultValue: 'hunter22' }), variable('Password Never Expires', { type: 'CHECKBOX', defaultValue: 'false' }), variable('Token to use', { defaultValue: 'abcd1234' }), variable('user name'), variable('1st'),
  ], scriptParameters: ['-Mode Fast'] })];
  expect((await sync()).note).toBe('1 added, 1 without their code yet, 2 default values that look like passwords left out');
  const s = await named('New user'), p = Object.fromEntries((s.params as Rec[]).map((x) => [x.name, x]));
  expect(Object.keys(p)).toEqual(['userName', 'days', 'forceIt', 'mode', 'adminPassword', 'passwordNeverExpires', 'tokenToUse']);
  expect(p.userName).toEqual({ name: 'userName', label: 'User Name: As in Active Directory', type: 'text', required: true, options: [], source: null });
  expect(p.days).toMatchObject({ type: 'number', source: { from: 'text', text: '30' } }); expect(p.forceIt).toMatchObject({ type: 'switch', source: { from: 'text', text: 'true' } });
  expect(p.mode).toMatchObject({ type: 'choice', options: ['Fast', 'Slow'], source: { from: 'text', text: 'Fast' } }); expect(p.adminPassword).toMatchObject({ type: 'secret', source: null }); expect(p.passwordNeverExpires).toMatchObject({ type: 'switch' });
  expect(s.synced.presets).toEqual(['-Mode Fast']);
  expect(JSON.stringify(await t.db.prepare('SELECT * FROM scripts').all()) + JSON.stringify(await t.db.prepare('SELECT * FROM script_links').all())).not.toMatch(/hunter22|abcd1234/);
});

it('hides a preset that gives a password away', async () => {
  theirs = [script(101, 'Map', { scriptParameters: ['-User a -Password hunter22', '-All'] })]; await sync();
  expect((await named('Map')).synced.presets).toEqual(['Left out: it looks like it holds a password', '-All']);
  expect(JSON.stringify(await t.db.prepare('SELECT * FROM script_links').all())).not.toContain('hunter22');
});

it('keeps up with NinjaOne, but what somebody typed stays', async () => {
  theirs = [script(101, 'New user', { scriptVariables: [variable('Mode'), variable('Days'), variable('Old')] })]; await sync();
  const s = await named('New user'), mode = { ...s.params[0], source: { from: 'client', field: 'name' } };
  await call('PUT', `/api/scripts/${s.id}`, { description: 'Mine', category: 'People', params: [mode, s.params[1], s.params[2]] });
  Object.assign(theirs[0]!, { name: 'New employee', description: 'Theirs', scriptVariables: [variable('Mode', { required: true }), variable('Days', { required: true }), variable('Office')] });
  expect(await sync()).toMatchObject({ upserted: 1, note: '1 updated, 1 without their code yet' });
  const now = (await lib())[0]!;
  expect(now).toMatchObject({ id: s.id, name: 'New employee', description: 'Mine', category: 'People', updatedBy: 'NinjaOne' });
  expect(now.params.map((p: Rec) => [p.name, p.required, p.source?.from ?? ''])).toEqual([['mode', false, 'client'], ['days', true, ''], ['office', false, '']]);
});

it('uses a script of the library that has the same name', async () => {
  const mine = await call('POST', '/api/scripts', { name: 'clean up disks', body: 'Get-Volume', category: 'Reports' });
  expect((await sync()).note).toBe('2 added, 1 matched to an existing script, 2 without their code yet, 1 with newer code in NinjaOne');
  expect((await lib()).find((s) => s.id === mine.id)).toMatchObject({ name: 'clean up disks', category: 'Reports', description: 'About Clean up disks', synced: { code: 'older' } });
  expect((await call('GET', `/api/scripts/${mine.id}`)).body).toBe('Get-Volume');
});

it('does not bring back what was deleted here, and deletes nothing that is gone there', async () => {
  await sync(); await call('DELETE', `/api/scripts/${(await named('Old one')).id}`); theirs.shift();
  expect((await sync()).note).toBe('1 no longer in NinjaOne, 1 skipped, deleted in Atlas, 1 without their code yet');
  expect((await lib()).map((s) => [s.name, s.synced.gone])).toEqual([['Clean up disks', true], ['Join Wi-Fi', false]]);
  expect((await sync()).upserted).toBe(0);
  theirs = []; expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('no scripts') });
  expect((await named('Join Wi-Fi')).synced.gone).toBe(false);
});

it('gives a client a copy that is not tied to NinjaOne, and scripts stay when the connection goes', async () => {
  await sync(); const s = await named('Join Wi-Fi');
  expect((await call('POST', `/api/scripts/${s.id}/copy`, { companyId: 'exampleco' })).synced).toBeNull();
  await call('DELETE', `/api/admin/integrations/${id}`);
  expect(await named('Join Wi-Fi')).toMatchObject({ synced: null });
});
