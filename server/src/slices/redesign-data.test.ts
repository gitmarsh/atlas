/* What the redesigned pages read and write: equipment in a rack, the speed of a website, and staying signed in. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeTestApp, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.close(); });
const workspace = async () => (await get(t, '/api/workspace')).json();

it('keeps equipment without a record apart from reservations, and two alike side by side', async () => {
  const id = (await post(t, '/api/companies/exampleco/racks', { name: 'Lab', height: 12 })).json().id;
  const units = { 1: { label: 'Patch panel', kind: 'patch', base: 1 }, 2: { label: 'Patch panel', kind: 'patch', base: 2 }, 3: { label: 'NAS', kind: 'nas', base: 3 }, 4: { label: 'NAS', kind: 'nas', base: 3 }, 8: { label: 'Later', base: 8 } };
  const saved = await put(t, `/api/racks/${id}/units`, { units });
  expect(saved.statusCode).toBe(200);
  expect(saved.json().units).toEqual(units);
  const rack = (await workspace()).racks.find((r: { id: string }) => r.id === id);
  expect(rack.units).toEqual({ 1: { r: 'Patch panel', k: 'patch', b: 1 }, 2: { r: 'Patch panel', k: 'patch', b: 2 }, 3: { r: 'NAS', k: 'nas', b: 3 }, 4: { r: 'NAS', k: 'nas', b: 3 }, 8: { r: 'Later', b: 8 } });
  expect(rack.utilization).toBe('42%');
  expect((await put(t, `/api/racks/${id}/units`, { units: { 1: { label: 'x', kind: 'toaster' } } })).statusCode).toBe(400);
  expect((await put(t, `/api/racks/${id}/units`, { units: { 1: { label: 'As before' } } })).json().units).toEqual({ 1: { label: 'As before' } });
});

it('tells how fast each website answered last', async () => {
  const site = (await post(t, '/api/companies/exampleco/websites', { name: 'https://fast.example.com' })).json().id, ms = async () => (await workspace()).websites.find((w: { id: string }) => w.id === site).ms;
  expect(await ms()).toBeNull();
  const add = t.db.prepare('INSERT INTO website_checks (website_id, at, ok, ms) VALUES (?, ?, 1, ?)');
  await add.run(site, '2026-01-01T00:00:00.000Z', 900); await add.run(site, '2026-01-02T00:00:00.000Z', 120);
  expect(await ms()).toBe(120);
});

it('forgets a sign-in with the browser window unless somebody wants to stay signed in', async () => {
  await post(t, '/api/admin/users', { name: 'Kim', email: 'kim@example.com', role: 'user', password: 'kim-password' });
  const cookie = async (more: object) => String((await t.anon({ method: 'POST', url: '/api/auth/login', payload: { email: 'kim@example.com', password: 'kim-password', ...more } })).headers['set-cookie']);
  expect(await cookie({ remember: true })).toMatch(/Max-Age=604800/);
  expect(await cookie({})).toMatch(/Max-Age=604800/);
  expect(await cookie({ remember: false })).not.toMatch(/Max-Age|Expires/);
});
