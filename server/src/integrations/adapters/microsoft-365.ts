/* Microsoft Graph (app registration, application permissions: User.Read.All, Organization.Read.All). */
import type { Adapter, ConnectContext } from '../types.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { microsoftList } from './paging.js';

async function list(ctx: ConnectContext, path: string, query: Record<string, string> = {}) {
  const token = await clientCredentialsToken(ctx, `https://login.microsoftonline.com/${encodeURIComponent(ctx.credentials.tenantId ?? '')}/oauth2/v2.0/token`, { scope: 'https://graph.microsoft.com/.default' });
  return microsoftList(ctx.baseUrl, path, bearer(token), query);
}

const m365: Adapter = {
  async test(ctx) {
    await list(ctx, '/organization', { $select: 'id,displayName' });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'organization') return (await list(ctx, '/organization', { $select: 'id,displayName,verifiedDomains' })).map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.displayName ?? o.id), data: o }));
    if (syncKey === 'users') {
      const users = await list(ctx, '/users', { $select: 'id,displayName,userPrincipalName,mail,assignedLicenses,accountEnabled', $top: '999' });
      const skus = await list(ctx, '/subscribedSkus');
      return [
        ...users.map((u) => ({ kind: 'user', externalId: String(u.id), name: String(u.displayName ?? u.userPrincipalName ?? u.id), data: u })),
        ...skus.map((s) => ({ kind: 'license', externalId: String(s.skuId), name: String(s.skuPartNumber ?? s.skuId), data: s })),
      ];
    }
    if (syncKey === 'mailboxes') return (await list(ctx, '/users', { $select: 'id,displayName,mail', $top: '999' })).filter((u) => u.mail).map((u) => ({ kind: 'mailbox', externalId: String(u.id), name: String(u.mail), data: u }));
    return [];
  },
};
export default m365;
