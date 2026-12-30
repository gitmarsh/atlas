/* NinjaOne Public API 2.0 (spec: https://app.ninjarmm.com/apidocs-beta/). Client credentials with the read-only
   `monitoring` scope. config.baseUrl picks the region.

   devices   organizations become mappable sources, devices become assets (ninjaone-devices.ts, ../asset-sync.ts)
   software  what is installed on the devices that are assets here. NinjaOne lists it for every device of the MSP, easily
             a hundred times as much, so the rest is not kept */
import { all, type DB } from '../../db.js';
import { syncAssets, type Device } from '../asset-sync.js';
import { fetchJson, joinUrl, rows } from '../http.js';
import { contextFor, storeObjects, type IntegrationRow } from '../runner.js';
import { ConnectError, type Adapter, type ConnectContext } from '../types.js';
import { isAsset, STATUS, toDevice, day, nameOf, type Antivirus, type Context, type NinjaDevice } from './ninjaone-devices.js';
import { bearer, clientCredentialsToken, forgetToken } from './oauth.js';
import { collect, type Row } from './paging.js';

const PAGE = 1000;
const DETAIL_PAGE = 250; // a detailed device is a few KB; 1000 of them time out on large tenants
const TIMEOUT_MS = 60_000;

async function get(ctx: ConnectContext, path: string, query: Record<string, string | number | undefined>): Promise<unknown> {
  const url = joinUrl(ctx.baseUrl, '/ws/oauth/token'), params = { scope: 'monitoring' };
  const call = async () => {
    const token = await clientCredentialsToken(ctx, url, params).catch((e: ConnectError) => {
      if (e.status === 404 || /client app not exist/i.test(e.message)) throw new ConnectError(`NinjaOne does not know this client ID at ${new URL(ctx.baseUrl).host}. Check the ID, and that the address is your NinjaOne region`);
      if (e.status === 400 || e.status === 401) throw new ConnectError(`NinjaOne refused the login (${e.message}). The API app needs the "Client Credentials" grant and the "Monitoring" scope`);
      throw e;
    });
    return fetchJson(joinUrl(ctx.baseUrl, path), { headers: bearer(token), query, timeoutMs: TIMEOUT_MS });
  };
  return call().catch((e: ConnectError) => {
    if (e.status !== 401) throw e;
    forgetToken(ctx, url, params); // revoked before it expired
    return call();
  });
}
/** Organizations, locations and devices page by the last id seen. */
function list(ctx: ConnectContext, path: string, size = PAGE) {
  let after: number | undefined;
  return collect(async () => {
    const got = rows(await get(ctx, path, { pageSize: size, after }));
    after = got.length ? Number(got[got.length - 1]!.id) : undefined;
    return { rows: got, more: got.length === size };
  });
}
/** Reports page through a named server-side cursor. */
function report(ctx: ConnectContext, path: string, query: Record<string, string> = {}) {
  let cursor: string | undefined;
  return collect(async () => {
    const res = await get(ctx, path, { ...query, pageSize: PAGE, cursor });
    cursor = (res as { cursor?: { name?: string } } | null)?.cursor?.name;
    const got = rows(res, 'results');
    return { rows: got, more: !!cursor && got.length === PAGE };
  });
}
const byDevice = <T>(list: Row[], pick: (r: Row) => T) => {
  const out = new Map<number, T[]>();
  for (const r of list) out.set(Number(r.deviceId), [...(out.get(Number(r.deviceId)) ?? []), pick(r)]);
  return out;
};

/* ---------- custom fields ---------- */
interface Attribute { name: string; label?: string; type?: string; content?: { values?: { id?: string; name?: string }[] } }
/** Encrypted fields are never read: assets are visible to every Atlas user. Files and references have no readable value. */
const UNREADABLE = /^(TEXT_ENCRYPTED|TOTP|ATTACHMENT|NODE_|CLIENT_)/;

export function customValue(a: Attribute, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.map((x) => customValue(a, x)).filter(Boolean).join(', ');
  if (typeof v === 'object') return customValue(a, (v as { text?: unknown; name?: unknown }).text ?? (v as { name?: unknown }).name);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (a.type === 'CHECKBOX') return /^(true|1)$/i.test(String(v)) ? 'Yes' : 'No';
  if ((a.type === 'DATE' || a.type === 'DATE_TIME') && !Number.isNaN(Number(v))) return day(Number(v));
  if (a.type === 'MULTI_SELECT' && String(v).includes(',')) return String(v).split(',').map((x) => customValue(a, x.trim())).join(', ');
  return a.content?.values?.find((o) => o.id === v)?.name ?? String(v).trim();
}

