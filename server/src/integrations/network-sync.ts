/* Turns a provider's subnets into networks, VLANs and addresses. Provider-neutral, with the rules of asset-sync.ts:

   - A network of the same client with the same range is used, not doubled.
   - The provider fills empty fields and keeps updating what it wrote. What somebody typed stays.
   - A network that is gone from the provider is marked, never deleted; one deleted in Atlas does not come back.
     VLANs and addresses the sync made itself, and nobody touched, go away with what they stood for. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { filterSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { contains, ipAddress, ipNumber, parseCidr } from '../slices/cidr.js';
import { leaveClient } from '../slices/moving.js';
import { maskedCidr } from '../slices/networks.js';
import type { IntegrationRow } from './runner.js';
import { sources } from './sources.js';
import { ConnectError } from './types.js';

export interface NetDetails { from: string; site: string; url: string; gateway: string; dhcp: string; dns: string; reserved: string[] }
export interface NetAddress { address: string; name: string; status: 'Active' | 'Reserved'; mac: string; /** The asset the same connection made of it; null when it is not known this time, which leaves what is there. */ device?: string | null }
export interface Net { /** Starts with "<site id>:". */ id: string; sourceId: string; name: string; cidr: string; vlan?: { tag: number; name: string }; details: NetDetails; /** The first one counts when two have the same address. */ addresses: NetAddress[] }

export type Fields = Record<string, string>;
interface Link { external_id: string; source_id: string; kind: 'network' | 'vlan' | 'address'; record_id: string; synced: string }
interface NetworkRow { id: string; company_id: string; name: string; cidr: string; vlan: string; status: string; details: string; parent_id: string | null }
interface VlanRow { id: string; company_id: string; tag: number; name: string; description: string; notes: string; zone_id: string | null }
interface AddressRow { id: string; network_id: string; number: number; name: string; status: string; mac: string; notes: string; asset_id: string | null }

