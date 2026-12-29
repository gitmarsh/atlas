/* Slide BCDR API (https://api.slide.tech/openapi.json): Bearer token, offset paging, at most 50 per page. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Adapter, ConnectContext } from '../types.js';
import { bearer } from './oauth.js';
import { collect } from './paging.js';

function list(ctx: ConnectContext, path: string) {
  let offset = 0;
  return collect(async () => {
    const res = await fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(ctx.credentials.apiKey ?? ''), query: { limit: 50, offset } });
    const next = (res as { pagination?: { next_offset?: number } } | null)?.pagination?.next_offset;
    offset = next ?? 0;
    return { rows: rows(res, 'data'), more: next !== undefined && next !== null };
  });
}

const slide: Adapter = {
  async test(ctx) {
    await fetchJson(joinUrl(ctx.baseUrl, '/v1/device'), { headers: bearer(ctx.credentials.apiKey ?? ''), query: { limit: 1 } });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'appliances') return (await list(ctx, '/v1/device')).map((d) => ({ kind: 'appliance', externalId: String(d.device_id), name: String(d.display_name || d.hostname || d.device_id), data: d }));
    if (syncKey === 'protected') {
      // Pulled objects are stored in clear, so the backup encryption passphrases never leave this function.
      return (await list(ctx, '/v1/agent')).map(({ passphrases: _secret, ...a }) => ({ kind: 'protected-system', externalId: String(a.agent_id), name: String(a.display_name || a.hostname || a.agent_id), data: a }));
    }
    return [];
  },
};
export default slide;
