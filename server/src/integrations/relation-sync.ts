/* What is related to what in NinjaOne, as relations between two records that both came from this connection.

   - A relation somebody made stays, whatever NinjaOne says. Only those the sync made go away with the ones there.
   - One that was deleted in Atlas does not come back.
   - Passwords and files that hang on something there (SECURE, ATTACHMENT) are not records from here, and their `value` is never looked at. */
import { all, newId, nowIso, run, tx, type DB } from '../db.js';
import { logActivity } from '../records.js';
import { get } from './adapters/ninjaone-api.js';
import { optional } from './adapters/assets.js';
import { CONTACT_ID, PLACE_ID } from './adapters/ninjaone-devices.js';
import { rows } from './http.js';
import { contextFor, type IntegrationRow } from './runner.js';

interface Related { entityType?: string; entityId?: number; relEntityType?: string; relEntityId?: number }
interface Link { pair: string; relation_id: string | null; made: number }
/** NinjaOne's type -> what the thing is called in asset_links or doc_links, before its id. */
const KIND: Record<string, string> = { NODE: '', LOCATION: PLACE_ID, CONTACT: CONTACT_ID, DOCUMENT: 'document:', KB_DOCUMENT: 'article:' };

export async function syncRelations(db: DB, integration: IntegrationRow) {
  const notes: string[] = [], id = integration.id;
  const list = await optional(notes)<Related[] | null>('relationships', async () => rows(await get(contextFor(integration), '/v2/related-items')) as Related[], null);
  if (!list) return { fetched: 0, upserted: 0, note: notes.join(', ') };
  return await tx(db, async () => {
    const links = new Map((await all<Link>(db, 'SELECT pair, relation_id, made FROM relation_links WHERE integration_id = ?', id)).map((l) => [l.pair, l]));
    // An empty answer looks like an app that sees too little, not like somebody who cleaned up everything.
    if (!list.length && links.size) return { fetched: 0, upserted: 0, note: 'NinjaOne returned no relationships, so those in Atlas were left alone' };
    const records = new Map([
      ...await all<{ id: string; ref: string }>(db, "SELECT l.external_id AS id, 'asset:' || a.id AS ref FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ?", id),
      ...await all<{ id: string; ref: string }>(db, "SELECT l.kind || ':' || l.external_id AS id, l.record_type || ':' || l.record_id AS ref FROM doc_links l WHERE l.integration_id = ? AND l.kind IN ('document', 'article') AND (EXISTS (SELECT 1 FROM assets WHERE l.record_type = 'asset' AND id = l.record_id) OR EXISTS (SELECT 1 FROM articles WHERE l.record_type = 'article' AND id = l.record_id))", id),
    ].map((r) => [r.id, r.ref]));
    const recordOf = (type: string | undefined, n: number | undefined) => (type !== undefined && Object.hasOwn(KIND, type) ? records.get(`${KIND[type]}${n}`) : undefined);
    const pairOf = (a: string, b: string) => [a, b].sort().join('|');
    const there = new Map((await all<{ id: string; a: string; b: string }>(db, "SELECT id, a_type || ':' || a_id AS a, b_type || ':' || b_id AS b FROM relations")).map((r) => [pairOf(r.a, r.b), r.id]));
    const n = { added: 0, gone: 0 }, wanted = new Set<string>(), ours = new Set(records.values());

    for (const r of list) {
      const a = recordOf(r.entityType, r.entityId), b = recordOf(r.relEntityType, r.relEntityId); if (!a || !b || a === b) continue;
      const pair = pairOf(a, b); if (wanted.has(pair)) continue; // often written down on both sides
      wanted.add(pair);
      if (links.has(pair)) continue;
      let relation = there.get(pair); const made = !relation;
      if (!relation) {
        const split = (ref: string) => { const at = ref.indexOf(':'); return [ref.slice(0, at), ref.slice(at + 1)]; };
        await run(db, 'INSERT INTO relations (id, a_type, a_id, b_type, b_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', (relation = newId('rel')), ...split(a), ...split(b), nowIso()); n.added++;
      }
      await run(db, 'INSERT INTO relation_links (integration_id, pair, relation_id, made) VALUES (?, ?, ?, ?)', id, pair, relation, made ? 1 : 0);
    }
    for (const l of links.values()) if (!wanted.has(l.pair)) {
      // Of a record that no longer belongs to this connection NinjaOne says nothing: its relation is an ordinary one by now.
      if (l.made && l.relation_id && l.pair.split('|').every((r) => ours.has(r))) { await run(db, 'DELETE FROM relations WHERE id = ?', l.relation_id); n.gone++; }
      await run(db, 'DELETE FROM relation_links WHERE integration_id = ? AND pair = ?', id, l.pair);
    }
    if (n.added) await logActivity(db, { actorName: integration.name, action: `imported ${n.added} ${n.added === 1 ? 'relationship' : 'relationships'} from`, title: 'NinjaOne' });
    return { fetched: list.length, upserted: n.added + n.gone, note: [n.added && `${n.added} added`, n.gone && `${n.gone} no longer in NinjaOne`].filter(Boolean).join(', ') || null };
  });
}