async function customFields(ctx: ConnectContext, notes: string[]): Promise<Context['custom']> {
  const wanted = String(ctx.config.customFields ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) return new Map();
  const known = rows(await get(ctx, '/v2/device-custom-fields', {})) as unknown as Attribute[];
  const chosen: Attribute[] = [];
  for (const w of wanted) {
    const a = known.find((k) => [k.name, k.label].some((n) => n?.toLowerCase() === w.toLowerCase()));
    if (!a) notes.push(`no custom field “${w}”`);
    else if (UNREADABLE.test(a.type ?? '')) notes.push(`custom field “${w}” is encrypted or not text, not copied`);
    else if (!chosen.includes(a)) chosen.push(a);
  }
  if (!chosen.length) return new Map();
  const out: Context['custom'] = new Map();
  for (const r of await report(ctx, '/v2/queries/custom-fields', { fields: chosen.map((a) => a.name).join(',') })) {
    const values = (r.fields ?? {}) as Row;
    out.set(Number(r.deviceId), chosen.map((a) => ({ label: a.label || a.name, value: customValue(a, values[a.name]) })).filter((x) => x.value));
  }
  return out;
}

/* ---------- devices ---------- */
async function syncDevices(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), notes: string[] = [];
  /** Extras: an API app or a plan without one of these reports still gets everything else. */
  const optional = async <T>(what: string, load: () => Promise<T>, none: T): Promise<T> => {
    try { return await load(); } catch (e) { notes.push(`${what} unavailable (${(e as Error).message})`); return none; }
  };
  const orgs = await list(ctx, '/v2/organizations');
  const raw = ((await list(ctx, '/v2/devices-detailed', DETAIL_PAGE)) as unknown as NinjaDevice[]).filter(isAsset);
  const locations = await optional('locations', () => list(ctx, '/v2/locations'), []);
  const antivirus = await optional('antivirus status', () => report(ctx, '/v2/queries/antivirus-status'), []);
  const custom = await optional('custom fields', () => customFields(ctx, notes), new Map() as Context['custom']);

  const c: Context = {
    webUrl: new URL(ctx.baseUrl).origin,
    locations: new Map(locations.map((l) => [Number(l.id), String(l.name ?? '')])),
    names: new Map(raw.map((d) => [d.id, nameOf(d)])),
    antivirus: byDevice(antivirus, (r) => r as Antivirus),
    custom,
  };
  const devices: Device[] = raw.map((d) => toDevice(d, c));
  const per = new Map<string, number>();
  for (const d of devices) per.set(d.sourceId, (per.get(d.sourceId) ?? 0) + 1);
  const sources = orgs.map((o) => ({ kind: 'organization' as const, id: String(o.id), name: String(o.name ?? o.id), items: per.get(String(o.id)) ?? 0 }));
  const res = syncAssets(db, row, 'NinjaOne', sources, devices, STATUS);
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}

async function syncSoftware(db: DB, row: IntegrationRow) {
  const mine = new Map(all<{ id: string; company: string }>(db, 'SELECT l.external_id AS id, a.company_id AS company FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL', row.id).map((l) => [l.id, l.company]));
  const found = mine.size ? await ninja.pull(contextFor(row), 'software') : [];
  const kept = found.filter((o) => mine.has(String(o.data.deviceId))).map((o) => ({ ...o, companyId: mine.get(String(o.data.deviceId))! }));
  return { fetched: found.length, upserted: storeObjects(db, row.id, 'software', kept), note: mine.size ? null : 'no device belongs to a client yet' };
}

const ninja: Adapter = {
  async test(ctx) {
    await get(ctx, '/v2/organizations', { pageSize: 1 });
    await get(ctx, '/v2/devices-detailed', { pageSize: 1 });
  },
  async pull(ctx) {
    return (await report(ctx, '/v2/queries/software')).map((s) => ({ kind: 'software', externalId: `${s.deviceId}:${s.name}:${s.version ?? ''}`, name: String(s.name), data: s }));
  },
  sync: async (db, row, key) => (key === 'devices' ? syncDevices(db, row) : key === 'software' ? syncSoftware(db, row) : null),
};
export default ninja;
