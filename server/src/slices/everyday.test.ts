/* The Museum, moving records, planned runs, gold standards, the leaderboard, and settings that apply everywhere. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDueSites } from '../automation/monitor.js';
import { makeTestApp, del, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { await t.close(); });
const ws = async (token = t.token) => (await t.as(token, { url: '/api/workspace' })).json();
const problem = (r: { json: () => any }) => { const e = r.json().error; return e.details ? Object.values(e.details)[0] : e.message; };
const archive = (items: { type: string; id: string }[], archived = true, token = t.token) => t.as(token, { method: 'POST', url: '/api/records/archive', payload: { items, archived } });

describe('museum', () => {
  it('takes any kind of record out of the way and brings it back unchanged', async () => {
    const before = await ws(), pick = { asset: before.assets[0], password: before.passwords[0], process: before.processes[0], website: before.websites[0], network: before.networks[0], rack: before.racks[0], article: before.articles[0] } as Record<string, { id: string; name: string }>;
    const items = Object.entries(pick).map(([type, r]) => ({ type, id: r.id }));
    expect((await archive(items)).json()).toEqual({ changed: 7 });
    const gone = await ws();
    expect([gone.assets, gone.passwords, gone.processes, gone.websites, gone.networks, gone.racks].map((l, i) => l.length - [before.assets, before.passwords, before.processes, before.websites, before.networks, before.racks][i]!.length)).toEqual([-1, -1, -1, -1, -1, -1]);
    expect(gone.museum.map((m: { type: string }) => m.type).sort()).toEqual(['asset', 'network', 'password', 'process', 'rack', 'website']);
    expect(gone.expirations.filter((e: { website?: string }) => e.website)).toEqual([]);
    expect((await get(t, `/api/search?q=${encodeURIComponent(pick.asset!.name)}`)).json().asset).toEqual([]);
    await put(t, `/api/websites/${pick.website!.id}`, { monitor: true });
    expect(await checkDueSites(t.db)).toBe(0);
    await archive(items, false);
    const back = await ws();
    expect(back.museum).toEqual([]);
    expect(back.assets).toEqual(before.assets);
    expect(back.passwords).toEqual(before.passwords);
  });
  it('shows archived passwords only to those who may see them', async () => {
    const id = (await ws()).passwords[0].id, user = await t.addUser('m@ariat.local');
    expect((await archive([{ type: 'password', id }], true, user)).statusCode).toBe(404);
    await archive([{ type: 'password', id }]);
    expect((await ws(user)).museum).toEqual([]);
  });
});

describe('moving to another client', () => {
  it('moves a record and cuts what would point across clients', async () => {
    const to = (await post(t, '/api/companies', { name: 'New Home' })).json().id, w = await ws();
    const pw = w.passwords.find((p: { asset?: string }) => p.asset) ?? w.passwords[0], asset = pw.asset ?? w.assets[0].id;
    await put(t, `/api/passwords/${pw.id}`, { assetId: asset });
    expect((await post(t, `/api/records/asset/${asset}/move`, { companyId: to })).statusCode).toBe(200);
    const after = await ws();
    expect(after.assets.find((a: { id: string }) => a.id === asset).company).toBe(to);
    expect(after.passwords.find((p: { id: string }) => p.id === pw.id)).toMatchObject({ company: 'exampleco' });
    expect(after.passwords.find((p: { id: string }) => p.id === pw.id).asset).toBeUndefined();
    expect(problem(await post(t, `/api/records/asset/${asset}/move`, { companyId: null }))).toBe('Choose a client');
    const kb = after.articles.find((a: { company: string }) => a.company).id;
    await post(t, `/api/records/article/${kb}/move`, { companyId: null });
    expect((await ws()).articles.find((a: { id: string }) => a.id === kb).company).toBe('');
  });
  it('takes a network with everything in it, and refuses a rack that still holds devices', async () => {
    const to = (await post(t, '/api/companies', { name: 'New Home' })).json().id;
    const net = (await post(t, '/api/companies/exampleco/networks', { cidr: '10.9.0.0/16', name: 'Site' })).json().id;
    const sub = (await post(t, `/api/networks/${net}/subnets`, { cidr: '10.9.1.0/24', name: 'LAN' })).json().id;
    await post(t, `/api/records/network/${net}/move`, { companyId: to });
    expect((await ws()).networks.filter((n: { company: string }) => n.company === to).map((n: { id: string }) => n.id)).toEqual([net, sub]);
    expect(problem(await post(t, `/api/records/rack/${(await ws()).racks[0].id}/move`, { companyId: to }))).toContain('Take the devices out');
  });
  it('needs access to the passwords of both clients, and leaves synced records alone', async () => {
    const to = (await post(t, '/api/companies', { name: 'Other' })).json().id, user = await t.addUser('half@ariat.local'), id = (await ws()).passwords[0].id;
    const uid = (await t.db.prepare("SELECT id FROM users WHERE email = 'half@ariat.local'").get() as { id: string }).id;
    await post(t, '/api/admin/groups', { name: 'Half', memberIds: [uid], clientIds: ['exampleco'] });
    expect((await t.as(user, { method: 'POST', url: `/api/records/password/${id}/move`, payload: { companyId: to } })).statusCode).toBe(403);
    const asset = (await ws()).assets[0].id;
    await t.db.prepare("INSERT INTO asset_links (integration_id, external_id, source_id, asset_id, synced) VALUES ('int-1', 'x', 'y', ?, '{}')").run(asset);
    expect(problem(await post(t, `/api/records/asset/${asset}/move`, { companyId: to }))).toContain('Ninja decides');
  });
});

it('plans runs for people and dates', async () => {
  const p = (await ws()).processes[0].id, me = (await ws()).user.id, url = `/api/processes/${p}/runs`;
  const r = (await post(t, url, { assigneeId: me, due: '2027-01-15' })).json();
  expect(r).toMatchObject({ assignee: me, due: '2027-01-15' });
  expect((await ws()).runs.find((x: { id: string }) => x.id === r.id)).toMatchObject({ assignee: me, due: '2027-01-15' });
  expect((await put(t, `${url}/${r.id}`, { assigneeId: null, due: null })).json()).toMatchObject({ assignee: null, due: null });
  expect([(await post(t, url, { assigneeId: 'nobody' })).statusCode, (await post(t, url, { due: 'soon' })).statusCode, (await post(t, url, {})).statusCode]).toEqual([400, 400, 201]);
});

it('collects gold standards and forgets them with the record', async () => {
  const a = (await ws()).assets[0].id;
  await put(t, `/api/records/asset/${a}/gold`, { on: true, note: 'All fields filled' });
  expect((await ws()).gold).toMatchObject([{ type: 'asset', id: a, note: 'All fields filled', by: 'Marshall Hearn' }]);
  await del(t, `/api/assets/${a}`);
  expect((await ws()).gold).toEqual([]);
});

it('ranks people by what they wrote, not by what they looked at', async () => {
  const user = await t.addUser('writer@ariat.local');
  await t.as(user, { method: 'POST', url: '/api/companies', payload: { name: 'A' } });
  await t.as(user, { method: 'PUT', url: '/api/companies/exampleco', payload: { phone: '1' } });
  await get(t, `/api/passwords/${(await ws()).passwords[0].id}/reveal`);
  expect((await get(t, '/api/leaderboard?days=7')).json().items).toMatchObject([{ name: 'writer', created: 1, updated: 1, points: 7 }]);
});

it('keeps words, time zone, tools and expectations as settings', async () => {
  expect((await put(t, '/api/admin/settings/general', { singular: 'Site', plural: 'Sites', timeZone: 'Europe/Berlin', hidden: ['racks'] })).statusCode).toBe(200);
  expect((await ws()).settings).toMatchObject({ singular: 'Site', timeZone: 'Europe/Berlin', hidden: ['racks'] });
  expect((await put(t, '/api/admin/settings/general', { timeZone: 'Moon/Base' })).statusCode).toBe(400);
  const rules = [{ kind: 'layout', layoutId: 'firewalls', min: 1, fields: [] }, { kind: 'passwords', min: 3, fields: [] }];
  expect((await put(t, '/api/admin/settings/standards', { rules })).json()).toEqual({ rules });
  expect((await ws(await t.addUser('x@ariat.local'))).standards).toEqual({ rules });
});
