/* Slice C seed: IPAM networks (no VLANs or subnets in the sample data). */
import type { SeedContext } from './seed-database.js';
import { list, text } from './c-util.js';

export default function seedNetworks({ db, seed, adminUserId }: SeedContext): void {
  const ins = db.prepare('INSERT INTO networks (id, company_id, name, cidr, description, vlan, notes, assigned, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const at = '2026-05-30T02:22:00';
  for (const n of list(seed.networks)) {
    const patched = n.id === 'net-1';
    ins.run(
      text(n.id), text(n.company), text(n.name), text(n.cidr), text(n.description), text(n.vlan),
      patched ? 'Primary office network. Device discovery is not part of this prototype.' : text(n.notes),
      patched ? 4 : 0, at, at, adminUserId,
    );
  }
}
