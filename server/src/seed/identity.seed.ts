/* Slice A seed: dev password for the admin, default group, settings defaults, admin lists, integrations, activity log. */
import { hashPasswordSync } from '../identity/crypto.js';
import { defaultSettings } from '../identity/shared.js';
import { eachSeq } from '../lib/seq.js';
import type { SeedContext } from './seed-database.js';

export default async function seedIdentity({ db, seed, adminUserId, demo }: SeedContext): Promise<void> {
  const now = new Date().toISOString();

  // The sample administrator's password. Without `demo` there is no such account.
  if (demo) await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPasswordSync('atlas-dev'), adminUserId);

  // Admin > Groups: the prototype ships one "Default Group" with no members.
  await db.prepare('INSERT INTO groups (id, name, type, created_at) VALUES (?, ?, ?, ?)').run('grp-default', 'Default Group', 'allow', '2026-05-30');

  // Admin > Settings: the defaults app-more.js installs on first load.
  const more = seed.SEED_MORE as { frameSources?: string[]; lists?: { name: string; items: number }[] };
  const integrations = seed.integrations as { name: string; next?: string }[];
  const activity = seed.activity as { who?: string; title?: string; action?: string; at?: string; type?: string; id?: string; company?: string }[];
  await db.prepare('INSERT INTO settings (section, value, updated_at, updated_by) VALUES (?, ?, ?, ?)')
    .run('general', JSON.stringify({ ...defaultSettings('general'), instance: demo ? seed.instance : 'Atlas' }), now, adminUserId || null);
  await db.prepare('INSERT INTO settings (section, value, updated_at, updated_by) VALUES (?, ?, ?, ?)')
    .run('security', JSON.stringify(defaultSettings('security', more.frameSources ?? [])), now, adminUserId || null);
  await db.prepare('INSERT INTO settings (section, value, updated_at, updated_by) VALUES (?, ?, ?, ?)')
    .run('design', JSON.stringify(defaultSettings('design')), now, adminUserId || null);

  // Admin > Lists (ids list-0 … as in the prototype).
  // Their items come from migration 122.
  await eachSeq((more.lists ?? []), async (l, i) => {
    await db.prepare('INSERT INTO lists (id, name, items, created_at) VALUES (?, ?, 0, ?) ON CONFLICT DO NOTHING').run(`list-${i}`, l.name, '2026-05-30T00:00:00.000Z');
  });

  if (!demo) return;
  // Integrations shown as active on the dashboard.
  await eachSeq(integrations, async (i, n) => {
    await db.prepare('INSERT INTO integrations (id, name, provider, next_run, created_at) VALUES (?, ?, ?, ?, ?)').run(`int-${n + 1}`, i.name, 'ninjaone', i.next ?? null, now);
  });

  // Activity history (actor_user_id only when the actor is the seeded admin).
  await eachSeq(activity, async (e, i) => {
    await db.prepare(
      `INSERT INTO activity_log (id, actor_user_id, actor_name, action, title, record_type, record_id, company_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(`seed-act-${i}`, e.who === seed.user.name ? adminUserId : null, e.who ?? 'System', e.action ?? '', e.title ?? '', e.type ?? null, e.id ?? null, e.company ?? null, e.at ?? now);
  });
}
