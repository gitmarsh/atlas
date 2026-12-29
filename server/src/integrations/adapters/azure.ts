/* Azure Resource Manager (app registration: Reader on the subscriptions you want documented). */
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext, PulledObject } from '../types.js';
import { fact, facts, finish, LAYOUTS, optional, source, text, type Row } from './assets.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { microsoftList } from './paging.js';

async function subscriptions(ctx: ConnectContext) {
  const token = await clientCredentialsToken(ctx, `https://login.microsoftonline.com/${encodeURIComponent(ctx.credentials.tenantId ?? '')}/oauth2/v2.0/token`, { scope: 'https://management.azure.com/.default' });
  const headers = bearer(token);
  return { headers, subs: await microsoftList(ctx.baseUrl, '/subscriptions', headers, { 'api-version': '2022-12-01' }) };
}

const A = 'Azure';
const azure: Adapter = {
  /** Subscriptions become cloud accounts, their virtual machines virtual machines. */
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], extra = optional(notes), { headers, subs } = await subscriptions(ctx), devices: Device[] = [], low = (v: unknown) => text(v).toLowerCase();
    for (const s of subs as Row[]) {
      const sub = text(s.subscriptionId) || text(s.id), of = (path: string, version: string) => microsoftList(ctx.baseUrl, `${s.id}/providers/${path}`, headers, { 'api-version': version });
      devices.push({ id: `subscription:${sub}`, sourceId: sub, name: text(s.displayName) || sub, layout: LAYOUTS.cloud, serial: '', names: [], importable: true,
        facts: [...facts('', { Provider: 'Microsoft Azure', 'Account / Tenant ID': sub, 'Account Name': text(s.displayName) }), ...facts(A, { 'Entra tenant': text(s.tenantId), 'Subscription state': text(s.state) })] });
      const vms = (await of('Microsoft.Compute/virtualMachines', '2024-07-01')) as Row[];
      if (!vms.length) continue;
      const publicIps = new Map((await extra('public addresses', () => of('Microsoft.Network/publicIPAddresses', '2024-05-01'), [])).map((p) => [low(p.id), text((p as Row).properties?.ipAddress)]));
      const nics = new Map((await extra('network interfaces', () => of('Microsoft.Network/networkInterfaces', '2024-05-01'), [])).map((n) => [low(n.id), ((n as Row).properties?.ipConfigurations ?? []) as Row[]]));
      for (const vm of vms) {
        const p = (vm.properties ?? {}) as Row, disk = p.storageProfile?.osDisk as Row | undefined, image = p.storageProfile?.imageReference as Row | undefined, configs = ((p.networkProfile?.networkInterfaces ?? []) as Row[]).flatMap((n) => nics.get(low(n.id)) ?? []);
        devices.push({ id: String(vm.id).toLowerCase(), sourceId: sub, name: text(vm.name), layout: LAYOUTS.vm, serial: '', names: [text(p.osProfile?.computerName)], importable: true,
          facts: [
            fact('', 'Host Server', 'Microsoft Azure'), fact('', 'Operating System', [text(image?.offer), text(image?.sku)].filter(Boolean).join(' ') || text(disk?.osType)), fact('', 'Storage', disk?.diskSizeGB ? `${disk.diskSizeGB} GB` : ''),
            fact('', 'IP Address', configs.map((c) => text(c.properties?.privateIPAddress)).filter(Boolean).join(', '), { volatile: true }), fact('Network', 'Public IP', configs.map((c) => publicIps.get(low(c.properties?.publicIPAddress?.id)) ?? '').filter(Boolean).join(', '), { volatile: true }),
            ...facts(A, { 'Azure size': text(p.hardwareProfile?.vmSize), 'Azure region': text(vm.location), 'Resource group': /\/resourceGroups\/([^/]+)/i.exec(String(vm.id))?.[1] ?? '', Subscription: text(s.displayName), 'Computer name': text(p.osProfile?.computerName) }),
          ] });
      }
    }
    return finish(db, row, A, (subs as Row[]).map((s) => source(text(s.subscriptionId) || s.id, s.displayName)), devices, notes);
  },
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
