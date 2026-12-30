/* Some providers accept only known addresses. Their hosts are reached through a SOCKS5 proxy (`ssh -D`), never directly. */
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchJson } from '../integrations/http.js';

const asked: string[] = [], seen: { url: string; auth?: string; body: string }[] = [];
let refuse = false;
const site = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    seen.push({ url: `${req.headers.host}${req.url}`, auth: req.headers.authorization, body });
    if (req.url === '/moved') return res.writeHead(302, { Location: '/here' }).end();
    if (req.url === '/away') return res.writeHead(302, { Location: 'http://n1.example-provider.test/here' }).end();
    if (req.url === '/no') return res.writeHead(403, { 'Content-Type': 'application/json' }).end('{"errors":["not from here"]}');
    if (req.url === '/empty') return res.writeHead(204).end();
    res.end(JSON.stringify({ ok: true, text: 'ä'.repeat(100_000) }));
  });
});
/** A SOCKS5 server that knows names no DNS knows, and leads all of them to the site above. */
const socks = net.createServer((c) => {
  c.on('error', () => {});
  c.once('data', () => {
    c.write(Buffer.from([5, 0]));
    c.once('data', (b) => {
      asked.push(`${b.subarray(5, 5 + b[4]!).toString()}:${b.readUInt16BE(5 + b[4]!)}`);
      if (refuse) return c.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]));
      const out = net.connect((site.address() as AddressInfo).port, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(out).pipe(c); });
      out.on('error', () => c.destroy());
    });
  });
});
const listen = (s: net.Server) => new Promise<void>((r) => { s.listen(0, '127.0.0.1', () => r()); });
const use = (hosts?: string) => { vi.stubEnv('ATLAS_PROXY', `socks5://127.0.0.1:${(socks.address() as AddressInfo).port}`); if (hosts !== undefined) vi.stubEnv('ATLAS_PROXY_HOSTS', hosts); };

beforeAll(async () => { await listen(site); await listen(socks); });
afterAll(() => { site.close(); socks.close(); });
afterEach(() => { vi.unstubAllEnvs(); asked.length = 0; seen.length = 0; refuse = false; });

describe('integrations behind a proxy', () => {
  it('reaches a listed host and its subdomains through the proxy, which also looks up the name', async () => {
    use('other.test, example-provider.test');
    expect(await fetchJson('http://api.example-provider.test/x', { headers: { Authorization: 'Bearer k' }, query: { perPage: 5 } })).toMatchObject({ ok: true, text: 'ä'.repeat(100_000) });
    expect(asked).toEqual(['api.example-provider.test:80']);
    expect(seen).toEqual([{ url: 'api.example-provider.test/x?perPage=5', auth: 'Bearer k', body: '' }]);
  });
  it('sends a body, and reads an empty answer and an error as usual', async () => {
    use('example-provider.test');
    await fetchJson('http://example-provider.test/x', { body: { name: 'ü' } });
    expect(seen[0]!.body).toBe('{"name":"ü"}');
    expect(await fetchJson('http://example-provider.test/empty')).toBeNull();
    await expect(fetchJson('http://example-provider.test/no')).rejects.toMatchObject({ status: 403, message: 'Provider answered 403: not from here' });
  });
  it('leaves every other host alone, also one that only ends alike', async () => {
    use('example-provider.test');
    expect(await fetchJson(`http://127.0.0.1:${(site.address() as AddressInfo).port}/x`)).toMatchObject({ ok: true });
    await expect(fetchJson('http://notexample-provider.test/x', { method: 'POST' })).rejects.toThrow('Could not reach');
    expect(asked).toEqual([]);
  });
  it('takes every integration without a list', async () => {
    use();
    await fetchJson('http://anything.test/x');
    expect(asked).toEqual(['anything.test:80']);
  });
  it('follows a redirect, and gives the key to no other host', async () => {
    use('example-provider.test');
    await fetchJson('http://api.example-provider.test/moved', { headers: { Authorization: 'Bearer k' } });
    await fetchJson('http://api.example-provider.test/away', { headers: { Authorization: 'Bearer k' } });
    expect(seen.map((s) => [s.url, s.auth])).toEqual([['api.example-provider.test/moved', 'Bearer k'], ['api.example-provider.test/here', 'Bearer k'], ['api.example-provider.test/away', 'Bearer k'], ['n1.example-provider.test/here', undefined]]);
  });
  it('never goes around a proxy that is down or refuses, and names it', async () => {
    use('127.0.0.1');
    const direct = `http://127.0.0.1:${(site.address() as AddressInfo).port}/x`;
    refuse = true;
    await expect(fetchJson(direct, { method: 'POST' })).rejects.toThrow(/^Could not reach 127\.0\.0\.1:\d+: the proxy 127\.0\.0\.1:\d+ could not connect/);
    vi.stubEnv('ATLAS_PROXY', 'socks5://127.0.0.1:1');
    await expect(fetchJson(direct, { method: 'POST' })).rejects.toThrow(/the proxy 127\.0\.0\.1:1 cannot be reached \(ECONNREFUSED\)/);
    vi.stubEnv('ATLAS_PROXY', 'http://127.0.0.1:1');
    await expect(fetchJson(direct, { method: 'POST' })).rejects.toThrow('ATLAS_PROXY must look like socks5://127.0.0.1:1080');
    expect(seen).toEqual([]);
  });
});
