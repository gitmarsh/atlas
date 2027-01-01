/* One signed-in request to the NinjaOne Public API 2.0. Reading asks for the `monitoring` scope only, so a read-only API
   app keeps working; writing asks for `management` too. */
import { fetchJson, joinUrl, rows } from '../http.js';
import { ConnectError, type ConnectContext } from '../types.js';
import { bearer, clientCredentialsToken, forgetToken } from './oauth.js';
import { collect } from './paging.js';

const PAGE = 1000;
const TIMEOUT_MS = 60_000;
const WRITE = 'monitoring management', tokenUrl = (ctx: ConnectContext) => joinUrl(ctx.baseUrl, '/ws/oauth/token');

async function call(ctx: ConnectContext, scope: string, path: string, opts: { query?: Record<string, string | number | undefined>; method?: 'POST' | 'PATCH'; body?: unknown }): Promise<unknown> {
  const url = tokenUrl(ctx), params = { scope };
  const go = async () => {
    const token = await clientCredentialsToken(ctx, url, params).catch((e: ConnectError) => {
      if (e.status === 404 || /client app not exist/i.test(e.message)) throw new ConnectError(`NinjaOne does not know this client ID at ${new URL(ctx.baseUrl).host}. Check the ID, and that the address is your NinjaOne region`);
      if (e.status === 400 || e.status === 401) {
        if (scope !== 'monitoring') throw new ConnectError('NinjaOne does not let this API app write. Give it the "Management" scope in NinjaOne, or set Documentation to “From NinjaOne to Atlas”');
        throw new ConnectError(`NinjaOne refused the login (${e.message}). The API app needs the "Client Credentials" grant and the "Monitoring" scope`);
      }
      throw e;
    });
    return await fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(token), timeoutMs: TIMEOUT_MS, ...opts });
  };
  return go().catch((e: ConnectError) => {
    if (e.status !== 401) throw e;
    forgetToken(ctx, url, params); // revoked before it expired
    return go();
  });
}
export const get = (ctx: ConnectContext, path: string, query: Record<string, string | number | undefined> = {}) => call(ctx, 'monitoring', path, { query });
export const write = (ctx: ConnectContext, method: 'POST' | 'PATCH', path: string, body?: unknown) => call(ctx, WRITE, path, { method, body });
/** Whether this API app has the scope for writing. Nothing is written to find out. */
export const mayWrite = (ctx: ConnectContext): Promise<boolean> => clientCredentialsToken(ctx, tokenUrl(ctx), { scope: WRITE }).then(() => true, (e: ConnectError) => { if (e.status === 400 || e.status === 401) return false; throw e; });

/** The same as a person who signed in (ninjaone-user.ts), for what programs are not shown. */
export async function asUser(ctx: ConnectContext, token: (fresh?: boolean) => Promise<string>, path: string, opts: { query?: Record<string, string | number | undefined>; method?: 'POST' | 'PATCH'; body?: unknown } = {}): Promise<unknown> {
  const go = async (fresh: boolean) => fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(await token(fresh)), timeoutMs: TIMEOUT_MS, ...opts });
  return go(false).catch((e: ConnectError) => { if (e.status !== 401) throw e; return go(true); });
}
/** Organizations, locations and devices page by the last id seen. How many rows NinjaOne gives at most is not said, so a short
    page may just be a smaller one: only an empty page is the end. */
export async function list(ctx: ConnectContext, path: string, size = PAGE) {
  let after: number | undefined;
  return await collect(async () => {
    const got = rows(await get(ctx, path, { pageSize: size, after }));
    after = got.length ? Number(got[got.length - 1]!.id) : undefined;
    return { rows: got, more: got.length > 0 };
  });
}
/** Reports page through a named server-side cursor, 1000 rows at a time unless `query.pageSize` says otherwise. */
export async function report(ctx: ConnectContext, path: string, query: Record<string, string | number> = {}, ask: typeof get = get) {
  let cursor: string | undefined;
  return await collect(async () => {
    const res = await ask(ctx, path, { pageSize: PAGE, ...query, cursor });
    cursor = (res as { cursor?: { name?: string } } | null)?.cursor?.name;
    const got = rows(res, 'results');
    return { rows: got, more: !!cursor && got.length > 0 };
  });
}
