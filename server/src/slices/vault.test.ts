import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';
import { decryptSecret, encryptSecret, resetSecretKey } from './crypto.js';

describe('secret encryption', () => {
  it('round-trips values and keeps empty values empty', () => {
    resetSecretKey();
    const stored = encryptSecret('p@ss wörd ✓');
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain('p@ss');
    expect(decryptSecret(stored)).toBe('p@ss wörd ✓');
    expect(encryptSecret('')).toBe('');
    expect(decryptSecret('')).toBe('');
    expect(decryptSecret('garbage')).toBe('');
    expect(decryptSecret('v1:AAAA:BBBB:CCCC')).toBe('');
  });

  it('uses a different key per ATLAS_SECRET and never reuses an IV', () => {
    resetSecretKey();
    const a = encryptSecret('same');
    const b = encryptSecret('same');
    expect(a.split(':')[1]).not.toBe(b.split(':')[1]);
    expect(a).not.toBe(b);
    process.env.ATLAS_SECRET = 'another-secret';
    resetSecretKey();
    // Saved before a secret was set: still readable, so setting one loses nothing.
    expect(decryptSecret(a)).toBe('same');
    const own = encryptSecret('same');
    expect(decryptSecret(own)).toBe('same');
    process.env.ATLAS_SECRET = 'a-third-secret';
    resetSecretKey();
    expect(decryptSecret(own)).toBe('');
    delete process.env.ATLAS_SECRET;
    resetSecretKey();
    expect(decryptSecret(own)).toBe('');
    expect(decryptSecret(a)).toBe('same');
  });
});

describe('vault', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('starts empty and creates owner-scoped entries', async () => {
    expect((await get(t, '/api/vault')).json().items).toEqual([]);
    const r = await post(t, '/api/vault', { name: 'Personal NAS', username: 'me', password: 'vault-secret', url: 'https://nas.local', notes: 'home' });
    expect(r.statusCode).toBe(201);
    const item = r.json();
    expect(item).toMatchObject({ name: 'Personal NAS', username: 'me', hasPassword: true });
    expect(JSON.stringify(item)).not.toContain('vault-secret');
    expect(item.createdBy).toBe('Marshall Hearn');
    expect((await get(t, `/api/vault/${item.id}/reveal`)).json()).toEqual({ password: 'vault-secret' });
  });

  it('hides an entry from everyone but its owner', async () => {
    const otherToken = t.addUser('someone@ariat.local');
    const [mine] = (await get(t, '/api/vault')).json().items;
    expect((await get(t, '/api/vault')).json().items).toHaveLength(1);
    const asOther = await t.as(otherToken, { method: 'GET', url: '/api/vault' });
    expect(asOther.json().items).toEqual([]);
    expect((await t.as(otherToken, { method: 'GET', url: `/api/vault/${mine.id}` })).statusCode).toBe(403);
    expect((await t.as(otherToken, { method: 'PUT', url: `/api/vault/${mine.id}`, payload: { name: 'stolen' } })).statusCode).toBe(403);
    expect((await t.as(otherToken, { method: 'DELETE', url: `/api/vault/${mine.id}` })).statusCode).toBe(403);
    expect((await get(t, `/api/vault/${mine.id}`)).json().name).toBe('Personal NAS');
  });

  it('updates, clears and deletes entries', async () => {
    const [mine] = (await get(t, '/api/vault')).json().items;
    const u = await put(t, `/api/vault/${mine.id}`, { name: 'Home NAS', password: '' });
    expect(u.statusCode).toBe(200);
    expect(u.json()).toMatchObject({ name: 'Home NAS', hasPassword: false });
    expect((await get(t, `/api/vault/${mine.id}/reveal`)).json().password).toBe('');
    expect((await del(t, `/api/vault/${mine.id}`)).statusCode).toBe(200);
    expect((await get(t, `/api/vault/${mine.id}`)).statusCode).toBe(404);
    expect((await get(t, '/api/vault')).json().items).toEqual([]);
  });

  it('validates the body', async () => {
    const r = await post(t, '/api/vault', { name: '', url: 'nope' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.details.name).toBeTruthy();
    expect(r.json().error.details.url).toBeTruthy();
  });
});
