/* Microsoft Graph with OAuth2 client credentials (app registration: User.Read.All, Organization.Read.All). */
import { clientCredentialsToken, getJson } from './oauth.js';
import { joinUrl } from '../http.js';
import type { Adapter, PulledObject, SyncContext, ConnectContext } from '../types.js';

async function token(ctx: ConnectContext) {
  return clientCredentialsToken(ctx, `https://login.microsoftonline.com/${ctx.credentials.tenantId}/oauth2/v2.0/token`, 'https://graph.microsoft.com/.default');
}
const pick = (items: Record<string, unknown>[]) => items.map((i) => ({ kind: 'user', externalId: String(i.id), name: String(i.displayName ?? i.userPrincipalName ?? i.id), data: i }));

const m365: Adapter = {
  async test(ctx) {
    await getJson(joinUrl(ctx.baseUrl, '/organization'), await token(ctx), { $select: 'id,displayName' });
  },
  async pull(ctx: SyncContext, syncKey) {
    if (syncKey === 'organization') {
      const orgs = ((await getJson(joinUrl(ctx.baseUrl, '/organization'), await token(ctx), { $select: 'id,displayName' })) as { value?: Record<string, unknown>[] }).value ?? [];
      return orgs.map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.displayName ?? o.id), data: o }));
    }
    if (syncKey === 'users') {
      const res = ((await getJson(joinUrl(ctx.baseUrl, '/users'), await token(ctx), { $select: 'id,displayName,userPrincipalName,mail,assignedLicenses,accountEnabled', $top: '999', '$count': 'true' })) as { value?: Record<string,unknown>[] }).value ?? [];
      const users = pick(res);
      const licenses = new Map<string, { count: number }>();
      for (const u of res) for (const l of (u.assignedLicenses as { skuId: string }[] ?? [])) licenses.set(l.skuId, { count: (licenses.get(l.skuId)?.count ?? 0) + 1 });
      return [...users, ...[...licenses].map(([skuId, { count }]) => ({ kind: 'license', externalId: skuId, name: skuId, data: { skuId, assigned: count } }))];
    }
    if (syncKey === 'mailboxes') {
      const res = ((await getJson(joinUrl(ctx.baseUrl, '/users'), await token(ctx), { $select: 'id,displayName,mail', $top: '999' })) as { value?: Record<string, unknown>[] }).value ?? [];
      return res.filter((u) => u.mail).map((u) => ({ kind: 'mailbox', externalId: String(u.id), name: String(u.mail), data: u }) as PulledObject);
    }
    return [];
  },
};
export default m365;
