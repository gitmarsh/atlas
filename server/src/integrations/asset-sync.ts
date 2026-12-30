/* Turns a provider's devices into assets. Provider-neutral: an adapter supplies devices with labelled facts, this
   file finds or creates the asset and the layout fields.

   - A device already documented by hand is linked, not duplicated: same serial number, or else same name. One that
     another connection looks after is shared: each fills the fields the other did not, and only that one renames or moves it.
   - The provider fills empty fields and keeps updating what it wrote. A value typed in Atlas is never overwritten;
     clearing it hands the field back to the provider.
   - A value goes away when the provider says so (`known`), not when it gave no answer.
   - A missing layout field is added once, when a device first has a value for it.
   - Nothing is deleted. A device that is gone from the provider is marked in its status field. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { coerceFieldValue, parseDateValue, templateRows, type FieldType, type LayoutField } from '../lib/asset-fields.js';
import { LAYOUT_GROUPS } from '../lib/layout-groups.js';
import { logActivity } from '../records.js';
import { leaveClient } from '../slices/moving.js';
import type { IntegrationRow } from './runner.js';
import { refreshSources, type SourceInput } from './sources.js';
import { ConnectError } from './types.js';

export interface FieldSpec {
  label: string;
  /** Labels an existing layout may use for the same thing; the first match is filled instead of adding a field. */
  aliases?: string[];
  section: string;
  type?: FieldType;
  wide?: boolean;
  expiry?: boolean;
  /** Changes all the time (free space, last user): updated quietly, without touching the asset's "last updated". */
  volatile?: boolean;
}
export interface LayoutSpec { id: string; name: string; icon: string; desc: string; listColumns: string[] }
export interface Device {
  id: string;
  sourceId: string;
  name: string;
  layout: LayoutSpec;
  serial: string;
  /** A field that tells what this is when there is no serial number, like the email address of a person. */
  same?: { label: string; value: string };
  /** Other names this device goes by, for matching. */
  names: string[];
  /** The same name proves nothing: two people may share one. Only `same` and the serial number count. */
  nameless?: boolean;
  /** False for a device that should not be imported anew (for example decommissioned). */
  importable: boolean;
  /** An empty value says nothing, unless it is `known`: then there is none any more. */
  facts: { spec: FieldSpec; value: string; known?: boolean }[];
  /** What the status field says instead of "Active", for one that the provider still lists although it is over. */
  over?: string;
}

interface LinkRow { external_id: string; source_id: string; asset_id: string | null; synced: string }
interface AssetRow { id: string; company_id: string | null; layout_id: string; name: string }
interface FieldRow { heading: string | null; label: string | null; value: string; full: number; href: string | null; html: string | null; field_id: string | null; expiry_date: string | null }

const key = (s: string) => s.trim().toLowerCase();
const NAME = ''; // the asset's name, in `synced`

