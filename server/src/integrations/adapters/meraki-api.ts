/* Questions to the Meraki Dashboard API v1 (https://developer.cisco.com/meraki/api-v1/). Read only. */
import { fetchJson, joinUrl, type FetchOptions } from '../http.js';
import { ConnectError, type ConnectContext } from '../types.js';
import type { Row } from './assets.js';
import { bearer } from './oauth.js';
import { collect } from './paging.js';

/** Meraki answers ten questions a second for each organization, whoever asks, and ten more in the first second.
    Atlas takes half and leaves the rest to other tools. */
export const PACE = { perSecond: 5, burst: 10 };
const PAGE = 1000;
/** Meraki wants to know who asks: ApplicationName/1.0 VendorName. */
const WHO = { 'User-Agent': 'Atlas/1.0 Atlas' };

/** `org` is the organization the questions are about: each has its own turn. */
export interface Meraki extends ConnectContext { org?: string }
export const inOrg = (ctx: ConnectContext, id: unknown): Meraki => ({ ...ctx, org: String(id) });
const due = new Map<string, number>();
async function turn(org: string): Promise<void> {
  const gap = 1000 / PACE.perSecond, now = Date.now(), at = Math.max(due.get(org) ?? 0, now - PACE.burst * gap);
  due.set(org, at + gap);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export async function get(ctx: Meraki, path: string, query?: FetchOptions['query'], onHeaders?: FetchOptions['onHeaders']): Promise<unknown> {
  if (ctx.org) await turn(ctx.org);
  return fetchJson(joinUrl(ctx.baseUrl, path), { headers: { ...WHO, ...bearer(ctx.credentials.apiKey ?? '') }, query, onHeaders, timeoutMs: 30_000 }).catch((e: unknown) => {
    if (e instanceof ConnectError && e.status === 403 && /\bIP\b|subnet/i.test(e.message)) throw new ConnectError(`${e.message} Allow the public address of the server Atlas runs on in Meraki, under Organization › Settings, or send Atlas through a proxy that is allowed (ATLAS_PROXY)`, 403);
    throw e;
  });
}
/** The question for the next page. Only the question is taken from the Link header: its host may be another one. */
function following(link: string | null): Record<string, string> | null {
  const query = /<([^>]*)>\s*;\s*rel="?next"?/i.exec(link ?? '')?.[1]?.split('?')[1];
  return query ? Object.fromEntries(new URLSearchParams(query)) : null;
}
export function list(ctx: Meraki, path: string, query: Record<string, string | number> = {}): Promise<Row[]> {
  let next: Record<string, string | number> | null = { perPage: PAGE, ...query };
  return collect(async () => {
    let link: string | null = null;
    const got = await get(ctx, path, next!, (h) => { link = h.get('link'); }), items = Array.isArray(got) ? got : (got as { items?: unknown } | null)?.items;
    // Not an empty list: that would mark everything as gone.
    if (!Array.isArray(items)) throw new ConnectError('Meraki did not answer with a list');
    next = following(link);
    return { rows: items as Row[], more: !!next };
  });
}

/** Does the work on every item, `n` at a time. */
export async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}
