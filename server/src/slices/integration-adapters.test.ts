/* The eight provider adapters against a stubbed fetch: hosts, auth, paging and what gets stored. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADAPTERS } from '../integrations/adapters/index.js';
import { PROVIDERS } from '../integrations/providers.js';

interface Call { url: URL; method: string; headers: Record<string, string>; body: string }

function stub(answer: (c: Call) => unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: URL | string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const call = { url: new URL(String(input)), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? '' };
    calls.push(call);
    const body = answer(call);
    return new Response(JSON.stringify(body ?? { message: 'not found' }), { status: body === undefined ? 404 : 200 });
  });
  return calls;
}
const ctx = (code: string, credentials: Record<string, string>, baseUrl?: string) => ({ provider: code, baseUrl: baseUrl ?? PROVIDERS.find((p) => p.code === code)!.baseUrl, config: {}, credentials });
const pull = async (c: ReturnType<typeof ctx>, key: string) => (await ADAPTERS[c.provider]!.pull(c, key)).map((o) => [o.kind, o.externalId, o.name]);
const app = (id: string) => ({ clientId: id, clientSecret: 's' });

afterEach(() => vi.unstubAllGlobals());

describe('integration adapters', () => {
  it('sends credentials to the vendors own hosts only', () => {
    expect(Object.fromEntries(PROVIDERS.map((p) => [p.code, new URL(p.baseUrl).host]))).toEqual({
      'datto-bcdr': 'api.datto.com', 'slide-bcdr': 'api.slide.tech', meraki: 'api.meraki.com', 'microsoft-365': 'graph.microsoft.com',
      azure: 'management.azure.com', ninjaone: 'app.ninjarmm.com', pax8: 'api.pax8.com', bitwarden: 'api.bitwarden.com',
    });
  });

  it('Datto: Basic auth, pages of devices, then assets per device', async () => {
    const calls = stub(({ url }) => {
      if (url.pathname === '/v1/bcdr/device') return { pagination: { totalPages: 2 }, items: [{ serialNumber: `S${url.searchParams.get('_page')}`, name: 'Siris' }] };
      return [{ name: 'DC01', volume: 'v1', lastSnapshot: 1 }];
    });
    const c = ctx('datto-bcdr', { publicKey: 'pub', secretKey: 'sec' });
    expect(await pull(c, 'appliances')).toEqual([['appliance', 'S1', 'Siris'], ['appliance', 'S2', 'Siris']]);
    expect(await pull(c, 'agents')).toEqual([['protected-agent', 'S1/v1', 'DC01'], ['protected-agent', 'S2/v1', 'DC01']]);
    expect(calls[0]!.headers.Authorization).toBe(`Basic ${Buffer.from('pub:sec').toString('base64')}`);
  });

  it('Slide: follows next_offset and drops agent passphrases', async () => {
    stub(({ url }) => {
      if (url.pathname !== '/v1/agent') return undefined;
      return url.searchParams.get('offset') === '0'
        ? { data: [{ agent_id: 'a1', display_name: '', hostname: 'srv1', passphrases: [{ passphrase: 'hunter2' }] }], pagination: { next_offset: 50 } }
        : { data: [{ agent_id: 'a2', display_name: 'File server' }], pagination: {} };
    });
    const got = await ADAPTERS['slide-bcdr']!.pull(ctx('slide-bcdr', { apiKey: 'k' }), 'protected');
    expect(got.map((o) => o.name)).toEqual(['srv1', 'File server']);
    expect(JSON.stringify(got)).not.toContain('hunter2');
  });

  it('Pax8: JSON token request with an audience, zero-based pages', async () => {
    const calls = stub(({ url }) => (url.pathname === '/v1/token' ? { access_token: 't' } : { content: [{ id: `c${url.searchParams.get('page')}`, name: 'Acme' }], page: { totalPages: 2 } }));
    expect(await pull(ctx('pax8', app('pax')), 'companies')).toEqual([['company', 'c0', 'Acme'], ['company', 'c1', 'Acme']]);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ audience: 'https://api.pax8.com', grant_type: 'client_credentials' });
    expect(calls.filter((c) => c.url.pathname === '/v1/token')).toHaveLength(1);
  });

  it('NinjaOne: read-only scope and the software report', async () => {
    const calls = stub(({ url }) => (url.pathname === '/ws/oauth/token' ? { access_token: 't' } : url.pathname === '/v2/queries/software' ? { cursor: { name: 'x' }, results: [{ deviceId: 7, name: 'Chrome', version: '1' }] } : undefined));
    expect(await pull(ctx('ninjaone', app('ninja')), 'software')).toEqual([['software', '7:Chrome:1', 'Chrome']]);
    expect(new URLSearchParams(calls[0]!.body).get('scope')).toBe('monitoring');
  });

  it('Bitwarden: identity host for cloud and self-hosted, continuation tokens', async () => {
    const calls = stub(({ url }) => {
      if (url.pathname.endsWith('/connect/token')) return { access_token: 't' };
      return url.searchParams.get('continuationToken') ? { data: [{ id: 'm2', email: 'b@x.io' }] } : { data: [{ id: 'm1', name: 'Ann' }], continuationToken: 'n' };
    });
    expect(await pull(ctx('bitwarden', app('organization.1')), 'members')).toEqual([['member', 'm1', 'Ann'], ['member', 'm2', 'b@x.io']]);
    expect(calls[0]!.url.href).toBe('https://identity.bitwarden.com/connect/token');
    await ADAPTERS.bitwarden!.test(ctx('bitwarden', app('organization.2'), 'https://vault.lan/api')).catch(() => {});
    expect(calls.some((c) => c.url.href === 'https://vault.lan/identity/connect/token')).toBe(true);
  });

  it('Azure: lists VMs per subscription, follows nextLink, refuses one on another host', async () => {
    let next: string | undefined = 'https://management.azure.com/page2';
    const calls = stub(({ url }) => {
      if (url.host === 'login.microsoftonline.com') return { access_token: 't' };
      if (url.pathname === '/subscriptions') return { value: [{ id: '/subscriptions/s1', displayName: 'Prod' }] };
      if (url.pathname === '/page2') return { value: [{ id: '/subscriptions/s1/resourceGroups/rg/x/vm2', name: 'vm2' }] };
      return { value: [{ id: '/subscriptions/s1/resourceGroups/rg/x/vm1', name: 'vm1' }], nextLink: next };
    });
    const c = ctx('azure', { ...app('az'), tenantId: 't1' });
    expect((await pull(c, 'vms')).map((r) => r[2])).toEqual(['vm1', 'vm2']);
    expect(calls.some((x) => x.url.pathname === '/subscriptions/s1/providers/Microsoft.Compute/virtualMachines')).toBe(true);
    next = 'https://evil.example/page2';
    await expect(pull(c, 'vms')).rejects.toThrow('another host');
    expect(calls.some((x) => x.url.host === 'evil.example')).toBe(false);
  });

  it('Microsoft 365: one app registration never shares a token between tenants', async () => {
    const calls = stub(({ url }) => (url.host === 'login.microsoftonline.com' ? { access_token: `token-${url.pathname.split('/')[1]}` } : { value: [] }));
    for (const tenantId of ['one', 'two']) await ADAPTERS['microsoft-365']!.test(ctx('microsoft-365', { ...app('shared'), tenantId }));
    expect(calls.filter((c) => c.url.host === 'graph.microsoft.com').map((c) => c.headers.Authorization)).toEqual(['Bearer token-one', 'Bearer token-two']);
  });

  it('stops when a provider keeps sending the same page', async () => {
    stub(({ url }) => (url.pathname === '/v1/device' ? { data: [{ device_id: 'd1' }], pagination: { next_offset: 0 } } : undefined));
    await expect(pull(ctx('slide-bcdr', { apiKey: 'k' }), 'appliances')).rejects.toThrow('same page twice');
  });
});
