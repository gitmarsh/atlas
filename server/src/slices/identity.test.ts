/* Slice A — identity & admin: auth, users, groups, settings, API keys, integrations, lists, activity. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from '../test/app.js';

describe('slice A — identity & admin', () => {
  let t: TestApp;
  let danaId = '';
  beforeAll(async () => {
    t = await makeTestApp();
  });
  afterAll(async () => { await t.close(); });

  const login = (email = 'admin@ariat.local', password = 'atlas-dev') =>
    t.anon({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

  /* ---------- seed + public meta ---------- */

  it('seeds the dev password, settings, lists, integrations and activity', async () => {
    const lists = await t.asAdmin({ method: 'GET', url: '/api/admin/lists' });
    expect(lists.json().items.length).toBe(31);
    expect(lists.json().items[0]).toMatchObject({ id: 'list-0', name: 'Access System Types', items: 7, created: '2026-05-30' });
    const integ = await t.asAdmin({ method: 'GET', url: '/api/admin/integrations' });
    expect(integ.json().items[0]).toMatchObject({ id: 'int-1', name: 'Ninja', provider: 'ninjaone', missingCredentials: ['clientId', 'clientSecret'] });
    expect(integ.json().providers.map((p: { code: string }) => p.code)).toEqual(['datto-bcdr', 'slide-bcdr', 'meraki', 'cipp', 'microsoft-365', 'azure', 'ninjaone', 'pax8', 'tempstick', 'bitwarden']);
    expect(integ.json().catalog).toBeUndefined();
    const acts = await t.asAdmin({ method: 'GET', url: '/api/activity' });
    expect(acts.json().items.length).toBe(4);
    expect(acts.json().items[0]).toMatchObject({ who: 'Marshall Hearn', action: 'signed in', type: null, id: null });
    expect(acts.json().items[3]).toMatchObject({ action: 'created', type: 'company', id: 'exampleco', company: 'exampleco' });
  });

  it('serves /api/meta without a session', async () => {
    const r = await t.anon({ method: 'GET', url: '/api/meta' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ instance: 'Atlas', singular: 'Client', plural: 'Clients', sso: null, passkeys: false, branding: {}, forgot: false, setup: false });
  });

  /* ---------- auth ---------- */

  it('logs the seeded admin in with the dev password and sets the cookie', async () => {
    const r = await login();
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ email: 'admin@ariat.local', name: 'Marshall Hearn', role: 'admin' });
    expect(r.cookies.find((c) => c.name === 'atlas_session')).toBeTruthy();
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${r.json().token}` } });
    expect(me.json().user.id).toBeTruthy();
    const acts = await t.asAdmin({ method: 'GET', url: '/api/activity?action=signed%20in' });
    expect(acts.json().items.length).toBe(2);
  });

  it('rejects a wrong password (401), an unknown email (401) and a bad body (400)', async () => {
    expect((await login('admin@ariat.local', 'nope')).statusCode).toBe(401);
    expect((await login('nobody@ariat.local', 'atlas-dev')).json().error.code).toBe('invalid_credentials');
    const bad = await login('admin@ariat.local', '');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.password).toBeTruthy();
    const noAt = await t.anon({ method: 'POST', url: '/api/auth/login', payload: { password: 'x' } });
    expect(noAt.statusCode).toBe(400);
    expect(noAt.json().error.details.email).toBeTruthy();
    expect((await t.anon({ method: 'POST', url: '/api/auth/login', payload: { email: 'nope', password: 'x' } })).statusCode).toBe(401);
  });

  it('logs out only the presented session', async () => {
    const second = (await login()).json().token as string;
    const r = await t.as(second, { method: 'POST', url: '/api/auth/logout' });
    expect(r.statusCode).toBe(200);
    expect((await t.as(second, { method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await t.asAdmin({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(200);
  });

  it('changes the password, drops other sessions and keeps the current one', async () => {
    const other = (await login()).json().token as string;
    const wrongCurrent = await t.asAdmin({ method: 'POST', url: '/api/auth/password', payload: { current: 'wrong', next: 'new-password-1' } });
    expect(wrongCurrent.statusCode).toBe(400);
    expect(wrongCurrent.json().error.details.current).toBeTruthy();
    const short = await t.asAdmin({ method: 'POST', url: '/api/auth/password', payload: { current: 'atlas-dev', next: 'short' } });
    expect(short.statusCode).toBe(400);
    const ok = await t.asAdmin({ method: 'POST', url: '/api/auth/password', payload: { current: 'atlas-dev', next: 'atlas-dev-2' } });
    expect(ok.statusCode).toBe(200);
    expect((await login('admin@ariat.local', 'atlas-dev')).statusCode).toBe(401);
    expect((await login('admin@ariat.local', 'atlas-dev-2')).statusCode).toBe(200);
    expect((await t.as(other, { method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await t.asAdmin({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(200);
  });

  it('edits the profile name and logs it', async () => {
    const r = await t.asAdmin({ method: 'PUT', url: '/api/auth/profile', payload: { name: '  Marshall  Hearn ' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().user.name).toBe('Marshall  Hearn');
    expect((await t.asAdmin({ method: 'PUT', url: '/api/auth/profile', payload: { name: ' ' } })).statusCode).toBe(400);
    await t.asAdmin({ method: 'PUT', url: '/api/auth/profile', payload: { name: 'Marshall Hearn' } });
  });

  it('answers 401 without a session on protected routes', async () => {
    expect((await t.anon({ method: 'GET', url: '/api/admin/users' })).statusCode).toBe(401);
  });

  /* ---------- users ---------- */

  it('requires admin for /api/admin/*', async () => {
    const user = await t.addUser('bob@ariat.local');
    for (const url of ['/api/admin/users', '/api/admin/groups', '/api/admin/settings/general', '/api/admin/api-keys', '/api/admin/integrations', '/api/admin/lists']) {
      expect((await t.as(user, { method: 'GET', url })).statusCode, url).toBe(403);
    }
    expect((await t.as(user, { method: 'POST', url: '/api/admin/users', payload: { name: 'x', email: 'x@x.io' } })).statusCode).toBe(403);
  });

  it('invites a user (no password: cannot sign in) and validates the body', async () => {
    const ok = await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Dana Reyes', email: 'Dana@Reyes.io', groupIds: ['grp-default'] } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ name: 'Dana Reyes', email: 'dana@reyes.io', role: 'user', groups: 'Default Group', groupIds: ['grp-default'], last: null });
    danaId = ok.json().id;
    expect((await login('dana@reyes.io', 'anything')).statusCode).toBe(401);
    const dup = await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Dana Again', email: 'dana@reyes.io' } });
    expect(dup.statusCode).toBe(409);
    const bad = await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: '', email: 'nope', role: 'boss' } });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.details).sort()).toEqual(['email', 'name', 'role']);
    const unknownGroup = await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'X', email: 'x@x.io', groupIds: ['grp-nope'] } });
    expect(unknownGroup.statusCode).toBe(400);
    expect(unknownGroup.json().error.details.groupIds).toBeTruthy();
  });

  it('sets a password for an invited user, who can then sign in', async () => {
    const short = await t.asAdmin({ method: 'POST', url: `/api/admin/users/${danaId}/password`, payload: { password: 'short' } });
    expect(short.statusCode).toBe(400);
    const ok = await t.asAdmin({ method: 'POST', url: `/api/admin/users/${danaId}/password`, payload: { password: 'dana-pass-1' } });
    expect(ok.statusCode).toBe(200);
    const r = await login('dana@reyes.io', 'dana-pass-1');
    expect(r.statusCode).toBe(200);
    expect(r.json().user.role).toBe('user');
    expect((await t.as(r.json().token, { method: 'GET', url: '/api/admin/users' })).statusCode).toBe(403);
  });

  it('updates a user (name, email, role, groups) and bumps the role to admin', async () => {
    const r = await t.asAdmin({ method: 'PUT', url: `/api/admin/users/${danaId}`, payload: { name: 'Dana R.', email: 'dana@ariat.local', role: 'admin' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: 'Dana R.', email: 'dana@ariat.local', role: 'admin', groupIds: ['grp-default'] });
    const dup = await t.asAdmin({ method: 'PUT', url: `/api/admin/users/${danaId}`, payload: { email: 'admin@ariat.local' } });
    expect(dup.statusCode).toBe(409);
    const bad = await t.asAdmin({ method: 'PUT', url: `/api/admin/users/${danaId}`, payload: { role: 'root' } });
    expect(bad.statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/users/${danaId}` })).json().name).toBe('Dana R.');
  });

  it('protects the last admin, reads the live role and returns 404 for unknown users', async () => {
    const adminId = (await t.asAdmin({ method: 'GET', url: '/api/auth/me' })).json().user.id;
    // Dana is admin now, so the seeded admin can be demoted; that session is a plain user from then on
    const demoteSeeded = await t.asAdmin({ method: 'PUT', url: `/api/admin/users/${adminId}`, payload: { role: 'user' } });
    expect(demoteSeeded.statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/users' })).statusCode).toBe(403);
    const dana = (await login('dana@ariat.local', 'dana-pass-1')).json().token as string;
    const demoteDana = await t.as(dana, { method: 'PUT', url: `/api/admin/users/${danaId}`, payload: { role: 'user' } });
    expect(demoteDana.statusCode).toBe(400);
    expect(demoteDana.json().error.details.role).toBeTruthy();
    const del = await t.as(dana, { method: 'DELETE', url: `/api/admin/users/${danaId}` });
    expect(del.statusCode).toBe(400);
    const promote = await t.as(dana, { method: 'PUT', url: `/api/admin/users/${adminId}`, payload: { role: 'admin' } });
    expect(promote.statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/users/nobody' })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'PUT', url: '/api/admin/users/nobody', payload: { name: 'x' } })).statusCode).toBe(404);
  });

  it('deletes a user, their sessions and group membership', async () => {
    const bob = (await t.asAdmin({ method: 'GET', url: '/api/admin/users' })).json().items.find((u: { email: string }) => u.email === 'bob@ariat.local');
    const bobToken = (await t.db.prepare('SELECT id FROM sessions WHERE user_id = ?').get(bob.id) as { id: string }).id;
    const r = await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${bob.id}` });
    expect(r.statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: `/api/admin/users/${bob.id}` })).statusCode).toBe(404);
    expect(await t.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(bobToken)).toBeUndefined();
    const dana = await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${danaId}` });
    expect(dana.statusCode).toBe(200);
    const left = (await t.asAdmin({ method: 'GET', url: '/api/admin/users' })).json().items;
    expect(left.map((u: { email: string }) => u.email)).toEqual(['admin@ariat.local']);
  });

  /* ---------- groups ---------- */

  it('creates, updates and deletes groups with members', async () => {
    const bob = await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Bob', email: 'bob@ariat.local', password: 'bob-pass-1' } });
    const created = await t.asAdmin({ method: 'POST', url: '/api/admin/groups', payload: { name: 'Helpdesk', memberIds: [bob.json().id] } });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ name: 'Helpdesk', type: 'allow', members: 1, memberIds: [bob.json().id] });
    const bad = await t.asAdmin({ method: 'POST', url: '/api/admin/groups', payload: { name: 'Ops', type: 'maybe' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.type).toBeTruthy();
    const unknown = await t.asAdmin({ method: 'POST', url: '/api/admin/groups', payload: { name: 'Ops', memberIds: ['usr_nope'] } });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.details.memberIds).toBeTruthy();
    const dup = await t.asAdmin({ method: 'POST', url: '/api/admin/groups', payload: { name: 'Default Group' } });
    expect(dup.statusCode).toBe(409);
    const users = (await t.asAdmin({ method: 'GET', url: '/api/admin/users' })).json().items;
    expect(users.find((u: { id: string }) => u.id === bob.json().id).groups).toBe('Helpdesk');

    const gid = created.json().id;
    const upd = await t.asAdmin({ method: 'PUT', url: `/api/admin/groups/${gid}`, payload: { type: 'deny', memberIds: [] } });
    expect(upd.statusCode).toBe(200);
    expect(upd.json()).toMatchObject({ name: 'Helpdesk', type: 'deny', members: 0, memberIds: [] });
    expect((await t.asAdmin({ method: 'PUT', url: '/api/admin/groups/grp-nope', payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/groups/${gid}` })).statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/groups' })).json().items.map((g: { id: string }) => g.id)).toEqual(['grp-default']);
    await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${bob.json().id}` });
  });

  /* ---------- settings ---------- */

  it('reads the seeded settings sections and rejects unknown ones', async () => {
    const general = await t.asAdmin({ method: 'GET', url: '/api/admin/settings/general' });
    expect(general.json()).toEqual({ instance: 'Atlas', singular: 'Client', plural: 'Clients', weekStart: 'Sunday', timezone: '(GMT-06:00) Central Time (US & Canada)', findWebsites: true });
    const security = await t.asAdmin({ method: 'GET', url: '/api/admin/settings/security' });
    expect(security.json()).toMatchObject({ ipControl: false, ips: [], csp: { frame: true, script: true } });
    expect(security.json().frames.length).toBe(12);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/settings/design' })).json()).toEqual({ accentLight: '', accentDark: '' });
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/settings/nope' })).statusCode).toBe(404);
  });

  it('PUTs a whole section and feeds /api/meta', async () => {
    const r = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/general', payload: { instance: 'Ariat Labs', singular: 'Tenant', plural: 'Tenants', weekStart: 'Monday', timezone: '(GMT+00:00) UTC' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().weekStart).toBe('Monday');
    expect((await t.anon({ method: 'GET', url: '/api/meta' })).json()).toEqual({ instance: 'Ariat Labs', singular: 'Tenant', plural: 'Tenants', sso: null, passkeys: false, branding: {}, forgot: false, setup: false });
    const empty = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/general', payload: { instance: ' ' } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.details.instance).toBeTruthy();
    const week = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/general', payload: { weekStart: 'Friday' } });
    expect(week.statusCode).toBe(400);
    await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/general', payload: { instance: 'Atlas', singular: 'Client', plural: 'Clients', weekStart: 'Sunday' } });
  });

  it('merges partial patches and validates IP / frame / colour rules', async () => {
    const toggle = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { csp: { frame: false } } });
    expect(toggle.statusCode).toBe(200);
    expect(toggle.json()).toMatchObject({ csp: { frame: false, media: true, style: true, script: true }, ipControl: false, frames: expect.any(Array) });
    const onNoIps = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { ipControl: true } });
    expect(onNoIps.statusCode).toBe(400);
    expect(onNoIps.json().error.details.ipControl).toBeTruthy();
    const badIp = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { ips: [{ ip: 'not an ip', desc: '' }] } });
    expect(badIp.statusCode).toBe(400);
    expect(badIp.json().error.details['ips.0.ip']).toBeTruthy();
    const withIps = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { ipControl: true, ips: [{ ip: '10.10.10.0/24', desc: 'office' }, { ip: '127.0.0.1', desc: '' }] } });
    expect(withIps.statusCode).toBe(200);
    expect(withIps.json().ips).toEqual([{ ip: '10.10.10.0/24', desc: 'office' }, { ip: '127.0.0.1', desc: '' }]);
    const badFrame = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { frames: ['http://insecure.example'] } });
    expect(badFrame.statusCode).toBe(400);
    const colour = await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/design', payload: { accentDark: '#7db7ff' } });
    expect(colour.statusCode).toBe(200);
    expect(colour.json()).toEqual({ accentLight: '', accentDark: '#7db7ff' });
    expect((await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/design', payload: { accentDark: 'red' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/design', payload: { accentDark: '' } })).json().accentDark).toBe('');
  });

  /* ---------- API keys ---------- */

  it('creates a key (shown once), authenticates with X-API-Key and deletes it', async () => {
    const created = await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'Scripts', ips: ['127.0.0.1'] } });
    expect(created.statusCode).toBe(200);
    expect(created.json().key).toMatch(/^atlas_/);
    expect(created.json()).toMatchObject({ name: 'Scripts', scope: 'all', ips: ['127.0.0.1'], used: null, expires: null });
    const keyId = created.json().id;
    const key = created.json().key as string;
    const list = await t.asAdmin({ method: 'GET', url: '/api/admin/api-keys' });
    expect(list.json().items.length).toBe(1);
    expect(list.json().items[0].key).toBeUndefined();
    expect(await t.db.prepare('SELECT key_hash FROM api_keys WHERE id = ?').get(keyId)).not.toHaveProperty('key_hash', key);

    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': key } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('admin@ariat.local');
    const adminRoute = await t.app.inject({ method: 'GET', url: '/api/admin/users', headers: { 'x-api-key': key } });
    expect(adminRoute.statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/api-keys' })).json().items[0].used).toBeTruthy();

    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': 'atlas_bogus' } })).statusCode).toBe(401);
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: '' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'x', expires: 'tomorrow' } })).statusCode).toBe(400);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/api-keys/${keyId}` })).statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/api-keys/${keyId}` })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': key } })).statusCode).toBe(401);
  });

  it('honours IP allow-list and expiry on API keys', async () => {
    const otherIp = await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'Elsewhere', ips: ['203.0.113.9'] } });
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': otherIp.json().key } })).statusCode).toBe(401);
    const past = await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'Old', expires: '2020-01-01' } });
    expect(past.json().expires).toBe('2020-01-01');
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': past.json().key } })).statusCode).toBe(401);
    const future = await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'Future', expires: '2999-01-01' } });
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-api-key': future.json().key } })).statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/api-keys' })).json().items.length).toBe(3);
  });

  /* ---------- integrations & lists ---------- */

  it('lists integrations and deletes one (404 after)', async () => {
    const r = await t.asAdmin({ method: 'DELETE', url: '/api/admin/integrations/int-1' });
    expect(r.statusCode).toBe(200);
    expect((await t.asAdmin({ method: 'DELETE', url: '/api/admin/integrations/int-1' })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/integrations' })).json().items).toEqual([]);
    expect((await t.asAdmin({ method: 'GET', url: '/api/activity?action=deleted%20integration' })).json().items[0].title).toBe('Ninja');
  });

  it('creates, updates, bulk-deletes and 404s lists', async () => {
    const created = await t.asAdmin({ method: 'POST', url: '/api/admin/lists', payload: { name: 'VPN Types' } });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ name: 'VPN Types', items: 0, created: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    const bad = await t.asAdmin({ method: 'POST', url: '/api/admin/lists', payload: { name: '' } });
    expect(bad.statusCode).toBe(400);
    const upd = await t.asAdmin({ method: 'PUT', url: `/api/admin/lists/${created.json().id}`, payload: { entries: [{ name: 'IPsec' }, { name: 'SSL' }, { name: 'WireGuard' }] } });
    expect(upd.statusCode).toBe(200);
    expect(upd.json()).toMatchObject({ name: 'VPN Types', items: 3 });
    expect((await t.asAdmin({ method: 'PUT', url: '/api/admin/lists/list-nope', payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await t.asAdmin({ method: 'DELETE', url: '/api/admin/lists/list-nope' })).statusCode).toBe(404);
    await t.db.prepare("INSERT INTO lists (id, name, created_at) VALUES ('spare', 'Spare', '2026-01-01')").run();
    const bulk = await t.asAdmin({ method: 'POST', url: '/api/admin/lists/bulk-delete', payload: { ids: [created.json().id, 'spare', 'list-missing'] } });
    expect(bulk.json().deleted).toBe(2);
    expect((await t.asAdmin({ method: 'GET', url: '/api/admin/lists' })).json().items.length).toBe(31);
    expect((await t.asAdmin({ method: 'POST', url: '/api/admin/lists/bulk-delete', payload: { ids: [] } })).statusCode).toBe(400);
  });

  /* ---------- activity ---------- */

  it('filters the activity log and returns newest first', async () => {
    const all = await t.asAdmin({ method: 'GET', url: '/api/activity' });
    const items = all.json().items;
    for (let i = 1; i < items.length; i++) expect(items[i - 1].at >= items[i].at).toBe(true);
    expect(items.map((e: { action: string }) => e.action)).toContain('created list');
    const created = await t.asAdmin({ method: 'GET', url: '/api/activity?type=company&companyId=exampleco' });
    expect(created.json().items.map((e: { title: string }) => e.title)).toEqual(['ExampleCo']);
    const q = await t.asAdmin({ method: 'GET', url: '/api/activity?q=Ninja' });
    expect(q.json().items.length).toBe(2);
    expect((await t.asAdmin({ method: 'GET', url: '/api/activity?q=%25' })).json().items).toEqual([]);
    const bad = await t.asAdmin({ method: 'GET', url: '/api/activity?action=' + 'x'.repeat(81) });
    expect(bad.statusCode).toBe(400);
  });
});
