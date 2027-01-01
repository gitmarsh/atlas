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
    const otherToken = await t.addUser('someone@ariat.local');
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

describe('vault folders, export and import', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('files entries, and shows the folder in the workspace', async () => {
    const e = (await post(t, '/api/vault', { name: 'Bank', username: 'me', password: 'pin-77310', folder: 'Money' })).json();
    expect(e.folder).toBe('Money');
    expect((await put(t, `/api/vault/${e.id}`, { folder: 'Private' })).json()).toMatchObject({ folder: 'Private', hasPassword: true });
    expect((await get(t, '/api/workspace')).json().vault[0].folder).toBe('Private');
  });

  it('exports with passwords, only what is mine, and an import of that adds nothing', async () => {
    const token = await t.addUser('someone@ariat.local');
    await post(t, '/api/vault', { name: 'Not yours', password: 'someone-else-5' }, token);
    const out = await post(t, '/api/vault/export', {});
    expect(out.headers['cache-control']).toBe('no-store');
    expect(out.json().items).toEqual([{ folder: 'Private', name: 'Bank', username: 'me', password: 'pin-77310', url: '', notes: '' }]);
    expect((await post(t, '/api/vault/import', out.json())).json()).toEqual({ added: 0, same: 1 });
    expect((await post(t, '/api/vault/import', out.json(), token)).json()).toEqual({ added: 1, same: 0 });
  });

  it('takes what other password managers write', async () => {
    const items = [{ name: 'Shop', username: 'a', password: ' with spaces ', url: 'shop.example/login' }, { name: '', username: 'b', url: 'https://mail.example/x' }, { name: 'Phone app', url: 'androidapp://com.example', notes: 'n' }];
    expect((await post(t, '/api/vault/import', { items })).json()).toEqual({ added: 3, same: 0 });
    const all = (await post(t, '/api/vault/export', {})).json().items as { name: string }[], by = (n: string) => all.find((x) => x.name === n);
    expect(by('Shop')).toMatchObject({ url: 'https://shop.example/login', password: ' with spaces ' });
    expect(by('mail.example')).toBeTruthy();
    expect(by('Phone app')).toMatchObject({ url: '', notes: 'n\nandroidapp://com.example' });
    expect((await post(t, '/api/vault/import', { items: [] })).statusCode).toBe(400);
  });
});
