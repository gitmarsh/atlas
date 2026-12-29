/* Backups: the signature against AWS's published example, then a whole round against a stand-in bucket. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, afterEach, expect, it } from 'vitest';
import { backupIfDue, runBackup } from '../backup/backup.js';
import { sign } from '../backup/s3.js';
import { makeTestApp, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp, server: Server, base = '', deny = '';
const store = new Map<string, Buffer>();
beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x'), key = decodeURIComponent(url.pathname).replace(/^\/bucket\/?/, ''), parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c)).on('end', () => {
      if (!/^AWS4-HMAC-SHA256 Credential=key\//.test(String(req.headers.authorization)) || (deny && key.includes(deny))) { res.writeHead(403); res.end('<Error><Message>Access Denied.</Message></Error>'); return; }
      if (req.method === 'PUT') store.set(key, Buffer.concat(parts));
      if (req.method === 'DELETE') store.delete(key);
      res.end(req.method === 'GET' ? `<R>${[...store.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix')!)).sort().map((k) => `<Key>${k}</Key>`).join('')}</R>` : '');
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); server.closeAllConnections(); });
beforeEach(async () => { store.clear(); deny = ''; t = await makeTestApp(); });
afterEach(async () => { await t.close(); });
const configure = (more: object = {}) => put(t, '/api/admin/backup', { schedule: 'daily', endpoint: base, region: 'eu', bucket: 'bucket', prefix: 'my/atlas', accessKey: 'key', secretKey: 'topsecret', keep: 2, ...more });

it('signs like the example in the AWS documentation', () => {
  const url = new URL('https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2');
  const h = sign({ endpoint: '', region: 'us-east-1', bucket: '', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, 'GET', url, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', new Date('2013-05-24T00:00:00Z'));
  expect(h.Authorization).toContain('Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
});

it('stores a database that opens, each file once, and only as many copies as wanted', async () => {
  const s = (await configure()).json();
  expect(s).toMatchObject({ hasSecret: true, schedule: 'daily' });
  expect(JSON.stringify([s, t.db.prepare('SELECT * FROM settings').all()])).not.toContain('topsecret');
  expect((await post(t, '/api/admin/backup/test', {})).statusCode).toBe(200);
  expect([...store.keys()]).toEqual([]);
  const f = (await t.asAdmin({ method: 'POST', url: '/api/records/company/exampleco/files?name=a.txt', payload: Buffer.from('hello'), headers: { 'content-type': 'application/octet-stream' } })).json();
  expect(await backupIfDue(t.db)).toBe(true);
  expect(await backupIfDue(t.db)).toBe(false); // not again today
  expect(store.get(`my/atlas/files/${f.id}`)!.toString()).toBe('hello');
  const dir = mkdtempSync(join(tmpdir(), 'atlas-restore-')), [key] = [...store.keys()].filter((k) => k.endsWith('.db.gz'));
  writeFileSync(join(dir, 'x.db'), gunzipSync(store.get(key!)!));
  const copy = new DatabaseSync(join(dir, 'x.db'));
  expect((copy.prepare('SELECT name FROM companies').get() as { name: string }).name).toBe('ExampleCo');
  copy.close(); rmSync(dir, { recursive: true });
  store.delete(`my/atlas/files/${f.id}`);
  for (const at of ['2026-01-01T00-00-00', '2026-01-02T00-00-00']) store.set(`my/atlas/atlas-${at}.db.gz`, Buffer.alloc(1));
  await runBackup(t.db);
  expect(store.has(`my/atlas/files/${f.id}`)).toBe(false); // known to be there already
  const left = [...store.keys()].filter((k) => k.endsWith('.db.gz'));
  expect([left.length, left.some((k) => k.includes('2026-01-01'))]).toEqual([2, false]);
});

it('says what went wrong and tries again an hour later', async () => {
  await configure(); deny = '.db.gz';
  expect((await post(t, '/api/admin/backup/run', {})).json().error.message).toBe('The storage answered 403: Access Denied.');
  expect((await get(t, '/api/admin/backup')).json().runs[0]).toMatchObject({ status: 'error', error: expect.stringContaining('Access Denied') });
  deny = '';
  expect([await backupIfDue(t.db), await backupIfDue(t.db, Date.now() + 3601e3)]).toEqual([false, true]);
  expect((await configure({ endpoint: 'https://elsewhere.example', secretKey: '', schedule: 'off' })).json().hasSecret).toBe(false);
  expect((await configure({ secretKey: '' })).json().error.details.secretKey).toBe('Enter the secret key');
});
