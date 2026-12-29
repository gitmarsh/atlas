import { describe, it, expect } from 'vitest';
import { allocation, contains, ipNumber, parseCidr, utilization } from './cidr.js';

describe('cidr utility', () => {
  it('parses IPv4 blocks and computes mask, wildcard and usable counts', () => {
    const lan = parseCidr('192.168.1.0/24')!;
    expect(lan).toMatchObject({ network: 0xc0a80100, bits: 24, total: 256, usable: 254, mask: '255.255.255.0', wildcard: '0.0.0.255' });
    expect(parseCidr('10.0.0.0/8')!.usable).toBe(16777214);
    expect(parseCidr('192.168.1.0/30')!.usable).toBe(2);
    expect(parseCidr('192.168.1.4/31')!.usable).toBe(2);
    expect(parseCidr('192.168.1.4/32')!.usable).toBe(1);
    expect(parseCidr('0.0.0.0/0')!.usable).toBe(4294967294);
  });

  it('masks host bits and rejects malformed input', () => {
    expect(parseCidr('192.168.1.5/24')!.network).toBe(parseCidr('192.168.1.0/24')!.network);
    for (const bad of ['', '192.168.1.0', '192.168.1.0/33', '300.1.1.0/24', 'fd00::/8', '192.168.1.0/24/1']) expect(parseCidr(bad)).toBeNull();
  });

  it('checks containment', () => {
    const office = parseCidr('192.168.0.0/16')!;
    const lan = parseCidr('192.168.1.0/24')!;
    const dmz = parseCidr('192.168.2.0/24')!;
    const small = parseCidr('192.168.1.128/25')!;
    const outside = parseCidr('10.0.0.0/24')!;
    expect(contains(office, lan)).toBe(true);
    expect(contains(lan, small)).toBe(true);
    expect(contains(lan, dmz)).toBe(false);
    expect(contains(office, outside)).toBe(false);
    expect(contains(lan, office)).toBe(false);
    expect(contains(small, lan)).toBe(false);
  });

  it('computes utilization and the first free address', () => {
    const lan = parseCidr('192.168.1.0/24')!;
    expect(utilization(4, lan.usable)).toBe(2);
    expect(utilization(300, lan.usable)).toBe(100);
    expect(utilization(0, 0)).toBe(0);
    const free = (cidr: string, tracked: number, ...taken: string[]) => {
      const r = allocation(parseCidr(cidr)!, tracked, taken.map((x) => { const [a, b = a] = x.split('-'); return { from: ipNumber(a!)!, to: ipNumber(b!)! }; }));
      return [r.assigned, r.firstFree];
    };
    expect(free('192.168.1.0/24', 0)).toEqual([0, '192.168.1.1']);
    expect(free('192.168.1.0/24', 4)).toEqual([4, '192.168.1.5']);
    expect(free('192.168.1.0/24', 254)).toEqual([254, null]);
    expect(free('192.168.1.4/31', 0)).toEqual([0, '192.168.1.4']);
    expect(free('192.168.1.4/32', 1)).toEqual([1, null]);
    // Listed addresses are skipped, overlapping ranges count once, unlisted ones fill the first gaps.
    expect(free('192.168.1.0/24', 0, '192.168.1.1', '192.168.1.2', '192.168.1.4')).toEqual([3, '192.168.1.3']);
    expect(free('192.168.1.0/24', 2, '192.168.1.1', '192.168.1.3-192.168.1.10', '192.168.1.8-192.168.1.12')).toEqual([13, '192.168.1.14']);
    expect(free('192.168.1.0/24', 0, '192.168.1.0-192.168.1.255')).toEqual([256, null]);
    expect(free('10.0.0.0/8', 0, '10.0.0.0-10.127.255.255')).toEqual([8388608, '10.128.0.0']);
  });
});
