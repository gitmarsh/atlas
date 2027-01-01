/* Slice C seed: racks and their occupied units. */
import type { SeedContext } from './seed-database.js';
import { list, num, text } from './c-util.js';

export default async function seedRacks({ db, seed, adminUserId }: SeedContext): Promise<void> {
  const ins = db.prepare('INSERT INTO racks (id, company_id, name, height, start, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insUnit = db.prepare('INSERT INTO rack_units (rack_id, unit, asset_id, label) VALUES (?, ?, ?, ?)');
  const at = '2026-05-30T02:22:00';
  for (const r of list(seed.racks)) {
    const id = text(r.id);
    await ins.run(id, text(r.company), text(r.name), num(r.height, 42), num(r.start, 1), at, at, adminUserId);
    for (const [unit, x] of Object.entries((r.units ?? {}) as Record<string, { a?: string; r?: string }>)) {
      // The prototype stores {a: assetId} or {r: label}; the API uses {assetId} / {label}.
      if (x.a) await insUnit.run(id, Number(unit), x.a, null);
      else if (x.r) await insUnit.run(id, Number(unit), null, x.r);
    }
  }
}
