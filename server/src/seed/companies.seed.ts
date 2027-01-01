/* Sample companies and the asset layouts derived from the prototype's seed. Runs after the core seed. */
import { eachSeq } from '../lib/seq.js';
import type { SeedContext } from './seed-database.js';
import { nowIso } from '../db.js';
import { LAYOUT_GROUPS } from '../lib/layout-groups.js';
import { deriveLayoutFields, type SeedField } from '../lib/asset-fields.js';

export default async function seedCompanies({ db, seed, adminUserId, demo }: SeedContext): Promise<void> {
  const insCompany = db.prepare(
    `INSERT INTO companies (id, company_id, name, type, id_number, address, city, state, zip, phone, fax, website, notes, archived, created_at, updated_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const c of demo ? seed.companies : []) {
    const id = String(c.id);
    const created = typeof c.created === 'string' ? c.created : nowIso();
    await insCompany.run(
      id, id, String(c.name ?? ''), String(c.type ?? 'Client'), String(c.idNumber ?? ''), String(c.address ?? ''), String(c.city ?? ''), String(c.state ?? ''),
      String(c.zip ?? ''), String(c.phone ?? ''), String(c.fax ?? ''), String(c.website ?? ''), String(c.notes ?? ''), c.archived ? 1 : 0, created, created, 'Atlas',
    );
  }

  const adminName = (await db.prepare('SELECT name FROM users WHERE id = ?').get(adminUserId) as { name: string } | undefined)?.name ?? 'System';
  const insLayout = db.prepare(
    'INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, created_at, updated_at, created_by, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  await eachSeq(seed.layouts, async (l, i) => {
    const id = String(l.id);
    const first = seed.assets.find((a) => a.layout === id);
    const fields = first ? deriveLayoutFields(id, (first.fields ?? []) as SeedField[]) : (l.cols ?? []).map((label, n) => ({
      id: `fld_${id}_${n}`, label: String(label), section: null, type: 'text', wide: false, expiry: false,
    }));
    const now = nowIso();
    await insLayout.run(id, String(l.name), String(l.icon ?? 'circle'), String(l.desc ?? ''), i, JSON.stringify(l.cols ?? []), JSON.stringify(fields), now, now, adminName, LAYOUT_GROUPS[id] ?? '');
  });
}
