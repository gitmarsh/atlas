/* What a login is on both sides, and who wins when Atlas and Bitwarden differ. No database and no vault in here. */
import { parseOtp } from '../slices/totp.js';

interface Uri { match?: number | null; uri?: string | null }
export interface Item {
  id: string; type: number; name: string; notes?: string | null; reprompt?: number; deletedDate?: string | null;
  organizationId?: string | null; folderId?: string | null; collectionIds?: string[] | null; revisionDate: string;
  login?: { username?: string | null; password?: string | null; totp?: string | null; uris?: Uri[] | null } | null;
}
export interface Fields { name: string; username: string; password: string; url: string; notes: string; otp: string }
export type Key = keyof Fields;
export const KEYS: Key[] = ['name', 'username', 'password', 'url', 'notes', 'otp'];
export const EMPTY: Fields = { name: '', username: '', password: '', url: '', notes: '', otp: '' };

/** The page links to this value, so only web addresses pass; "nas.local" becomes "https://nas.local". */
export function webUrl(raw: string | null | undefined): string {
  const v = (raw ?? '').trim();
  if (/^https?:\/\/\S+$/i.test(v)) return v;
  return /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(v) ? `https://${v}` : '';
}
const urlIndex = (item: Item) => (item.login?.uris ?? []).findIndex((u) => webUrl(u.uri) !== '');

export function fieldsOf(item: Item): Fields {
  const totp = item.login?.totp ?? '';
  return {
    name: item.name || '(no name)', username: item.login?.username ?? '', password: item.login?.password ?? '',
    url: webUrl(item.login?.uris?.[urlIndex(item)]?.uri), notes: item.notes ?? '', otp: parseOtp(totp) ? totp : '',
  };
}
/** Fields that hold something Atlas cannot represent, like a Steam key. They are neither read nor overwritten. */
export const foreign = (item: Item): Key[] => (item.login?.totp && !parseOtp(item.login.totp) ? ['otp'] : []);

/** Puts the changed fields into the item and leaves everything else in it alone. */
export function writeItem(item: Item, out: Partial<Fields>): Item {
  const next = structuredClone(item), login = (next.login ??= {});
  if (out.name !== undefined) next.name = out.name;
  if (out.notes !== undefined) next.notes = out.notes || null;
  if (out.username !== undefined) login.username = out.username || null;
  if (out.password !== undefined) login.password = out.password || null;
  if (out.otp !== undefined) login.totp = out.otp || null;
  if (out.url !== undefined) {
    const uris = (login.uris ??= []), at = urlIndex(next);
    if (at >= 0) { if (out.url) uris[at]!.uri = out.url; else uris.splice(at, 1); } else if (out.url) uris.push({ match: null, uri: out.url });
  }
  return next;
}

const otpKey = (v: string) => { const o = parseOtp(v); return o ? `${o.key.toString('hex')}|${o.digits}|${o.period}|${o.algorithm}` : ''; };
/** Whether two values mean the same: an address with or without https://, a one-time key bare or as otpauth://. */
export function same(k: Key, a: string, b: string): boolean {
  if (a === b) return true;
  if (k === 'password') return false;
  if (k === 'url') return webUrl(a) === webUrl(b);
  if (k === 'otp') return otpKey(a) === otpKey(b);
  return a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();
}
export const differs = (a: Fields, b: Fields) => KEYS.some((k) => !same(k, a[k], b[k]));

export interface Merged {
  /** What Atlas holds from now on. */
  fields: Fields;
  /** What both sides agree on; a field that is still to be sent, or undecided, keeps its old value here. */
  base: Fields;
  /** What Bitwarden has to be told. */
  out: Partial<Fields>;
  /** Changed on both sides, differently. Atlas keeps its value until somebody decides. */
  clash: Key[];
}

/** Compares both sides with what they last agreed on, field by field. */
export function merge(base: Fields, mine: Fields, theirs: Fields, bothWays: boolean, leave: Key[] = []): Merged {
  const m: Merged = { fields: { ...mine }, base: { ...base }, out: {}, clash: [] };
  for (const k of KEYS) {
    if (leave.includes(k)) continue;
    if (same(k, mine[k], theirs[k])) m.base[k] = theirs[k];
    else if (!bothWays) {
      // Bitwarden is right, but a one-time key that only Atlas has is not thrown away.
      m.base[k] = theirs[k];
      if (k !== 'otp' || theirs[k]) m.fields[k] = theirs[k];
    } else if (same(k, mine[k], base[k])) m.fields[k] = m.base[k] = theirs[k];
    else if (same(k, theirs[k], base[k])) m.out[k] = mine[k];
    else m.clash.push(k);
  }
  return m;
}