/** `leave` names devices that could not be read this time: missing from the list, but not gone. */
export function syncAssets(db: DB, integration: IntegrationRow, provider: string, sources: SourceInput[], devices: Device[], status: FieldSpec, leave: (externalId: string) => boolean = () => false) {
  return tx(db, () => {
    const id = integration.id;
    const links = new Map(all<LinkRow>(db, 'SELECT external_id, source_id, asset_id, synced FROM asset_links WHERE integration_id = ?', id).map((l) => [l.external_id, l]));
    const live = [...links.values()].filter((l) => l.asset_id && !leave(l.external_id)).length;
    if (!devices.length && live) throw new ConnectError(`${provider} returned no devices, so the ${live} synced assets were left alone. Check what this API client can see`);
    const clients = refreshSources(db, id, sources);
    const layouts = new LayoutBook(db, id);
    const twins = new TwinFinder(db, id);
    const count = { added: 0, linked: 0, updated: 0, gone: 0, unmapped: 0, deleted: 0 };
    const addedPer = new Map<string, number>();

    for (const d of devices) {
      const link = links.get(d.id);
      links.delete(d.id);
      const client = clients.get(`organization:${d.sourceId}`) ?? integration.company_id;
      if (!client) { if (d.importable) count.unmapped++; continue; }
      if (link && !link.asset_id) { count.deleted++; continue; }
      if (!link && !d.importable) continue;

      let asset = link ? one<AssetRow>(db, 'SELECT id, company_id, layout_id, name FROM assets WHERE id = ?', link.asset_id)! : twins.find(client, d);
      const isNew = !asset;
      if (!asset) {
        const now = nowIso();
        asset = { id: newId('ast'), company_id: client, layout_id: layouts.ensure(d.layout), name: d.name };
        run(db, 'INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', asset.id, client, asset.layout_id, d.name, now, now, integration.name);
        count.added++;
        addedPer.set(client, (addedPer.get(client) ?? 0) + 1);
      } else if (!link) count.linked++;

      const synced = link ? (JSON.parse(link.synced) as Record<string, string>) : {};
      const facts = [...d.facts, { spec: status, value: d.over || 'Active' }];
      const others = isNew ? [] : claims(db, id, asset.id), shared = others.length > 0;
      const changed = fill(db, layouts, asset, facts, synced, isNew, others);
      if (!shared && asset.name !== d.name && asset.name === synced[NAME]) { run(db, 'UPDATE assets SET name = ? WHERE id = ?', d.name, asset.id); changed.add(NAME); }
      if (!shared && asset.company_id !== client) { leaveClient(db, 'asset', asset.id); run(db, 'UPDATE assets SET company_id = ? WHERE id = ?', client, asset.id); changed.add('client'); }
      synced[NAME] = d.name;
      if (changed.size && !isNew) { touch(db, asset.id, integration.name); if (link) count.updated++; }
      save(db, id, d.id, d.sourceId, asset.id, synced, link);
    }

    for (const link of links.values()) {
      if (!link.asset_id || leave(link.external_id)) continue;
      const asset = one<AssetRow>(db, 'SELECT id, company_id, layout_id, name FROM assets WHERE id = ?', link.asset_id)!;
      const synced = JSON.parse(link.synced) as Record<string, string>;
      if (fill(db, layouts, asset, [{ spec: status, value: `Removed from ${provider}` }], synced, false, []).size) { touch(db, asset.id, integration.name); count.gone++; }
      save(db, id, link.external_id, link.source_id, asset.id, synced, link);
    }
    for (const [client, n] of addedPer) logActivity(db, { actorName: integration.name, action: `imported ${n} ${n === 1 ? 'asset' : 'assets'} from`, title: provider, companyId: client });

    const parts = [count.added && `${count.added} added`, count.linked && `${count.linked} matched to existing assets`, count.updated && `${count.updated} updated`, count.gone && `${count.gone} no longer in ${provider}`,
      count.unmapped && `${count.unmapped} not mapped to a client`, count.deleted && `${count.deleted} skipped (deleted in Atlas)`].filter(Boolean);
    return { fetched: devices.length, upserted: count.added + count.linked + count.updated + count.gone, notes: parts as string[] };
  });
}

function touch(db: DB, assetId: string, by: string): void {
  run(db, 'UPDATE assets SET updated_at = ?, updated_by = ? WHERE id = ?', nowIso(), by, assetId);
}
function save(db: DB, integrationId: string, externalId: string, sourceId: string, assetId: string, synced: Record<string, string>, old: LinkRow | undefined): void {
  const json = JSON.stringify(synced);
  if (old && old.synced === json && old.source_id === sourceId) return;
  run(db, `INSERT INTO asset_links (integration_id, external_id, source_id, asset_id, synced) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (integration_id, external_id) DO UPDATE SET source_id = excluded.source_id, asset_id = excluded.asset_id, synced = excluded.synced`, integrationId, externalId, sourceId, assetId, json);
}

/** The fields of an asset that other connections fill: one set of labels per connection. */
function claims(db: DB, integrationId: string, assetId: string): Set<string>[] {
  return all<{ synced: string }>(db, 'SELECT synced FROM asset_links WHERE asset_id = ? AND integration_id <> ?', assetId, integrationId).map((l) => new Set(Object.keys(JSON.parse(l.synced) as object)));
}

