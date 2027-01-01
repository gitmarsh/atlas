/* Two requests at the same moment. What one of them checked has to be true still when it writes. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { all, tx } from '../db.js';
import { encryptSecret } from './crypto.js';
import * as twoFactor from '../identity/two-factor.js';
import { otpCode, parseOtp } from './totp.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const put = (url: string, payload: object) => t.asAdmin({ method: 'PUT', url, payload });
const count = async (sql: string) => ((await t.db.prepare(sql).get()) as { n: number }).n;

it('a one-time code and a recovery code open the door once', async () => {
  const id = ((await t.db.prepare('SELECT id FROM users').get()) as { id: string }).id, secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  await t.db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last = 0 WHERE id = ?').run(encryptSecret(secret), id);
  const code = otpCode(parseOtp(secret)!, Date.now()).code, codes = await twoFactor.newRecoveryCodes(t.db, id);
  const both = (c: string) => Promise.all([twoFactor.verify(t.db, id, c), twoFactor.verify(t.db, id, c)]);
  expect((await both(code)).filter(Boolean)).toEqual(['code']);
  expect((await both(codes[0]!)).filter(Boolean)).toEqual(['recovery']);
  // Two different ones at once are both used up.
  expect(await Promise.all([twoFactor.verify(t.db, id, codes[1]!), twoFactor.verify(t.db, id, codes[2]!)])).toEqual(['recovery', 'recovery']);
  expect(await twoFactor.recoveryLeft(t.db, id)).toBe(7);
});

it('two administrators cannot take the role from each other', async () => {
  const { id } = (await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Dana', email: 'dana@example.com', role: 'admin', password: 'dana-password' } })).json();
  const first = ((await t.db.prepare('SELECT id FROM users WHERE id <> ?').get(id)) as { id: string }).id;
  await Promise.all([put(`/api/admin/users/${first}`, { role: 'user' }), put(`/api/admin/users/${id}`, { role: 'user' })]);
  expect(await count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).toBe(1);
});

it('of two people who edit the same version of an article, one is told', async () => {
  const a = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/articles', payload: { name: 'Plan', html: '<p>old</p>' } })).json();
  const rev = ((await t.db.prepare('SELECT rev FROM articles WHERE id = ?').get(a.id)) as { rev: number }).rev;
  const r = await Promise.all(['one', 'two'].map((x) => put(`/api/articles/${a.id}`, { html: `<p>${x}</p>`, rev })));
  expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
});

it('changes to different parts of one password are both kept', async () => {
  const p = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/passwords', payload: { name: 'Router', username: 'a', password: 'x' } })).json();
  await Promise.all([put(`/api/passwords/${p.id}`, { username: 'root' }), put(`/api/passwords/${p.id}`, { notes: 'in the rack' })]);
  expect(await t.db.prepare('SELECT username, notes FROM passwords WHERE id = ?').get(p.id)).toMatchObject({ username: 'root', notes: 'in the rack' });
});

it('a transaction shows nothing until it is over, and nothing of a failed one stays', async () => {
  const names = async () => (await all<{ name: string }>(t.db, "SELECT name FROM labels WHERE name ILIKE 'T%' ORDER BY name")).map((l) => l.name), add = (n: string) => t.db.prepare('INSERT INTO labels (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(n, n, '#000000', '2026-01-01');
  let inside!: () => void; const begun = new Promise<void>((r) => { inside = r; });
  const failing = tx(t.db, async () => { await add('T1'); inside(); await new Promise((r) => setTimeout(r, 20)); await add('T2'); throw new Error('no'); });
  await begun;
  expect(await names()).toEqual([]); // whoever reads meanwhile is not kept waiting, and sees nothing of it
  await add('T3');
  await expect(failing).rejects.toThrow('no');
  expect(await names()).toEqual(['T3']);
  await expect(tx(t.db, () => tx(t.db, () => undefined))).rejects.toThrow('inside another');
});
