/* NinjaOne Public API 2.0 (spec: https://app.ninjarmm.com/apidocs-beta/). Client credentials (ninjaone-api.ts).
   config.baseUrl picks the region.

   devices   organizations become mappable sources, devices and locations become assets (ninjaone-devices.ts, ../asset-sync.ts)
   software  what is installed on the devices that are assets here. NinjaOne lists it for every device of the MSP, easily
             a hundred times as much, so the rest is not kept
   fields    custom fields both ways, those of organizations and locations, and passwords in them (../field-sync.ts)
   docs      knowledge base articles and documents, when config.docs says so (ninjaone-docs.ts, ../doc-sync.ts)
   scripts   the MSP's own scripts for the library, without their code, which the API does not give (../script-sync.ts) */
import { all, one, type DB } from '../../db.js';
import { syncAssets, type Device } from '../asset-sync.js';
import { rows } from '../http.js';
import { contextFor, storeObjects, type IntegrationRow } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { syncDocs } from '../doc-sync.js';
import { isAsset, PLACE_ID, STATUS, toDevice, toPlace, day, nameOf, type Antivirus, type Context, type NinjaDevice, type NinjaLocation } from './ninjaone-devices.js';
import { get, list, report, withReferences } from './ninjaone-api.js';
import { docsProvider } from '../doc-providers.js';
import { fieldsMode, wantsSecrets } from '../doc-links.js';
import { syncFields } from '../field-sync.js';
import { syncPasswordFields } from '../password-fields.js';
import { syncScripts } from '../script-sync.js';
import type { Row } from './paging.js';

const DETAIL_PAGE = 250; // a detailed device is a few KB; 1000 of them time out on large tenants
const byDevice = <T>(list: Row[], pick: (r: Row) => T) => {
  const out = new Map<number, T[]>();
  for (const r of list) out.set(Number(r.deviceId), [...(out.get(Number(r.deviceId)) ?? []), pick(r)]);
  return out;
};

/* ---------- custom fields ---------- */
interface Attribute { name: string; label?: string; type?: string; content?: { values?: { id?: string; name?: string }[] } }
/** Encrypted fields are never read: assets are visible to every Atlas user. Files and references have no readable value. */
export const isSecretType = (type?: string) => type === 'TEXT_ENCRYPTED' || type === 'TOTP';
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

/** One way, as part of the device. Both ways, and passwords, are up to ../field-sync.ts. */
async function customFields(ctx: ConnectContext, notes: string[], secrets = false): Promise<Context['custom']> {
  const wanted = String(ctx.config.customFields ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length || ctx.config.fields === 'out' || ctx.config.fields === 'both') return new Map();
  const known = rows(await get(ctx, '/v2/device-custom-fields', {})) as unknown as Attribute[];
  const chosen: Attribute[] = [];
  for (const w of wanted) {
    const a = known.find((k) => [k.name, k.label].some((n) => n?.toLowerCase() === w.toLowerCase()));
    if (!a) notes.push(`no custom field “${w}”`);
    else if (secrets && isSecretType(a.type)) continue;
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
  const devicesPath = await withReferences(ctx, '/v2/devices-detailed', ['warranty', 'assignedOwner', 'role', 'policy', 'rolePolicy']);
  const raw = ((await list(ctx, devicesPath, DETAIL_PAGE)) as unknown as NinjaDevice[]).filter(isAsset);
  const read = await optional<NinjaLocation[] | null>('locations', async () => (await list(ctx, '/v2/locations')) as unknown as NinjaLocation[], null), locations = read ?? [];
  // What a location is called in Atlas counts, so that its devices lead to it.
  const renamed = new Map(all<{ id: string; name: string }>(db, 'SELECT l.external_id AS id, a.name FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND l.external_id LIKE ? AND a.archived_at IS NULL', row.id, `${PLACE_ID}%`).map((l) => [l.id, l.name]));
  const antivirus = await optional('antivirus status', () => report(ctx, '/v2/queries/antivirus-status'), []);
  const custom = await optional('custom fields', () => customFields(ctx, notes, wantsSecrets(row) && fieldsMode(row) === 'in'), new Map() as Context['custom']);

  const c: Context = {
    webUrl: new URL(ctx.baseUrl).origin,
    locations: new Map(locations.map((l) => [Number(l.id), renamed.get(PLACE_ID + l.id) ?? String(l.name ?? '')])),
    names: new Map(raw.map((d) => [d.id, nameOf(d)])),
    antivirus: byDevice(antivirus, (r) => r as Antivirus),
    custom,
  };
  const devices: Device[] = raw.map((d) => toDevice(d, c));
  const per = new Map<string, number>();
  for (const d of devices) per.set(d.sourceId, (per.get(d.sourceId) ?? 0) + 1);
  const sources = orgs.map((o) => ({ kind: 'organization' as const, id: String(o.id), name: String(o.name ?? o.id), items: per.get(String(o.id)) ?? 0 }));
  // Without a single device the sync has to stop where there were some, so the locations must not stand in for them.
  const had = !devices.length && one(db, 'SELECT 1 AS x FROM asset_links WHERE integration_id = ? AND asset_id IS NOT NULL AND external_id NOT LIKE ?', row.id, `${PLACE_ID}%`);
  const res = syncAssets(db, row, 'NinjaOne', sources, had ? [] : [...locations.map(toPlace), ...devices], STATUS, (id) => !read && id.startsWith(PLACE_ID));
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}

async function syncSoftware(db: DB, row: IntegrationRow) {
  const mine = new Map(all<{ id: string; company: string }>(db, 'SELECT l.external_id AS id, a.company_id AS company FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL AND l.external_id NOT LIKE ?', row.id, `${PLACE_ID}%`).map((l) => [l.id, l.company]));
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
  sync: async (db, row, key) => (key === 'devices' ? syncDevices(db, row) : key === 'software' ? syncSoftware(db, row) : key === 'passwords' ? syncPasswordFields(db, row) : key === 'docs' ? syncDocs(db, row, docsProvider(db, row)) : key === 'scripts' ? syncScripts(db, row) : key === 'fields' ? syncFields(db, row, docsProvider(db, row)) : null),
};
export default ninja;