/** Writes the facts into the asset's fields; returns the labels whose change is worth an "updated" stamp. */
function fill(db: DB, layouts: LayoutBook, asset: AssetRow, facts: Device['facts'], synced: Record<string, string>, isNew: boolean, others: Set<string>[]): Set<string> {
  const rows = all<FieldRow>(db, 'SELECT heading, label, value, full, href, html, field_id, expiry_date FROM asset_fields WHERE asset_id = ? ORDER BY position', asset.id);
  const current = new Map(rows.filter((r) => r.label !== null).map((r) => [key(r.label!), r.value]));
  const writes = new Map<string, string>(), stamped = new Set<string>();
  for (const { spec, value: raw, known } of facts) {
    if (!raw) { // no answer is not a reason to blank what is there
      const label = known && [spec.label, ...(spec.aliases ?? [])].map(key).find((l) => synced[l] !== undefined); if (!label) continue;
      if (current.get(label) && current.get(label) === synced[label]) { writes.set(label, ''); if (!spec.volatile) stamped.add(label); }
      delete synced[label]; continue;
    }
    const field = layouts.field(asset.layout_id, spec);
    if (!field || field.type === 'secret' || field.type === 'asset') continue;
    let value: string;
    try { value = coerceFieldValue(field, raw); } catch { continue; } // the admin gave this field another type
    const label = key(field.label), now = current.get(label) ?? '', last = synced[label];
    if (last === undefined && others.some((o) => o.has(label))) continue;
    // What somebody typed stays theirs, also when the provider happens to report the same for a while.
    if (now !== '' && last !== undefined && now !== last) continue;
    synced[label] = value;
    if (now === value || now !== '' && last === undefined) continue;
    writes.set(label, value);
    if (!spec.volatile) stamped.add(label);
  }
  if (writes.size || isNew) rewrite(db, asset, layouts.fields(asset.layout_id), rows, writes);
  return stamped;
}

