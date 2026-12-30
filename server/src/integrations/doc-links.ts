/* What a record knows about its twin in a provider's documentation, for the page and for the routes that change it. */
import { all, one, run, type DB } from '../db.js';
import { ApiError } from '../http.js';
import type { Base, Mode } from './doc-merge.js';
import { configOf, type IntegrationRow } from './runner.js';

export type DocKind = 'article' | 'document';
export type DocRecord = 'article' | 'asset';
export interface DocLink { integration_id: string; kind: DocKind; external_id: string; source_id: string; record_type: DocRecord; record_id: string; name: string; revision: string; base: string; clash: string; problem: string; pictures: string; checked_at: string }

export const docsMode = (i: Pick<IntegrationRow, 'config'>): Mode | null => { const m = configOf(i as IntegrationRow).docs; return m === 'in' || m === 'out' || m === 'both' ? m : null; };
export const baseOf = (l: DocLink) => JSON.parse(l.base) as Base;
export const clashOf = (l: Pick<DocLink, 'clash'>) => (l.clash ? (JSON.parse(l.clash) as string[]) : []);
export const linkOf = (db: DB, type: DocRecord, id: string) => one<DocLink>(db, 'SELECT * FROM doc_links WHERE record_type = ? AND record_id = ?', type, id) ?? null;

type Shown = Pick<DocLink, 'record_id' | 'clash' | 'problem' | 'kind' | 'source_id'> & { name: string; config: string };
const SHOWN = 'SELECT l.record_id, l.clash, l.problem, l.kind, l.source_id, i.name, i.config FROM doc_links l JOIN integrations i ON i.id = l.integration_id WHERE l.record_type = ?';
const shape = (r: Shown) => { const mode = docsMode(r); return mode && { name: r.name, mode, clash: clashOf(r).length, problem: r.problem }; };
/** null for a record that is not synced, or whose connection has documentation turned off. */
export const docJson = (db: DB, type: DocRecord, id: string) => { const r = one<Shown>(db, `${SHOWN} AND l.record_id = ?`, type, id); return r ? shape(r) : null; };
export const docJsonAll = (db: DB, type: DocRecord) => new Map(all<Shown>(db, SHOWN, type).map((r) => [r.record_id, shape(r)]));

/** The connection that is right about this record, when it is a read-only copy. */
export const ownerOf = (db: DB, type: string, id: string): string | null => { const j = type === 'article' || type === 'asset' ? docJson(db, type, id) : null; return j?.mode === 'in' ? j.name : null; };
export function refuseCopy(db: DB, type: string, id: string): void {
  const by = ownerOf(db, type, id);
  if (by) throw new ApiError(409, 'conflict', `This is a copy from ${by}. Change it there, and it changes here with the next sync`);
}

/** For the list of connections: how many need a person. */
export function docState(db: DB, integrationId: string) {
  return all<{ type: DocRecord; id: string; name: string; client: string | null; problem: string }>(db, `SELECT l.record_type AS type, l.record_id AS id, COALESCE(a.name, s.name) AS name, c.name AS client, l.problem FROM doc_links l
    LEFT JOIN articles a ON l.record_type = 'article' AND a.id = l.record_id LEFT JOIN assets s ON l.record_type = 'asset' AND s.id = l.record_id LEFT JOIN companies c ON c.id = COALESCE(a.company_id, s.company_id)
    WHERE l.integration_id = ? AND (l.clash <> '' OR l.problem <> '') AND COALESCE(a.id, s.id) IS NOT NULL ORDER BY name COLLATE NOCASE LIMIT 500`, integrationId);
}
export const dropLink = (db: DB, l: DocLink) => run(db, 'DELETE FROM doc_links WHERE integration_id = ? AND kind = ? AND external_id = ?', l.integration_id, l.kind, l.external_id);
