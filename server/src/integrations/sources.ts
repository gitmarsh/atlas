/* What a connection offers for mapping (Bitwarden collections and folders, NinjaOne organizations) and the client
   each one belongs to. Nothing is imported from a source without a client. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { logActivity } from '../records.js';

export type SourceKind = 'collection' | 'folder' | 'organization';
export interface SourceRow { integration_id: string; kind: SourceKind; external_id: string; organization_id: string | null; name: string; items: number; client_id: string | null; is_home: number }
export interface SourceInput { kind: SourceKind; id: string; name: string; items: number; organizationId?: string | null }

export async function sources(db: DB, integrationId: string): Promise<SourceRow[]> {
  return await all<SourceRow>(db, 'SELECT * FROM integration_sources WHERE integration_id = ? ORDER BY kind, name COLLATE NOCASE', integrationId);
}

/** Stores what the provider has now, drops what is gone, and returns the client per "kind:id". */
export async function refreshSources(db: DB, integrationId: string, now: SourceInput[]): Promise<Map<string, string | null>> {
  const upsert = db.prepare(`INSERT INTO integration_sources (integration_id, kind, external_id, organization_id, name, items) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (integration_id, kind, external_id) DO UPDATE SET name = excluded.name, organization_id = excluded.organization_id, items = excluded.items`);
  for (const s of now) await upsert.run(integrationId, s.kind, s.id, s.organizationId ?? null, s.name, s.items);
  const seen = new Set(now.map((s) => `${s.kind}:${s.id}`));
  const clients = new Map<string, string | null>();
  for (const s of await sources(db, integrationId)) {
    const key = `${s.kind}:${s.external_id}`;
    if (seen.has(key)) clients.set(key, s.client_id);
    else await run(db, 'DELETE FROM integration_sources WHERE integration_id = ? AND kind = ? AND external_id = ?', integrationId, s.kind, s.external_id);
  }
  return clients;
}

/** For the mapping dialog. `perThing`: the sources are devices, not customers, so a client's name anywhere in theirs counts.
    An unmapped source named like a client ("Clients/Acme") carries that as a suggestion. */
export async function sourcesJson(db: DB, integrationId: string, perThing = false) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const companies = (await all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies ORDER BY created_at, id')).map((c) => ({ id: c.id, key: norm(c.name) }));
  const spaced = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `, inside = perThing ? (await all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies WHERE archived = 0 ORDER BY created_at, id')).filter((c) => spaced(c.name).trim().length > 3).sort((a, b) => b.name.length - a.name.length) : [];
  const list = await sources(db, integrationId), alone = new Set(list.map((s) => s.organization_id).filter(Boolean)).size < 2;
  return list.map((s) => {
    // The innermost name counts first. One organization that holds everything says nothing about whose a collection is.
    const parts = s.kind === 'organization' ? [norm(s.name)] : (alone ? s.name.replace(/^.*? \/ /, '') : s.name).split('/').map(norm).reverse();
    return { kind: s.kind, id: s.external_id, name: s.name, items: s.items, companyId: s.client_id, ...(s.kind === 'organization' ? {} : { home: s.is_home === 1 }), suggestedCompanyId: s.client_id ? null : parts.map((p) => companies.find((c) => c.key && c.key === p)?.id).find(Boolean) ?? inside.find((c) => spaced(s.name).includes(spaced(c.name)))?.id ?? null };
  });
}

export interface Mapping { kind: string; id: string; companyId: string | null; /** Create a client named like the source. */ create?: boolean; /** Passwords of the client that are made in Atlas go here. */ home?: boolean }

export async function mapSources(db: DB, integrationId: string, items: Mapping[], user: { id: string; name: string }): Promise<void> {
  await tx(db, async () => {
    for (const i of items) {
      const source = await one<SourceRow>(db, 'SELECT * FROM integration_sources WHERE integration_id = ? AND kind = ? AND external_id = ?', integrationId, i.kind, i.id);
      if (!source) throw ApiError.notFound(i.kind === 'organization' ? 'Organization' : 'Collection');
      if (i.companyId && !await one(db, 'SELECT id FROM companies WHERE id = ?', i.companyId)) throw ApiError.notFound('Company');
      const client = i.create ? await createClient(db, source.name, user) : i.companyId;
      if (i.home !== undefined) await run(db, 'UPDATE integration_sources SET is_home = ? WHERE integration_id = ? AND kind = ? AND external_id = ?', i.home && client ? 1 : 0, integrationId, i.kind, i.id);
      if (client === source.client_id) continue;
      await run(db, 'UPDATE integration_sources SET client_id = ? WHERE integration_id = ? AND kind = ? AND external_id = ?', client, integrationId, i.kind, i.id);
      // A new client is a fresh start: assets deleted under the old one may be imported again.
      await run(db, 'DELETE FROM asset_links WHERE integration_id = ? AND source_id = ? AND asset_id IS NULL', integrationId, i.id);
    }
  });
}

async function createClient(db: DB, name: string, user: { id: string; name: string }): Promise<string> {
  const same = await one<{ id: string }>(db, 'SELECT id FROM companies WHERE LOWER(name) = LOWER(?)', name);
  if (same) return same.id;
  const id = newId('cmp'), now = nowIso();
  await run(db, 'INSERT INTO companies (id, company_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', id, id, name, now, now, user.name);
  await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'created', title: name, record: { type: 'company', id }, companyId: id });
  return id;
}
