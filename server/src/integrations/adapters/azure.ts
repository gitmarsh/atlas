/* Azure Resource Manager (app registration: Reader on the subscriptions you want documented). */
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { microsoftList } from './paging.js';

async function subscriptions(ctx: ConnectContext) {
  const token = await clientCredentialsToken(ctx, `https://login.microsoftonline.com/${encodeURIComponent(ctx.credentials.tenantId ?? '')}/oauth2/v2.0/token`, { scope: 'https://management.azure.com/.default' });
  const headers = bearer(token);
  return { headers, subs: await microsoftList(ctx.baseUrl, '/subscriptions', headers, { 'api-version': '2022-12-01' }) };
}

const azure: Adapter = {
  async test(ctx) {
    await subscriptions(ctx);
  },
  async pull(ctx, syncKey) {
    const { headers, subs } = await subscriptions(ctx);
    if (syncKey === 'subscriptions') return subs.map((s) => ({ kind: 'subscription', externalId: String(s.id), name: String(s.displayName ?? s.id), data: s }));
    const out: PulledObject[] = [];
    for (const s of subs) {
      // s.id is already "/subscriptions/<guid>".
      for (const vm of await microsoftList(ctx.baseUrl, `${s.id}/providers/Microsoft.Compute/virtualMachines`, headers, { 'api-version': '2024-07-01' })) {
        const resourceGroup = /\/resourceGroups\/([^/]+)/i.exec(String(vm.id))?.[1] ?? '';
        out.push({ kind: 'virtual-machine', externalId: String(vm.id), name: String(vm.name ?? vm.id), data: { subscriptionId: s.subscriptionId ?? s.id, resourceGroup, ...vm } });
      }
    }
    return out;
  },
};
export default azure;
