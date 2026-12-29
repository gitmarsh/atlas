/* Azure Resource Manager (app registration: Reader on the subscriptions you want documented). */
import { clientCredentialsToken } from './oauth.js';
import { fetchJson, joinUrl } from '../http.js';
import type { Adapter } from '../types.js';

const API = '2020-01-01';
const token = (ctx: Parameters<typeof clientCredentialsToken>[0]) =>
  clientCredentialsToken(ctx, `https://login.microsoftonline.com/${ctx.credentials.tenantId}/oauth2/v2.0/token`, 'https://management.azure.com/.default');

const azure: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/subscriptions'), { headers: { Authorization: `Bearer ${await token(ctx)}` }, query: { 'api-version': API } });
  },
  async pull(ctx, syncKey) {
    const headers = { Authorization: `Bearer ${await token(ctx)}` };
    const subs = ((await fetchJson(joinUrl(ctx.baseUrl, '/subscriptions'), { headers, query: { 'api-version': API } })) as { value?: Record<string, unknown>[] }).value ?? [];
    if (syncKey === 'subscriptions') return subs.map((s) => ({ kind: 'subscription', externalId: String(s.id), name: String(s.displayName ?? s.id), data: s }));
    const out = [];
    for (const s of subs) {
      const res = (await fetchJson(joinUrl(ctx.baseUrl, `${s.id}/virtualMachines`), { headers, query: { 'api-version': '2022-03-01' } })) as { value?: Record<string, unknown>[] };
      for (const vm of res.value ?? []) {
        const resourceGroup = String(vm.id).split('/resourceGroups/')[1]?.split('/')[0] ?? '';
        out.push({ kind: 'virtual-machine', externalId: String(vm.id), name: String(vm.name ?? vm.id), data: { subscriptionId: s.id, resourceGroup, location: vm.location, vmId: (vm.properties as { vmId?: string } | undefined)?.vmId, ...vm } });
      }
    }
    return out;
  },
};
export default azure;
