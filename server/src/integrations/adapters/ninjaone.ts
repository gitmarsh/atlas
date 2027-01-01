/* NinjaOne Public API 2.0 (spec: https://app.ninjarmm.com/apidocs-beta/). Client credentials (ninjaone-api.ts).
   config.baseUrl picks the region.

   devices   organizations become mappable sources, devices and locations become assets (ninjaone-devices.ts, ../asset-sync.ts)
   software  what is installed on the devices that are assets here. Asked for by organization, because NinjaOne lists every
             device of the MSP otherwise, easily a hundred times as much
   contacts  contacts become people, when config.contacts says so (ninjaone-contacts.ts)
   fields    custom fields both ways, those of organizations and locations, and passwords in them (../field-sync.ts)
   docs      knowledge base articles and documents, when config.docs says so (ninjaone-docs.ts, ../doc-sync.ts)
   relations what is related to what there, between records that both came from here (../relation-sync.ts); with the docs
   scripts   the MSP's own scripts for the library, without their code, which the API does not give (../script-sync.ts) */
import { all, one, type DB } from '../../db.js';
import { syncAssets, type Device } from '../asset-sync.js';
import { rows } from '../http.js';
import { contextFor, storeObjects, type IntegrationRow } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError, linkOrigin, type Adapter, type ConnectContext, type PulledObject } from '../types.js';
import { syncDocs } from '../doc-sync.js';
import { CONTACT_ID, day, isAsset, moment, nameOf, NOT_DEVICE, PLACE_ID, STATUS, toDevice, toPlace, type Antivirus, type Context, type NinjaDevice, type NinjaLocation } from './ninjaone-devices.js';
import { get, list, report } from './ninjaone-api.js';
import { syncContacts } from './ninjaone-contacts.js';
import { serverFacts } from './ninjaone-servers.js';
import { optional as orElse, text } from './assets.js';
import { docsProvider } from '../doc-providers.js';
import { fieldsMode, wantsSecrets } from '../doc-links.js';
import { syncFields } from '../field-sync.js';
import { syncPasswordFields } from '../password-fields.js';
import { syncRelations } from '../relation-sync.js';
import { syncScripts } from '../script-sync.js';
import type { Row } from './paging.js';

const DETAIL_PAGE = 250; // a detailed device is a few KB; 1000 of them time out on large tenants
const SERVICE_PAGE = 10_000; // the most this report allows; a server has some 200 services
/** Device filters for these organizations. Several when there are many, because a filter is part of the address. */
const filtersFor = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 300) }, (_, n) => `organization in (${ids.slice(n * 300, (n + 1) * 300).join(',')})`);
const namesOf = (list: Row[]) => new Map(list.map((r) => [Number(r.id), text(r.name)]));
const byDevice = <T>(list: Row[], pick: (r: Row) => T) => {
  const out = new Map<number, T[]>();
  for (const r of list) out.set(Number(r.deviceId), [...(out.get(Number(r.deviceId)) ?? []), pick(r)]);
  return out;
};

/* ---------- custom fields ---------- */
interface Attribute { name: string; label?: string; type?: string; content?: { values?: { id?: string; name?: string }[] } }
/** Encrypted fields are never read: assets are visible to every Atlas user. Files are `{name, contentId}` and references `{entityId, type}`: nothing a person could read. */
export const isSecretType = (type?: string) => type === 'TEXT_ENCRYPTED' || type === 'TOTP';
const UNREADABLE = /^(TEXT_ENCRYPTED|TOTP|ATTACHMENT|NODE_|CLIENT_)/;

export function customValue(a: Attribute, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.map((x) => customValue(a, x)).filter(Boolean).join(', ');
  if (typeof v === 'object') return customValue(a, (v as { text?: unknown; name?: unknown }).text ?? (v as { name?: unknown }).name);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (a.type === 'CHECKBOX') return /^(true|1)$/i.test(String(v)) ? 'Yes' : 'No';
  if ((a.type === 'DATE' || a.type === 'DATE_TIME') && !Number.isNaN(Number(v))) return (a.type === 'DATE' ? day : moment)(Number(v));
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
    out.set(Number(r.deviceId), chosen.map((a) => ({ label: a.label || a.name, value: customValue(a, values[a.name]) })));
  }
  return out;
}

