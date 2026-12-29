/* Datto BCDR. Datto exposes partner-level reporting through its partner API; the paths below are the
   defaults, override them in config (devicesPath, agentsPath) if your portal documents others. */
import { fetchJson, joinUrl } from '../http.js';
import type { Adapter, PulledObject, SyncContext } from '../types.js';

function list(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res;
  const r = res as { data?: unknown[]; results?: unknown[]; appliances?: unknown[]; agents?: unknown[] };
  return ((r.data ?? r.results ?? r.appliances ?? r.agents ?? []) as Record<string, unknown>[]).slice();
}

const datto: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/backup/devices'), { headers: { 'X-Datto-API-Key': ctx.credentials.apiKey ?? '' } });
  },
  async pull(ctx: SyncContext, syncKey) {
    const headers = { 'X-Datto-API-Key': ctx.credentials.apiKey ?? '' };
    if (syncKey === 'appliances') return list(await fetchJson(joinUrl(ctx.baseUrl, '/backup/devices'), { headers })).map((a) => ({ kind: 'appliance', externalId: String(a.serialNumber ?? a.id), name: String(a.name ?? a.serialNumber ?? a.id), data: a }));
    if (syncKey === 'agents') return list(await fetchJson(joinUrl(ctx.baseUrl, '/backup/protected-agents'), { headers })).map((a) => ({ kind: 'protected-agent', externalId: String(a.id), name: String(a.hostname ?? a.name ?? a.id), data: a }));
    if (syncKey === 'backup-status') return list(await fetchJson(joinUrl(ctx.baseUrl, '/backup/status'), { headers })).map((s) => ({ kind: 'backup-status', externalId: String(s.id ?? s.deviceId), name: String(s.deviceName ?? s.id ?? ''), data: s }));
    return [];
  },
};
export default datto;
