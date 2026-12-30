/* Slice A — the identity / admin collections of GET /api/workspace (users, groups, lists, apiKeys). */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from './slices/test-helpers.js';

describe('workspace — identity & admin collections (slice A)', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('returns the seeded users, groups, lists and api keys in the prototype shape', async () => {
    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.users.length).toBe(1);
    expect(ws.users[0]).toMatchObject({ name: 'Marshall Hearn', email: 'admin@ariat.local', role: 'Super admin', roleId: 'admin', groups: '', groupIds: [] });
    expect(ws.groups).toEqual([{ id: 'grp-default', name: 'Default Group', members: 0, memberIds: [], type: 'Allow', allClients: false, clientIds: [], created: '2026-05-30' }]);
    expect(ws.lists.length).toBe(30);
    expect(ws.lists[0]).toMatchObject({ id: 'list-0', name: 'Access System Types', items: 7, created: '2026-05-30' });
    expect(ws.apiKeys).toEqual([]);
  });

  it('reflects users, groups, lists and keys created through the API', async () => {
    const u = (await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Dana Reyes', email: 'dana@ariat.local', role: 'user' } })).json();
    const g = (await t.asAdmin({ method: 'POST', url: '/api/admin/groups', payload: { name: 'Support', type: 'deny', memberIds: [u.id] } })).json();
    const l = (await t.asAdmin({ method: 'POST', url: '/api/admin/lists', payload: { name: 'Statuses', entries: [{ name: 'Open' }, { name: 'Closed' }] } })).json();
    const k = (await t.asAdmin({ method: 'POST', url: '/api/admin/api-keys', payload: { name: 'Scripts', ips: ['10.0.0.1'] } })).json();
    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.users.find((x: { id: string }) => x.id === u.id)).toMatchObject({ name: 'Dana Reyes', role: 'User', roleId: 'user', groups: 'Support', groupIds: [g.id] });
    expect(ws.groups.find((x: { id: string }) => x.id === g.id)).toMatchObject({ name: 'Support', type: 'Deny', members: 1, memberIds: [u.id] });
    expect(ws.lists.find((x: { id: string }) => x.id === l.id)).toMatchObject({ name: 'Statuses', items: 2 });
    expect(ws.apiKeys.find((x: { id: string }) => x.id === k.id)).toMatchObject({ name: 'Scripts', scope: 'All clients', ips: ['10.0.0.1'], by: 'Marshall Hearn', expires: null });
    expect(ws.apiKeys.find((x: { id: string }) => x.id === k.id).key).toBeUndefined();
  });
});
