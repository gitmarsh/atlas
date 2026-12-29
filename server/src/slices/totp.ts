/* One-time codes (RFC 6238). Accepts what sites hand out: a Base32 key, or an otpauth:// address from a QR code. */
import { createHmac } from 'node:crypto';

interface Otp { key: Buffer; digits: number; period: number; algorithm: 'sha1' | 'sha256' | 'sha512' }

function base32(text: string): Buffer | null {
  const s = text.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (s.length < 16 || !/^[A-Z2-7]+$/.test(s)) return null;
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const c of s) {
    value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); value &= (1 << bits) - 1; }
  }
  return Buffer.from(out);
}

/** Null when the text is neither a usable key nor a time-based otpauth:// address. */
export function parseOtp(text: string): Otp | null {
  const t = text.trim();
  if (!/^otpauth:/i.test(t)) {
    const key = base32(t);
    return key && { key, digits: 6, period: 30, algorithm: 'sha1' };
  }
  let u: URL;
  try { u = new URL(t); } catch { return null; }
  const key = base32(u.searchParams.get('secret') ?? ''), digits = Number(u.searchParams.get('digits') ?? 6), period = Number(u.searchParams.get('period') ?? 30);
  const algorithm = (u.searchParams.get('algorithm') ?? 'SHA1').toLowerCase().replace('-', '');
  if (!key || u.host.toLowerCase() !== 'totp' || ![6, 7, 8].includes(digits) || !(period >= 10 && period <= 300) || !['sha1', 'sha256', 'sha512'].includes(algorithm)) return null;
  return { key, digits, period, algorithm: algorithm as Otp['algorithm'] };
}

export function otpCode(o: Otp, now = Date.now()): { code: string; expiresIn: number; period: number } {
  const seconds = Math.floor(now / 1000), counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / o.period)));
  const mac = createHmac(o.algorithm, o.key).update(counter).digest(), at = mac[mac.length - 1]! & 15;
  const code = ((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** o.digits).toString().padStart(o.digits, '0');
  return { code, expiresIn: o.period - (seconds % o.period), period: o.period };
}