/** Stores the rows in the layout's order. Untouched rows keep their formatting; rows the layout no longer has stay at the end. */
function rewrite(db: DB, asset: AssetRow, fields: LayoutField[], rows: FieldRow[], writes: Map<string, string>): void {
  const left = new Map(rows.filter((r) => r.label !== null).map((r) => [key(r.label!), r]));
  const out: FieldRow[] = templateRows(fields).map((t) => {
    if ('h' in t) return { heading: t.h, label: null, value: '', full: 0, href: null, html: null, field_id: null, expiry_date: null };
    const f = t.field, old = left.get(key(f.label)), next = writes.get(key(f.label));
    left.delete(key(f.label));
    if (old && next === undefined) return { ...old, field_id: f.id };
    const value = next ?? '';
    return { heading: null, label: f.label, value, full: f.wide ? 1 : 0, href: /^https?:\/\/\S+$/.test(value) ? value : null, html: null, field_id: f.id, expiry_date: f.expiry ? parseDateValue(value) : null };
  });
  out.push(...left.values());
  run(db, 'DELETE FROM asset_fields WHERE asset_id = ?', asset.id);
  const ins = db.prepare('INSERT INTO asset_fields (id, asset_id, position, heading, label, value, full, href, html, field_id, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  out.forEach((r, i) => ins.run(newId('af'), asset.id, i, r.heading, r.label, r.value, r.full, r.href, r.html, r.field_id, r.expiry_date));
}

/** The layouts in use, and the fields this connection adds to them. */
class LayoutBook {
  private cache = new Map<string, { fields: LayoutField[]; offered: Set<string> }>();
  constructor(private db: DB, private integrationId: string) {}

  ensure(spec: LayoutSpec): string {
    if (!one(this.db, 'SELECT id FROM asset_layouts WHERE id = ?', spec.id)) {
      const now = nowIso(), position = one<{ p: number }>(this.db, 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM asset_layouts')!.p;
      run(this.db, "INSERT INTO asset_layouts (id, name, icon, desc, position, list_columns, fields, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)", spec.id, spec.name, spec.icon, spec.desc, position, JSON.stringify(spec.listColumns), LAYOUT_GROUPS[spec.id] ?? '', now, now);
    }
    return spec.id;
  }
  private open(layoutId: string) {
    let l = this.cache.get(layoutId);
    if (!l) {
      const row = one<{ fields: string }>(this.db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId)!;
      const offered = all<{ label: string }>(this.db, 'SELECT label FROM asset_sync_fields WHERE integration_id = ? AND layout_id = ?', this.integrationId, layoutId).map((r) => r.label);
      this.cache.set(layoutId, (l = { fields: JSON.parse(row.fields) as LayoutField[], offered: new Set(offered) }));
    }
    return l;
  }
  fields(layoutId: string): LayoutField[] {
    return this.open(layoutId).fields;
  }
  /** The field for a fact, added on first use. Undefined when an admin removed it from the layout. */
  field(layoutId: string, spec: FieldSpec): LayoutField | undefined {
    const l = this.open(layoutId);
    for (const name of [spec.label, ...(spec.aliases ?? [])]) {
      const hit = l.fields.find((f) => key(f.label) === key(name));
      if (hit) return hit;
    }
    if (l.offered.has(key(spec.label))) return undefined;
    const field: LayoutField = { id: newId('fld'), label: spec.label, section: spec.section, type: spec.type ?? 'text', wide: !!spec.wide, expiry: !!spec.expiry };
    // Next to its section when there is one, otherwise at the end.
    const at = l.fields.map((f) => f.section).lastIndexOf(spec.section);
    l.fields.splice(at < 0 ? l.fields.length : at + 1, 0, field);
    l.offered.add(key(spec.label));
    run(this.db, 'INSERT INTO asset_sync_fields (integration_id, layout_id, label) VALUES (?, ?, ?)', this.integrationId, layoutId, key(spec.label));
    run(this.db, 'UPDATE asset_layouts SET fields = ?, updated_at = ? WHERE id = ?', JSON.stringify(l.fields), nowIso(), layoutId);
    return field;
  }
}

/** Finds the hand-made asset for a device among a client's assets that no connection owns yet. */
class TwinFinder {
  private cache = new Map<string, { asset: AssetRow; owned: boolean; serials: Set<string> }[]>();
  constructor(private db: DB, private integrationId: string) {}

  find(client: string, d: Device): AssetRow | undefined {
    let pool = this.cache.get(client);
    if (!pool) {
      const owned = new Set(all<{ id: string }>(this.db, 'SELECT asset_id AS id FROM asset_links WHERE asset_id IS NOT NULL').map((r) => r.id));
      pool = all<AssetRow>(this.db, 'SELECT id, company_id, layout_id, name FROM assets WHERE company_id = ? AND id NOT IN (SELECT asset_id FROM asset_links WHERE asset_id IS NOT NULL AND integration_id = ?)', client, this.integrationId).map((asset) => ({
        asset, owned: owned.has(asset.id), serials: new Set(all<{ value: string }>(this.db, "SELECT value FROM asset_fields WHERE asset_id = ? AND value <> '' AND (LOWER(label) LIKE '%serial%' OR LOWER(label) LIKE '%service tag%')", asset.id).map((r) => key(r.value))),
      }));
      this.cache.set(client, pool);
    }
    const names = new Set([d.name, ...d.names].filter(Boolean).map(key));
    const bySerial = d.serial ? pool.filter((p) => p.serials.has(key(d.serial))) : [];
    // A name counts only within the same layout, and not when the serial numbers contradict it.
    // The name is not enough for an asset another connection looks after: "Admin" may be two people.
    const byName = d.nameless ? [] : pool.filter((p) => !p.owned && p.asset.layout_id === d.layout.id && names.has(key(p.asset.name)) && !(d.serial && p.serials.size && !p.serials.has(key(d.serial))));
    const bySame = !bySerial.length && d.same?.value ? pool.filter((p) => p.asset.layout_id === d.layout.id && one(this.db, 'SELECT id FROM asset_fields WHERE asset_id = ? AND LOWER(label) = LOWER(?) AND LOWER(TRIM(value)) = LOWER(TRIM(?))', p.asset.id, d.same!.label, d.same!.value)) : [];
    const hits = bySerial.length ? bySerial : bySame.length ? bySame : byName;
    if (hits.length !== 1) return undefined; // two candidates: guessing could mix up two machines
    pool.splice(pool.indexOf(hits[0]!), 1);
    return hits[0]!.asset;
  }
}
