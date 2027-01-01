/* Relates a backup record to the records of the systems it protects, so that the page of a server says what backs it up.
   Only at the same client, and only when there is one candidate: by serial number, then MAC address, then name.
   `backup_links` remembers the relations made here. Only those are taken back, and one a person removed stays away. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { LAYOUT_GROUPS } from '../lib/layout-groups.js';

/** How a protected system is found again. `names`: the best one first. */
export interface System { serial: string; macs: string[]; names: string[] }
interface Made { asset_id: string; system_id: string; relation_id: string }

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const serialKey = (s: string) => { const k = plain(s); return k.length < 5 || /^(.)\1*$/.test(k) || /filled|default|notavailable|notspecified|unknown|invalid|serialnumber/.test(k) ? '' : k; };
const macKey = (s: string) => { const k = plain(s); return /^[0-9a-f]{12}$/.test(k) && !/^(0+|f+)$/.test(k) ? k : ''; };
/** "FS01.example.local" and "fs01" are one machine; an address is not a name. */
const nameKey = (s: string) => { const k = s.trim().toLowerCase(); return /^(?=[^.]*[a-z])[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(k) ? k.split('.')[0]! : k; };
const MACS = /\b(?:[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}|[0-9a-f]{4}(?:\.[0-9a-f]{4}){2}|[0-9a-f]{12})\b/gi;

/** The machines documented for a client. A person or a license may be named like a server and is none. */
async function machinesOf(db: DB, client: string) {
  const ids = { serial: new Map<string, Set<string>>(), mac: new Map<string, Set<string>>(), name: new Map<string, Set<string>>() };
  const put = (map: Map<string, Set<string>>, key: string, id: string) => { if (key) map.set(key, (map.get(key) ?? new Set()).add(id)); };
  const assets = new Set<string>();
  for (const a of await all<{ id: string; name: string; layout_id: string }>(db, 'SELECT id, name, layout_id FROM assets WHERE company_id = ? AND archived_at IS NULL', client)) {
    if (!['Devices', 'Network', undefined].includes(LAYOUT_GROUPS[a.layout_id])) continue;
    assets.add(a.id); put(ids.name, nameKey(a.name), a.id);
  }
  for (const f of await all<{ asset_id: string; label: string; value: string }>(db, "SELECT f.asset_id, LOWER(f.label) AS label, f.value FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.company_id = ? AND f.value <> '' AND (f.label ILIKE '%serial%' OR f.label ILIKE '%service tag%' OR f.label ILIKE '%mac%')", client)) {
    if (!assets.has(f.asset_id)) continue;
    if (/serial|service tag/.test(f.label)) put(ids.serial, serialKey(f.value), f.asset_id);
    else for (const m of f.value.match(MACS) ?? []) put(ids.mac, macKey(m), f.asset_id);
  }
  return ids;
}

/** `backups`: the systems per backup record, by its id at the provider; null when they could not be read. A record that is
    not named and not covered by `leave` protects nothing any more. Returns what the run says about it, or ''. */
export async function linkBackups(db: DB, integrationId: string, backups: Map<string, System[] | null>, leave: (externalId: string) => boolean = () => false): Promise<string> {
  return await tx(db, async () => {
    // Virtual network cards have the same address on every machine, and cheap boards the same serial number.
    const seen = new Map<string, Set<string>>(), who = (s: System) => nameKey(s.names[0] ?? '');
    for (const s of [...backups.values()].flatMap((list) => list ?? [])) for (const k of [serialKey(s.serial), ...s.macs.map(macKey)]) if (k) seen.set(k, (seen.get(k) ?? new Set()).add(who(s)));
    const own = (k: string) => (k && seen.get(k)!.size === 1 ? k : '');

    const pools = new Map<string, Awaited<ReturnType<typeof machinesOf>>>(), made = new Map<string, Map<string, string>>(); let added = 0;
    for (const m of await all<Made>(db, 'SELECT asset_id, system_id, relation_id FROM backup_links WHERE integration_id = ?', integrationId)) made.set(m.asset_id, (made.get(m.asset_id) ?? new Map()).set(m.system_id, m.relation_id));
    for (const r of await all<{ external_id: string; id: string; company_id: string }>(db, 'SELECT l.external_id, a.id, a.company_id FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ?', integrationId)) {
      const systems = backups.get(r.external_id), old = made.get(r.id) ?? new Map<string, string>(), now = new Set<string>();
      if (systems === null || !systems && leave(r.external_id)) continue;
      if (systems?.length && !pools.has(r.company_id)) pools.set(r.company_id, await machinesOf(db, r.company_id));
      const pool = pools.get(r.company_id)!;
      for (const s of systems ?? []) {
        const tries = [pool.serial.get(own(serialKey(s.serial))), new Set(s.macs.flatMap((m) => [...(pool.mac.get(own(macKey(m))) ?? [])])), ...s.names.map((n) => pool.name.get(nameKey(n)))];
        const hit = tries.find((ids) => ids?.size === 1); if (hit) now.add([...hit][0]!);
      }
      for (const system of now) {
        if (old.has(system) || await one(db, "SELECT 1 AS x FROM relations WHERE a_type = 'asset' AND b_type = 'asset' AND (a_id = ? AND b_id = ? OR a_id = ? AND b_id = ?)", r.id, system, system, r.id)) continue;
        const relation = newId('rel'); added++;
        await run(db, "INSERT INTO relations (id, a_type, a_id, b_type, b_id, created_at) VALUES (?, 'asset', ?, 'asset', ?, ?)", relation, r.id, system, nowIso());
        await run(db, 'INSERT INTO backup_links (integration_id, asset_id, system_id, relation_id) VALUES (?, ?, ?, ?)', integrationId, r.id, system, relation);
      }
      for (const [system, relation] of old) if (!now.has(system)) {
        await run(db, 'DELETE FROM relations WHERE id = ?', relation);
        await run(db, 'DELETE FROM backup_links WHERE integration_id = ? AND asset_id = ? AND system_id = ?', integrationId, r.id, system);
      }
    }
    return added ? `${added} related to their records` : '';
  });
}
