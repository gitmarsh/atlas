/* Bitwarden Public API (https://bitwarden.com/help/public-api/): organization API key, client id
   "organization.<guid>". It manages the organization only: vault items (the passwords) are end-to-end
   encrypted and not available here; reading those needs the Vault Management API (`bw serve`). */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext } from '../types.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { collect } from './paging.js';

/** Cloud: api.bitwarden.com -> identity.bitwarden.com. Self-hosted: https://host/api -> https://host/identity. */
function identityUrl(baseUrl: string): string {
  const u = new URL(baseUrl);
  if (/^api\.bitwarden\.(com|eu)$/.test(u.hostname)) return `https://${u.hostname.replace(/^api/, 'identity')}/connect/token`;
  return joinUrl(baseUrl.replace(/\/api\/?$/, ''), '/identity/connect/token');
}
async function list(ctx: ConnectContext, path: string) {
  const headers = bearer(await clientCredentialsToken(ctx, identityUrl(ctx.baseUrl), { scope: 'api.organization' }));
  let continuationToken: string | undefined;
  return collect(async () => {
    const res = await fetchJson(joinUrl(ctx.baseUrl, path), { headers, query: { continuationToken } });
    continuationToken = (res as { continuationToken?: string | null } | null)?.continuationToken ?? undefined;
    return { rows: rows(res, 'data'), more: !!continuationToken };
  });
}

const bitwarden: Adapter = {
  async test(ctx) {
    await list(ctx, '/public/collections');
  },
  async pull(ctx, syncKey) {
    // Collection names are encrypted too, so the external id (set by directory sync) is the best label there is.
    if (syncKey === 'collections') return (await list(ctx, '/public/collections')).map((c) => ({ kind: 'collection', externalId: String(c.id), name: String(c.externalId || c.id), data: c }));
    if (syncKey === 'members') return (await list(ctx, '/public/members')).map((m) => ({ kind: 'member', externalId: String(m.id), name: String(m.name || m.email || m.id), data: m }));
    return [];
  },
};
export default bitwarden;
