/* Some providers accept only known addresses (Meraki: "Login IP ranges"). Integrations can go out through a SOCKS5
   proxy, for example `ssh -N -D 127.0.0.1:1080 user@server`: ATLAS_PROXY names it, ATLAS_PROXY_HOSTS the hosts it is for
   (with their subdomains; without a list, all integrations). A proxy that is down is an error: Atlas never goes around it. */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';

interface Request { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }

const REDIRECTS = 5;

/** The proxy for this address, or null for the direct way. */
function proxyFor(target: URL): URL | null {
  const at = process.env.ATLAS_PROXY?.trim();
  if (!at) return null;
  const hosts = (process.env.ATLAS_PROXY_HOSTS ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (hosts.length && !hosts.some((h) => target.hostname === h || target.hostname.endsWith(`.${h}`))) return null;
  const proxy = URL.canParse(at) ? new URL(at) : null;
  if (!proxy?.hostname || !/^socks5h?:$/.test(proxy.protocol)) throw new Error('ATLAS_PROXY must look like socks5://127.0.0.1:1080');
  return proxy;
}

/** A connection to host:port through the proxy (RFC 1928, no sign-in). The proxy looks up the name. */
async function connect(proxy: URL, host: string, port: number, signal: AbortSignal): Promise<net.Socket> {
  const name = `the proxy ${proxy.hostname}:${proxy.port || 1080}`, socket = net.connect(Number(proxy.port || 1080), proxy.hostname);
  const closed = () => socket.destroy(new Error('it closed the connection'));
  const take = async (n: number): Promise<Buffer> => {
    for (;;) {
      const got = socket.read(n) as Buffer | null;
      if (got) return got;
      await once(socket, 'readable', { signal });
    }
  };
  try {
    await once(socket, 'connect', { signal }).catch((e: NodeJS.ErrnoException) => { throw new Error(`${name} cannot be reached (${e.code ?? e.message})`); });
    socket.once('end', closed);
    socket.write(Buffer.from([5, 1, 0]));
    if ((await take(2))[1] !== 0) throw new Error(`${name} asks for a sign-in, which Atlas does not support`);
    const to = Buffer.from(host);
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, to.length]), to, Buffer.from([port >> 8, port & 255])]));
    const [, answer, , kind] = await take(4);
    if (answer !== 0) throw new Error(`${name} could not connect (code ${answer})`);
    await take((kind === 1 ? 4 : kind === 4 ? 16 : (await take(1))[0]!) + 2);
    socket.off('end', closed);
    return socket;
  } catch (e) {
    socket.on('error', () => {}).destroy();
    const message = (e as Error).message;
    throw message.startsWith(name) ? e : new Error(`${name} failed (${message})`);
  }
}

/** Meraki sends its clients on to another of its hosts and expects them to show the key there too. These are all it has. */
const MERAKI = /(^|\.)(meraki\.(com|ca|cn|in)|gov-meraki\.com)$/;
const ofMeraki = (u: URL) => u.protocol === 'https:' && u.port === '' && MERAKI.test(u.hostname);
/** May the key follow a redirect? As with fetch(), only within one origin, or between Meraki's own hosts. */
export const keepsKey = (from: URL, to: URL) => from.origin === to.origin || ofMeraki(from) && ofMeraki(to);

/** fetch() for integrations: the same answer, through the proxy where one is set for the host. */
export async function send(target: URL, req: Request, redirects = REDIRECTS): Promise<Response> {
  const proxy = proxyFor(target);
  // fetch() follows redirects itself, but would leave the key behind.
  const res = proxy ? await through(proxy, target, req) : await fetch(target, req.method === 'GET' && ofMeraki(target) ? { ...req, redirect: 'manual' } : req);
  const next = res.headers.get('location');
  if (!next || req.method !== 'GET' || ![301, 302, 303, 307, 308].includes(res.status)) return res;
  if (!redirects) throw new Error('too many redirects');
  const to = new URL(next, target), headers = { ...req.headers };
  if (!keepsKey(target, to)) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'authorization') delete headers[k];
  return await send(to, { ...req, headers }, redirects - 1);
}

async function through(proxy: URL, target: URL, req: Request): Promise<Response> {
  const secure = target.protocol === 'https:', host = target.hostname, socket = await connect(proxy, host, Number(target.port || (secure ? 443 : 80)), req.signal);
  return new Promise<Response>((resolve, reject) => {
    const out = (secure ? https : http).request(target, {
      method: req.method, signal: req.signal, headers: { Host: target.host, 'User-Agent': 'Atlas', ...req.headers, ...(req.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(req.body)) }) },
      createConnection: () => (secure ? tls.connect({ socket, servername: host }) : socket),
    }, (got) => {
      const parts: Buffer[] = [];
      got.on('data', (d: Buffer) => parts.push(d)).on('error', reject).on('end', () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(got.headersDistinct)) for (const one of v ?? []) headers.append(k, one);
        const status = got.statusCode ?? 502;
        resolve(new Response([204, 205, 304].includes(status) ? null : Buffer.concat(parts), { status, headers }));
      });
    });
    out.on('error', reject).end(req.body);
  });
}