const TABLE = { network: 'networks', vlan: 'vlans', address: 'ip_addresses' } as const;
const GONE = 'Deprecated';
/** What may be written: empty here, or still as the provider left it. Remembers in `synced` what both agree on. */
export function changes(now: Fields, next: Fields, synced: Fields): Fields {
  const out: Fields = {};
  for (const [k, v] of Object.entries(next)) {
    if (v === '' && !synced[k]) continue;
    if (now[k] === v) synced[k] = v;
    else if (now[k] === '' && synced[k] === undefined || synced[k] !== undefined && now[k] === synced[k]) { out[k] = v; synced[k] = v; }
  }
  return out;
}
const update = (db: DB, table: string, id: string, set: Fields) => run(db, `UPDATE ${table} SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...Object.entries(set).map(([k, v]) => (k === 'asset_id' ? v || null : v)), nowIso(), id);
const MAC = /\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi, plainMac = (m: string) => m.toLowerCase().replace(/[^0-9a-f]/g, '');

/** `left` names what could not be read this time: missing from the list, but not gone. */
export async function syncNetworks(db: DB, integration: IntegrationRow, provider: string, found: Net[], left: (l: { external_id: string; source_id: string }) => boolean): Promise<{ fetched: number; upserted: number; notes: string[] }> {
  return await tx(db, async () => {
    const id = integration.id, count = { added: 0, matched: 0, updated: 0, gone: 0, unmapped: 0, deleted: 0, stuck: 0 }, addedPer = new Map<string, number>();
    const clientOf = new Map((await sources(db, id)).filter((s) => s.kind === 'organization').map((s) => [s.external_id, s.client_id ?? integration.company_id]));
    const links = new Map((await all<Link>(db, 'SELECT * FROM network_links WHERE integration_id = ?', id)).map((l) => [l.external_id, l])), rest = new Map(links);
    // Somebody who lost access sees an empty list, not an error.
    const live = [...links.values()].filter((l) => l.kind === 'network' && !left(l)).length;
    if (!found.length && live) throw new ConnectError(`${provider} returned no networks, so the ${live} synced networks were left alone. Check what this API key can see`);
    const save = async (external: string, source: string, kind: Link['kind'], record: string, synced: Fields) => {
      const old = links.get(external), json = JSON.stringify(synced); if (old && old.record_id === record && old.synced === json && old.source_id === source) return;
      await run(db, `INSERT INTO network_links (integration_id, external_id, source_id, kind, record_id, synced) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (integration_id, external_id) DO UPDATE SET source_id = excluded.source_id, record_id = excluded.record_id, synced = excluded.synced`, id, external, source, kind, record, json);
    };
    const unlink = (l: Link) => run(db, 'DELETE FROM network_links WHERE integration_id = ? AND external_id = ?', id, l.external_id);
    const linked = async (record: string) => await one(db, 'SELECT 1 AS x FROM network_links WHERE record_id = ?', record) !== null;

    const mapped = found.flatMap((n) => { const client = clientOf.get(n.sourceId); if (client) return [{ ...n, cidr: maskedCidr(n.cidr), client }]; count.unmapped++; rest.delete(n.id); for (const k of rest.keys()) if (k.startsWith(`${n.id}@`)) rest.delete(k); return []; });
    // The sites of each client, also those that did not answer, or the names would change back and forth.
    const sites = new Map<string, Set<string>>(), site = (client: string, name: string) => sites.set(client, (sites.get(client) ?? new Set()).add(name));
    for (const n of mapped) site(n.client, n.details.site);
    for (const l of links.values()) if (l.kind === 'network' && left(l)) { const r = await one<NetworkRow>(db, 'SELECT * FROM networks WHERE id = ?', l.record_id), was = r && (JSON.parse(r.details) as Partial<NetDetails>).site; if (was) site(r.company_id, was); }

    /* VLANs: one per client and number, whatever sites use it */
    const vlans = new Map<string, { client: string; tag: number; names: string[]; at: Set<string> }>();
    for (const n of mapped) if (n.vlan) { const k = `vlan:${n.client}:${n.vlan.tag}`, v = vlans.get(k) ?? { client: n.client, tag: n.vlan.tag, names: [], at: new Set() }; v.names.push(n.vlan.name); v.at.add(n.details.site); vlans.set(k, v); }
    const partly = [...links.values()].some((l) => l.kind === 'network' && left(l));
    for (const [k, v] of vlans) {
      const l = links.get(k); rest.delete(k);
      const often = (x: string) => v.names.filter((y) => y === x).length, name = [...v.names].sort((a, b) => often(b) - often(a) || a.localeCompare(b))[0]!, at = [...v.at].sort((a, b) => a.localeCompare(b)).join(', ');
      let row = l ? await one<VlanRow>(db, 'SELECT * FROM vlans WHERE id = ?', l.record_id) : await one<VlanRow>(db, 'SELECT * FROM vlans WHERE company_id = ? AND tag = ?', v.client, v.tag);
      if (l && !row) continue;
      const synced: Fields = l ? JSON.parse(l.synced) as Fields : {};
      if (!row) {
        const now = nowIso(); row = { id: newId('vlan'), company_id: v.client, tag: v.tag, name: '', description: '', notes: '', zone_id: null };
        await run(db, "INSERT INTO vlans (id, company_id, name, tag, description, notes, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, '', '', ?, ?, NULL)", row.id, v.client, '', v.tag, now, now);
        synced.made = '1';
      }
      // Not every site answered, so where it is used is not fully known.
      const set = changes({ name: row.name, description: row.description }, { name, ...(partly && l ? {} : { description: at }) }, synced);
      if (Object.keys(set).length) await update(db, 'vlans', row.id, set);
      await save(k, '', 'vlan', row.id, synced);
    }

    /* networks, with the addresses in them */
    const macs = new Map<string, Map<string, string>>();
    const byMac = async (client: string, mac: string): Promise<string> => {
      let m = macs.get(client);
      if (!m) {
        macs.set(client, (m = new Map()));
        for (const f of await all<{ asset: string; value: string }>(db, "SELECT f.asset_id AS asset, f.value FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.company_id = ? AND a.archived_at IS NULL AND f.label ILIKE '%mac%' AND f.value <> '' AND f.value NOT ILIKE 'v1:%'", client))
          for (const x of f.value.match(MAC) ?? []) { const p = plainMac(x), known = m.get(p); m.set(p, known === undefined || known === f.asset ? f.asset : ''); } // two assets with the same one: neither
      }
      return m.get(plainMac(mac)) ?? '';
    };
    const assetOf = async (client: string, a: NetAddress): Promise<string> => (a.device ? (await one<{ id: string }>(db, 'SELECT a.id FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND l.external_id = ? AND a.company_id = ? AND a.archived_at IS NULL', id, a.device, client))?.id : '') || (a.mac ? await byMac(client, a.mac) : '');

    for (const n of mapped) {
      const l = links.get(n.id); rest.delete(n.id);
      const own = l ? [] : await filterSeq((await all<NetworkRow>(db, 'SELECT * FROM networks WHERE company_id = ? AND cidr = ? AND archived_at IS NULL ORDER BY created_at, id', n.client, n.cidr)), async (r) => !await linked(r.id));
      let row = l ? await one<NetworkRow>(db, 'SELECT * FROM networks WHERE id = ?', l.record_id) : own.length === 1 ? own[0]! : null;
      if (l && !row) { count.deleted++; for (const k of rest.keys()) if (k.startsWith(`${n.id}@`)) rest.delete(k); continue; }
      const synced: Fields = l ? JSON.parse(l.synced) as Fields : {}, isNew = !row;
      const next: Fields = { name: sites.get(n.client)!.size > 1 ? `${n.details.site}: ${n.name}` : n.name, cidr: n.cidr, vlan: n.vlan ? `${n.vlan.tag} ${n.vlan.name}` : '', status: 'Active' };
      if (!row) {
        const now = nowIso(); row = { id: newId('net'), company_id: n.client, name: '', cidr: n.cidr, vlan: '', status: '', details: '{}', parent_id: null };
        await run(db, 'INSERT INTO networks (id, company_id, name, cidr, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, NULL)', row.id, n.client, '', n.cidr, now, now);
        count.added++; addedPer.set(n.client, (addedPer.get(n.client) ?? 0) + 1);
      } else if (!l) count.matched++;
      let changed = false;
      if (row.company_id !== n.client) {
        await leaveClient(db, 'network', row.id); await run(db, 'UPDATE networks SET company_id = ?, parent_id = NULL WHERE id = ?', n.client, row.id); await run(db, 'UPDATE networks SET parent_id = NULL WHERE parent_id = ?', row.id);
        await run(db, 'UPDATE ip_addresses SET asset_id = NULL WHERE network_id = ?', row.id); row.parent_id = null; changed = true;
      }
      const mine = new Set([...links.values()].filter((x) => x.kind === 'address' && x.external_id.startsWith(`${n.id}@`)).map((x) => x.record_id)), range = parseCidr(n.cidr)!;
      if (row.cidr !== n.cidr) {
        const inside = [...(await all<{ cidr: string }>(db, 'SELECT cidr FROM networks WHERE parent_id = ?', row.id)).map((c) => c.cidr), ...(await all<{ id: string; address: string }>(db, 'SELECT id, address FROM ip_addresses WHERE network_id = ?', row.id)).filter((a) => !mine.has(a.id)).map((a) => `${a.address}/32`)];
        if (inside.some((c) => !contains(range, parseCidr(c)!))) { delete next.cidr; count.stuck++; }
        const up = row.parent_id && await one<{ cidr: string }>(db, 'SELECT cidr FROM networks WHERE id = ?', row.parent_id), outer = up && parseCidr(up.cidr)!;
        if (outer && next.cidr && (outer.bits >= range.bits || !contains(outer, range))) await run(db, 'UPDATE networks SET parent_id = NULL WHERE id = ?', row.id);
      }
      const set = changes({ name: row.name, cidr: row.cidr, vlan: row.vlan, status: row.status }, next, synced), details = JSON.stringify(n.details);
      if (row.details !== details) set.details = details;
      if (Object.keys(set).length) { await update(db, 'networks', row.id, set); changed = true; }
      if (changed && !isNew && l) count.updated++;
      await save(n.id, n.sourceId, 'network', row.id, synced);

      const block = parseCidr(set.cidr ?? row.cidr)!, seen = new Set<number>();
      for (const a of n.addresses) {
        const number = ipNumber(a.address); if (number === null || seen.has(number) || !contains(block, parseCidr(`${a.address}/32`)!)) continue;
        seen.add(number);
        const key = `${n.id}@${number}`, link = links.get(key); rest.delete(key);
        let at = await one<AddressRow>(db, link ? 'SELECT * FROM ip_addresses WHERE id = ?' : 'SELECT * FROM ip_addresses WHERE network_id = ? AND number = ?', ...(link ? [link.record_id] : [row.id, number]));
        if (link && !at) continue;
        const was: Fields = link ? JSON.parse(link.synced) as Fields : {};
        if (!at) {
          const now = nowIso(); at = { id: newId('ip'), network_id: row.id, number, name: '', status: '', mac: '', notes: '', asset_id: null };
          await run(db, 'INSERT INTO ip_addresses (id, network_id, address, number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', at.id, row.id, ipAddress(number), number, now, now);
          was.made = '1';
        }
        const to = changes({ name: at.name, status: at.status, mac: at.mac, asset_id: at.asset_id ?? '' }, { name: a.name, status: a.status, mac: a.mac, ...(a.device === null ? {} : { asset_id: await assetOf(n.client, a) }) }, was);
        if (Object.keys(to).length) await update(db, 'ip_addresses', at.id, to);
        await save(key, n.sourceId, 'address', at.id, was);
      }
    }

    /* what the provider no longer has */
    for (const l of rest.values()) {
      if (l.kind === 'vlan' ? partly : left(l)) continue;
      const synced = JSON.parse(l.synced) as Fields;
      if (l.kind === 'network') {
        const row = await one<NetworkRow>(db, 'SELECT * FROM networks WHERE id = ?', l.record_id);
        if (!row || row.status === GONE || row.status !== synced.status) continue;
        await update(db, 'networks', row.id, { status: GONE }); await save(l.external_id, l.source_id, 'network', row.id, { ...synced, status: GONE }); count.gone++;
      } else {
        const site = l.external_id.split('@')[0]!; if (l.kind === 'address' && rest.has(site)) continue; // it stays with its network
        const row = await one<Record<string, string | null>>(db, `SELECT * FROM ${TABLE[l.kind]} WHERE id = ?`, l.record_id), as = (k: string) => String(row?.[k] ?? '');
        const own = synced.made === '1' && as('notes') === '' && (l.kind === 'vlan' ? as('zone_id') === '' && ['name', 'description'] : ['name', 'status', 'mac', 'asset_id']);
        if (row && own && own.every((k) => as(k) === (synced[k] ?? ''))) await run(db, `DELETE FROM ${TABLE[l.kind]} WHERE id = ?`, l.record_id);
        await unlink(l);
      }
    }
    for (const [client, n] of addedPer) await logActivity(db, { actorName: integration.name, action: `imported ${n} ${n === 1 ? 'network' : 'networks'} from`, title: provider, companyId: client });

    const notes = [count.added && `${count.added} added`, count.matched && `${count.matched} matched to existing networks`, count.updated && `${count.updated} updated`, count.gone && `${count.gone} no longer in ${provider}`, count.stuck && `${count.stuck} could not get ${count.stuck === 1 ? 'its' : 'their'} new range because of what is listed inside`,
      count.unmapped && `${count.unmapped} not mapped to a client`, count.deleted && `${count.deleted} skipped, deleted in Atlas`].filter(Boolean) as string[];
    return { fetched: found.length, upserted: count.added + count.matched + count.updated + count.gone, notes };
  });
}
