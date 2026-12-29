/* Sample assets (keeping the seed ids so flags, recents and rack placements still resolve), flags and recents. */
import type { SeedContext } from './seed-database.js';
import { newId, nowIso } from '../db.js';
import { parseDateValue, type SeedField } from '../lib/asset-fields.js';
import type { LayoutField } from '../lib/asset-fields.js';

export default function seedAssets({ db, seed, adminUserId }: SeedContext): void {
  const layoutFields = new Map<string, Map<string, LayoutField>>();
  for (const row of db.prepare('SELECT id, fields FROM asset_layouts').all() as { id: string; fields: string }[]) {
    const fields = JSON.parse(row.fields) as LayoutField[];
    layoutFields.set(row.id, new Map(fields.map((f) => [f.label, f])));
  }
  const now = nowIso();
  const insAsset = db.prepare('INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insField = db.prepare('INSERT INTO asset_fields (id, asset_id, position, heading, label, value, full, href, html, field_id, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');

  for (const a of seed.assets) {
    const layoutId = String(a.layout);
    const created = typeof a.created === 'string' ? a.created : now;
    insAsset.run(String(a.id), String(a.company ?? ''), layoutId, String(a.name ?? ''), created, typeof a.updated === 'string' ? a.updated : created, String(a.createdBy ?? 'HuduBot'));
    const byLabel = layoutFields.get(layoutId);
    ((a.fields ?? []) as SeedField[]).forEach((f0, i) => {
      const f = f0;
      if (f.h) { insField.run(newId('af'), String(a.id), i, f.h, null, '', 0, null, null, null, null); return; }
      const label = String(f.l ?? '');
      const value = String(f.v ?? '');
      const field = byLabel?.get(label);
      const expiry = field?.expiry ? parseDateValue(value) : null;
      const href = !f.html && /^https?:\/\/\S+$/.test(value) ? value : (f.href ?? null);
      insField.run(newId('af'), String(a.id), i, null, label, value, f.full || f.html ? 1 : 0, href, f.html ?? null, field?.id ?? null, expiry);
    });
    for (const c of (a.comments ?? []) as { who: string; text: string; at?: string }[]) {
      db.prepare('INSERT INTO asset_comments (id, asset_id, who, text, created_at) VALUES (?, ?, ?, ?, ?)').run(newId('cmt'), String(a.id), c.who, c.text, c.at ?? created);
    }
  }

  const insFlag = db.prepare('INSERT INTO flags (id, record_type, record_id, flag_type_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const f of seed.flags) {
    insFlag.run(String(f.id), String(f.type), String(f.record), String(f.flag), String(f.desc ?? ''), String(f.by ?? 'HuduBot'), typeof f.date === 'string' ? f.date : now);
  }

  const insRecent = db.prepare('INSERT INTO recents (user_id, record_type, record_id, visits, updated_at) VALUES (?, ?, ?, 1, ?)');
  seed.recents.forEach((r, i) => insRecent.run(adminUserId, String(r.type), String(r.id), new Date(Date.now() - (seed.recents.length - i) * 60000).toISOString()));
}
