/* NinjaOne Public API 2.0 (spec: https://app.ninjarmm.com/apidocs-beta/). Client credentials with the
   read-only `monitoring` scope. config.baseUrl picks the region: app (US), us2, eu, ca, oc .ninjarmm.com. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext } from '../types.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { collect } from './paging.js';

const PAGE = 1000;

async function get(ctx: ConnectContext, path: string, query: Record<string, string | number | undefined>) {
  const token = await clientCredentialsToken(ctx, joinUrl(ctx.baseUrl, '/ws/oauth/token'), { scope: 'monitoring' });
  return fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(token), query });
}
/** Organizations and devices page by the last id seen. */
function list(ctx: ConnectContext, path: string) {
  let after: number | undefined;
  return collect(async () => {
    const got = rows(await get(ctx, path, { pageSize: PAGE, after }));
    after = got.length ? Number(got[got.length - 1]!.id) : undefined;
    return { rows: got, more: got.length === PAGE };
  });
}
/** Reports page through a named server-side cursor. */
function report(ctx: ConnectContext, path: string) {
  let cursor: string | undefined;
  return collect(async () => {
    const res = await get(ctx, path, { pageSize: PAGE, cursor });
    cursor = (res as { cursor?: { name?: string } } | null)?.cursor?.name;
    const got = rows(res, 'results');
    return { rows: got, more: !!cursor && got.length === PAGE };
  });
}

const ninja: Adapter = {
  async test(ctx) {
    await get(ctx, '/v2/organizations', { pageSize: 1 });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'organizations') return (await list(ctx, '/v2/organizations')).map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.name ?? o.id), data: o }));
    if (syncKey === 'devices') return (await list(ctx, '/v2/devices')).map((d) => ({ kind: 'device', externalId: String(d.id), name: String(d.displayName || d.systemName || d.dnsName || d.id), data: d }));
    if (syncKey === 'software') return (await report(ctx, '/v2/queries/software')).map((s) => ({ kind: 'software', externalId: `${s.deviceId}:${s.name}:${s.version ?? ''}`, name: String(s.name), data: s }));
    return [];
  },
};
export default ninja;
