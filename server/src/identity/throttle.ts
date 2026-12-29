/* Slows down guessing. Wrong passwords and codes are counted per account and address; an account that is tried from
   many addresses is slowed down as a whole, much later. Kept in memory: a restart forgives, which is fine. */
import { ApiError } from '../http.js';

interface Entry { fails: number; until: number; seen: number }
const FORGET_MS = 3600_000;
const MAX_WAIT_MIN = 15;

export class Throttle {
  private entries = new Map<string, Entry>();
  constructor(private now: () => number = Date.now) {}

  private keys(account: string, ip: string): [string, number][] {
    return [[`${account}|${ip}`, 5], [account, 30]];
  }
  /** Throws 429 while the account has to wait. */
  check(account: string, ip: string): void {
    const now = this.now();
    for (const [key] of this.keys(account, ip)) {
      const wait = (this.entries.get(key)?.until ?? 0) - now;
      if (wait > 0) {
        const min = Math.ceil(wait / 60_000);
        throw new ApiError(429, 'too_many_attempts', `Too many wrong attempts. Try again in ${min} minute${min === 1 ? '' : 's'}`);
      }
    }
  }
  fail(account: string, ip: string): void {
    const now = this.now();
    if (this.entries.size > 10_000) for (const [k, e] of this.entries) if (now - e.seen > FORGET_MS) this.entries.delete(k);
    for (const [key, allowed] of this.keys(account, ip)) {
      let e = this.entries.get(key);
      if (!e || now - e.seen > FORGET_MS) e = { fails: 0, until: 0, seen: now };
      e.fails++; e.seen = now;
      // 1, 2, 4, 8, 15 minutes
      if (e.fails >= allowed) e.until = now + Math.min(MAX_WAIT_MIN, 2 ** (e.fails - allowed)) * 60_000;
      this.entries.set(key, e);
    }
  }
  clear(account: string, ip: string): void {
    for (const [key] of this.keys(account, ip)) this.entries.delete(key);
  }
}
