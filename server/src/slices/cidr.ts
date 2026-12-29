/* IPv4 CIDR arithmetic for IPAM (slice C). Pure functions, no database. */

export interface CidrInfo {
  /** Network address as an unsigned 32-bit integer. */
  network: number;
  bits: number;
  /** Total addresses in the block. */
  total: number;
  /** Addresses usable for hosts: total minus network and broadcast (RFC 3021: /31 has 2, /32 has 1). */
  usable: number;
  mask: string;
  wildcard: string;
}

function netmask(bits: number): number {
  return bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
}

export function ipAddress(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function parseIp(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1, 5).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

/** Parses "a.b.c.d/n"; returns null when malformed. Host bits are allowed and masked off. */
export function parseCidr(cidr: string): CidrInfo | null {
  const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})\s*\/\s*(\d{1,2})\s*$/.exec(String(cidr ?? ''));
  if (!m) return null;
  const bits = Number(m[2]);
  if (bits > 32) return null;
  const ip = parseIp(m[1]!);
  if (ip === null) return null;
  const mask = netmask(bits);
  const network = (ip & mask) >>> 0;
  const total = 2 ** (32 - bits);
  const usable = bits >= 31 ? total : total - 2;
  return { network, bits, total, usable, mask: ipAddress(mask), wildcard: ipAddress((~mask) >>> 0) };
}

function maskNumber(info: CidrInfo): number {
  return netmask(info.bits);
}

/** True when `inner` lies entirely inside `outer`. */
export function contains(outer: CidrInfo, inner: CidrInfo): boolean {
  if (inner.bits < outer.bits) return false;
  return ((inner.network & maskNumber(outer)) >>> 0) === outer.network;
}

/** Percent of usable addresses in use, rounded to a whole number (0 when the block has no usable addresses). */
export function utilization(assigned: number, usable: number): number {
  return usable > 0 ? Math.min(100, Math.round((Math.min(assigned, usable) / usable) * 100)) : 0;
}

/** The first address after `assigned` sequential allocations; null when the block is exhausted. */
export function firstFree(info: CidrInfo, assigned: number): string | null {
  if (assigned >= info.usable) return null;
  const firstUsable = info.bits >= 31 ? info.network : info.network + 1;
  return ipAddress(firstUsable + assigned);
}
