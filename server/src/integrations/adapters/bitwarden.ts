/* Bitwarden Public API (organization API key = client id + secret). Item names are encrypted by
   Bitwarden client keys, so pulled items carry the cipher strings as returned; config.orgId is required. */
import { clientCredentialsToken, bearer } from './oauth.js';
import { fetchJson, joinUrl } from '../http.js';
import { ConnectError } from '../types.js';
import type { Adapter, ConnectContext, SyncContext } from '../types.js';

async function token(ctx: ConnectContext) {
  return clientCredentialsToken(ctx, joinUrl(ctx.baseUrl, '/identity/connect/token'), 'api.organization');
}

const bitwarden: Adapter = {
  async test(ctx) {
    if (!ctx.config.orgId) throw new ConnectError('Set the Bitwarden organization id (config.orgId) first');
    await fetchJson(joinUrl(ctx.baseUrl, `/public/orgs/${ctx.config.orgId}/collections`), { headers: bearer(await token(ctx)) });
  },
  async pull(ctx: SyncContext, syncKey) {
    const headers = bearer(await token(ctx));
    const org = String(ctx.config.orgId);
    if (syncKey === 'collections') return (((await fetchJson(joinUrl(ctx.baseUrl, `/public/orgs/${org}/collections`), { headers })) as { data?: Record<string, unknown>[] }).data ?? []).map((c) => ({ kind: 'collection', externalId: String(c.id), name: String(c.name ?? c.id), data: c }));
    if (syncKey === 'items') return (((await fetchJson(joinUrl(ctx.baseUrl, `/public/orgs/${org}/items`), { headers })) as { data?: Record<string, unknown>[] }).data ?? []).map((i) => ({ kind: 'item', externalId: String(i.id), name: String((i.name as string | undefined) ?? i.id), data: i }));
    return [];
  },
};
export default bitwarden;