/* ---------- devices ---------- */
async function syncDevices(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), notes: string[] = [], optional = orElse(notes);
  const orgs = await list(ctx, '/v2/organizations');
  // The warranty comes only when it is asked for by name, which the API description leaves out. Refused, the devices come without it.
  const raw = ((await list(ctx, '/v2/devices-detailed?expand=warranty', DETAIL_PAGE).catch((e) => {
    if (!(e instanceof ConnectError) || (e.status !== 400 && e.status !== 422)) throw e;
    notes.push(`warranty dates unavailable (${e.message})`); return list(ctx, '/v2/devices-detailed', DETAIL_PAGE);
  })) as unknown as NinjaDevice[]).filter(isAsset);
  const read = await optional<NinjaLocation[] | null>('locations', async () => (await list(ctx, '/v2/locations')) as unknown as NinjaLocation[], null), locations = read ?? [];
  // What a location is called in Atlas counts, so that its devices lead to it.
  const renamed = new Map((await all<{ id: string; name: string }>(db, 'SELECT l.external_id AS id, a.name FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND l.external_id ILIKE ? AND a.archived_at IS NULL', row.id, `${PLACE_ID}%`)).map((l) => [l.id, l.name]));
  const roles = await optional<Context['roles']>('device roles', async () => namesOf(rows(await get(ctx, '/v2/roles'))), null), policies = await optional<Context['policies']>('policies', async () => namesOf(rows(await get(ctx, '/v2/policies'))), null);
  const owners = raw.some((d) => d.assignedOwnerUid) ? await optional('device owners', async () => rows(await get(ctx, '/v2/users')), []) : [];
  const clientOf = new Map((await sources(db, row.id)).map((s) => [s.external_id, s.client_id])), mapped = orgs.map((o) => String(o.id)).filter((o) => clientOf.get(o) ?? row.company_id);
  const servers: Context['servers'] = raw.some((d) => d.nodeClass === 'WINDOWS_SERVER') ? await optional<Context['servers']>('server roles', async () => {
    const services: Row[] = [];
    for (const f of filtersFor(mapped)) for (const s of await report(ctx, '/v2/queries/windows-services', { df: `class = WINDOWS_SERVER AND ${f}`, pageSize: SERVICE_PAGE })) services.push(s);
    return serverFacts(services);
  }, new Map()) : new Map();
  const antivirus = await optional('antivirus status', () => report(ctx, '/v2/queries/antivirus-status'), []);
  const custom = await optional('custom fields', () => customFields(ctx, notes, wantsSecrets(row) && fieldsMode(row) === 'in'), new Map() as Context['custom']);

  const c: Context = {
    webUrl: linkOrigin(ctx),
    locations: new Map(locations.map((l) => [Number(l.id), renamed.get(PLACE_ID + l.id) ?? String(l.name ?? '')])),
    names: new Map(raw.map((d) => [d.id, nameOf(d)])),
    roles, policies, servers,
    owners: new Map(owners.map((u) => [text(u.uid), [text(u.firstName), text(u.lastName)].filter(Boolean).join(' ') || text(u.email)])),
    antivirus: byDevice(antivirus, (r) => r as Antivirus),
    custom,
  };
  const devices: Device[] = raw.map((d) => toDevice(d, c));
  const per = new Map<string, number>();
  for (const d of devices) per.set(d.sourceId, (per.get(d.sourceId) ?? 0) + 1);
  const found = orgs.map((o) => ({ kind: 'organization' as const, id: String(o.id), name: String(o.name ?? o.id), items: per.get(String(o.id)) ?? 0 }));
  // Without a single device the sync has to stop where there were some, so the locations must not stand in for them.
  const had = !devices.length && await one(db, 'SELECT 1 AS x FROM asset_links WHERE integration_id = ? AND asset_id IS NOT NULL AND external_id NOT ILIKE ?', row.id, NOT_DEVICE);
  const res = await syncAssets(db, row, 'NinjaOne', found, had ? [] : [...locations.map(toPlace), ...devices], STATUS, (id) => id.startsWith(CONTACT_ID) || (!read && id.startsWith(PLACE_ID)));
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}

/** What is kept of a program. Parts of Windows itself, and of other programs, are left out. */
async function software(ctx: ConnectContext, filter?: string): Promise<PulledObject[]> {
  return (await report(ctx, '/v2/queries/software', filter ? { df: filter } : {})).filter((s) => s.isSystemComponent !== true).map((s) => ({
    // Two programs may have the same name and version: the 32-bit and the 64-bit one differ in their product code.
    kind: 'software', externalId: [s.deviceId, s.name, s.version ?? '', ...(s.productCode ? [s.productCode] : [])].join(':'), name: String(s.name),
    data: { deviceId: s.deviceId, name: s.name, version: s.version, publisher: s.publisher, installDate: s.installDate },
  }));
}
async function syncSoftware(db: DB, row: IntegrationRow) {
  const links = await all<{ id: string; source: string; company: string }>(db, 'SELECT l.external_id AS id, l.source_id AS source, a.company_id AS company FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.archived_at IS NULL AND l.external_id NOT ILIKE ?', row.id, NOT_DEVICE);
  const mine = new Map(links.map((l) => [l.id, l.company])), found: PulledObject[] = [];
  for (const f of filtersFor([...new Set(links.map((l) => l.source))])) for (const o of await software(contextFor(row), f)) found.push(o);
  const kept = found.filter((o) => mine.has(String(o.data.deviceId))).map((o) => ({ ...o, companyId: mine.get(String(o.data.deviceId))! }));
  return { fetched: found.length, upserted: await storeObjects(db, row.id, 'software', kept), note: mine.size ? null : 'no device belongs to a client yet' };
}

const ninja: Adapter = {
  async test(ctx) {
    await get(ctx, '/v2/organizations', { pageSize: 1 });
    await get(ctx, '/v2/devices-detailed', { pageSize: 1 });
  },
  pull: (ctx) => software(ctx),
  sync: async (db, row, key) => (key === 'devices' ? await syncDevices(db, row) : key === 'software' ? await syncSoftware(db, row) : key === 'contacts' ? await syncContacts(db, row) : key === 'passwords' ? await syncPasswordFields(db, row) : key === 'docs' ? await syncDocs(db, row, docsProvider(db, row)) : key === 'relations' ? await syncRelations(db, row) : key === 'scripts' ? await syncScripts(db, row) : key === 'fields' ? await syncFields(db, row, docsProvider(db, row)) : null),
};
export default ninja;
