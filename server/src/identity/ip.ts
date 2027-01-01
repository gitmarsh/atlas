/* IP access control: Admin > Security decides which addresses may use Atlas. Health checks and share links stay open.

   Behind a reverse proxy every request seems to come from the proxy, so ATLAS_TRUST_PROXY has to name the proxy's
   address; only then is its X-Forwarded-For believed. If a mistake locks everyone out, start the server once with
   ATLAS_IP_CONTROL=off and correct the list. */
import { BlockList, isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';
import type { DB } from '../db.js';
import { ApiError } from '../http.js';
import { getSettings } from './shared.js';

interface IpSettings { ipControl?: boolean; ips?: { ip: string }[] }
const plain = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, '');

/** Adds "10.0.0.0/8", "10.0.0.5" or an IPv6 equivalent. False when the text is neither. */
function add(list: BlockList, text: string): boolean {
  const [ip = '', bits, extra] = text.trim().split('/'), v = isIP(ip), family = v === 6 ? 'ipv6' : 'ipv4';
  if (!v || extra !== undefined) return false;
  if (bits === undefined) { list.addAddress(ip, family); return true; }
  if (!/^\d{1,3}$/.test(bits) || Number(bits) > (v === 6 ? 128 : 32)) return false;
  list.addSubnet(ip, Number(bits), family);
  return true;
}
export function validIp(text: string): boolean {
  return add(new BlockList(), text);
}
export function ipListed(ip: string, entries: { ip: string }[]): boolean {
  const list = new BlockList(), from = plain(ip), v = isIP(from);
  for (const e of entries) add(list, e.ip);
  return v !== 0 && list.check(from, v === 6 ? 'ipv6' : 'ipv4');
}

export async function requireAllowedIp(db: DB, req: FastifyRequest, path: string): Promise<void> {
  if (path === '/api/health' || path.startsWith('/api/public/') || process.env.ATLAS_IP_CONTROL === 'off') return;
  const s = await getSettings<IpSettings>(db, 'security');
  if (s?.ipControl && !ipListed(req.ip, s.ips ?? [])) throw new ApiError(403, 'ip_not_allowed', `Atlas cannot be used from your address (${plain(req.ip)})`);
}

/** Refuses a change that would shut out the person making it, or that cannot work behind an undeclared proxy. */
export function checkIpSettings(req: FastifyRequest, s: IpSettings): void {
  const bad = (s.ips ?? []).find((e) => !validIp(e.ip));
  if (bad) throw ApiError.badRequest('Validation failed', { ips: `“${bad.ip}” is not an IP address or range` });
  if (!s.ipControl) return;
  if (req.headers['x-forwarded-for'] && !process.env.ATLAS_TRUST_PROXY) throw ApiError.badRequest('Validation failed', { ipControl: 'Atlas runs behind a proxy and sees only the proxy’s address. Set ATLAS_TRUST_PROXY on the server first' });
  if (!ipListed(req.ip, s.ips ?? [])) throw ApiError.badRequest('Validation failed', { ipControl: `Your own address (${plain(req.ip)}) is not on the list, so this would lock you out` });
}
