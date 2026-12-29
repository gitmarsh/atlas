/* Slide BCDR API (https://api.slide.tech/openapi.json): Bearer token, offset paging, at most 50 per page. */
import { fetchJson, joinUrl, rows } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { backupFacts, dateOf, fact, finish, LAYOUTS, msOf, source, text, type Protected, type Row } from './assets.js';
import { size } from './ninjaone-devices.js';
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

const S = 'Slide';
function machine(a: Row): Protected {
  const last = a.last_backup as Row | undefined, snap = a.latest_snapshot as Row | undefined, verdict = text(snap?.verify_boot_status).toLowerCase();
  return {
    name: text(a.display_name) || text(a.hostname), os: [text(a.os), text(a.os_version)].filter(Boolean).join(' '), lastBackup: msOf(snap?.backup_ended_at), paused: a.backup_paused_indefinite === true || msOf(a.backup_paused_until) > Date.now(),
    boots: /success|pass|ok/.test(verdict) ? true : /fail|error/.test(verdict) ? false : undefined, error: /fail|error/i.test(text(last?.status)) ? text(last?.error_message) || 'failed' : undefined,
  };
}

const slide: Adapter = {
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), clients = await list(ctx, '/v1/client'), agents = (await list(ctx, '/v1/agent')) as Row[], none = 'none';
    const devices = ((await list(ctx, '/v1/device')) as Row[]).map((d): Device => ({
      id: String(d.device_id), sourceId: text(d.client_id) || none, name: text(d.display_name) || text(d.hostname) || String(d.device_id), layout: LAYOUTS.backup, serial: text(d.serial_number), names: [text(d.hostname)], importable: true,
      facts: [
        fact('', 'Backup Technology', 'Slide BCDR'), fact('Appliance', 'Model', text(d.hardware_model_name)), fact('Appliance', 'Serial Number', text(d.serial_number)), fact('Appliance', 'IP address', Array.isArray(d.ip_addresses) ? d.ip_addresses.join(', ') : '', { volatile: true }), fact('Appliance', 'Service plan', text(d.service_model_name)),
        fact('Appliance', 'Local storage', d.storage_total_bytes ? `${size(d.storage_used_bytes) || '0 GB'} used, ${size(d.storage_available_bytes) || '0 GB'} free` : '', { volatile: true }), fact('Appliance', 'Offsite storage', size(d.cloud_agent_storage_used_bytes), { volatile: true }),
        fact('Appliance', 'Warranty End', dateOf(d.device_warranty_expiration_date), { type: 'date', expiry: true }),
        ...backupFacts('Status', agents.filter((a) => a.device_id === d.device_id && a.sealed !== true).map(machine)), fact('Status', 'Last seen', dateOf(d.last_seen_at), { volatile: true }), fact('Status', 'Open alerts', d.unresolved_alert_count === undefined ? '' : String(d.unresolved_alert_count), { volatile: true }), fact('Status', 'Service', text(d.service_status)),
      ],
    }));
    const sources = clients.map((c) => source(c.client_id, c.name));
    if (devices.some((d) => d.sourceId === none)) sources.push(source(none, 'No client in Slide'));
    return finish(db, row, S, sources, devices);
  },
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
