/* Slide BCDR (Slide Box). Same shape as the Datto adapter: paths are defaults, override in config
   (appliancesPath, systemsPath) against Slide's published API. */
import { fetchJson, joinUrl } from '../http.js';
import type { Adapter, PulledObject, SyncContext } from '../types.js';

function list(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res;
  const r = res as { data?: unknown[]; results?: unknown[] };
  return ((r.data ?? r.results ?? []) as Record<string, unknown>[]).slice();
}

const slide: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v1/appliances'), { headers: { Authorization: `Bearer ${ctx.credentials.apiKey ?? ''}` } });
  },
  async pull(ctx: SyncContext, syncKey) {
    const headers = { Authorization: `Bearer ${ctx.credentials.apiKey ?? ''}` };
    if (syncKey === 'appliances') return list(await fetchJson(joinUrl(ctx.baseUrl, String(ctx.config.appliancesPath ?? '/v1/appliances')), { headers })).map((a) => ({ kind: 'appliance', externalId: String(a.id), name: String(a.name ?? a.id), data: a }));
    if (syncKey === 'protected') return list(await fetchJson(joinUrl(ctx.baseUrl, String(ctx.config.systemsPath ?? '/v1/protected-systems')), { headers })).map((a) => ({ kind: 'protected-system', externalId: String(a.id), name: String(a.hostname ?? a.name ?? a.id), data: a }) as PulledObject);
    return [];
  },
};
export default slide;
