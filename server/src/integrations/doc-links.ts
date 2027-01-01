/* What a record knows about its twin in a provider's documentation, for the page and for the routes that change it. */
import { all, run, type DB } from '../db.js';
import { ApiError } from '../http.js';
import type { Base, Mode } from './doc-merge.js';
import { configOf, type IntegrationRow } from './runner.js';

/** `fields`: the custom fields of a device ("node:12"), an organization or a location. */
export type DocKind = 'article' | 'document' | 'fields';
export type DocRecord = 'article' | 'asset';
export interface DocLink { integration_id: string; kind: DocKind; external_id: string; source_id: string; company_id: string | null; record_type: DocRecord; record_id: string; name: string; revision: string; base: string; clash: string; problem: string; pictures: string; resting: number; checked_at: string; template_id: string; /** 1: on a record that is there by itself. */ guest: number }

const modeOf = (m: unknown): Mode | null => (m === 'in' || m === 'out' || m === 'both' ? m : null);
export const docsMode = (i: Pick<IntegrationRow, 'config'>) => modeOf(configOf(i as IntegrationRow).docs);
export const fieldsMode = (i: Pick<IntegrationRow, 'config'>) => modeOf(configOf(i as IntegrationRow).fields);
export const kindMode = (i: Pick<IntegrationRow, 'config'>, kind: DocKind) => (kind === 'fields' ? fieldsMode(i) : docsMode(i));
/** Templates whose documents are not synced. A list of what stays out, so that a new template comes along by itself. */
export const templatesLeftOut = (config: Record<string, unknown>) => new Set(Array.isArray(config.docsSkip) ? config.docsSkip.map(String) : []);
/** Whether passwords in documents and custom fields come along. */
export const wantsSecrets = (i: Pick<IntegrationRow, 'config'>) => configOf(i as IntegrationRow).secrets === true;
export const baseOf = (l: DocLink) => JSON.parse(l.base) as Base;
export const clashOf = (l: Pick<DocLink, 'clash'>) => (l.clash ? (JSON.parse(l.clash) as string[]) : []);
/** A machine can have two: a document and its custom fields. The one that needs a person comes first. */
export const linksOf = (db: DB, type: DocRecord, id: string) => all<DocLink>(db, "SELECT * FROM doc_links WHERE record_type = ? AND record_id = ? ORDER BY clash = '', problem = '', kind", type, id);
export const linkOf = async (db: DB, type: DocRecord, id: string) => (await linksOf(db, type, id))[0] ?? null;

type Shown = Pick<DocLink, 'record_id' | 'clash' | 'problem' | 'kind' | 'external_id'> & { name: string; config: string; own: number };
const SHOWN = 'SELECT l.record_id, l.clash, l.problem, l.kind, l.external_id, i.name, i.config, CASE WHEN l.guest = 1 OR (l.kind = \'fields\' AND EXISTS (SELECT 1 FROM asset_links a WHERE a.asset_id = l.record_id)) THEN 1 ELSE 0 END AS own FROM doc_links l JOIN integrations i ON i.id = l.integration_id WHERE l.resting = 0 AND l.record_type = ?';
const shape = (r: Shown) => { const mode = kindMode(r, r.kind); return mode && { name: r.name, mode, clash: clashOf(r).length, problem: r.problem, /** An asset of its own: a device, or a location that has a record. */ device: r.own === 1 }; };
/** null for a record that is not synced, or whose connection has documentation turned off. */
export const docJson = async (db: DB, type: DocRecord, id: string) => (await docsJson(db, type, [id])).get(id) ?? null;
/** For many records at once. */
export async function docsJson(db: DB, type: DocRecord, ids: string[]) {
  const found = new Map<string, NonNullable<ReturnType<typeof shape>>[]>();
  for (const r of await all<Shown>(db, `${SHOWN} AND l.record_id IN (SELECT jsonb_array_elements_text(?::jsonb))`, type, JSON.stringify(ids))) { const s = shape(r); if (s) found.set(r.record_id, [...(found.get(r.record_id) ?? []), s]); }
  return new Map([...found].map(([id, list]) => [id, together(list)]));
}
function together(list: NonNullable<ReturnType<typeof shape>>[]) {
  return list.length ? { ...(list.find((x) => x.clash || x.problem) ?? list.find((x) => x.mode === 'in') ?? list[0]!), device: list.every((x) => x.device) } : null;
}
export const docJsonAll = async (db: DB, type: DocRecord) => new Map((await all<Shown>(db, SHOWN, type)).map((r) => [r.record_id, shape(r)]));

/** The connection that is right about the synced values of this record, when they are read-only copies. */
export const ownerOf = async (db: DB, type: string, id: string): Promise<string | null> => (type === 'article' || type === 'asset' ? (await all<Shown>(db, `${SHOWN} AND l.record_id = ?`, type, id)).map(shape).find((x) => x && x.mode === 'in')?.name ?? null : null);
/** `whole`: about the record itself. A device or a location is an asset of its own, only its custom fields are copies. */
export async function refuseCopy(db: DB, type: string, id: string, whole = false): Promise<void> {
  if (whole && type === 'asset' && (await docJson(db, 'asset', id))?.device) return;
  const by = await ownerOf(db, type, id);
  if (by) throw new ApiError(409, 'conflict', `This is a copy from ${by}. Change it there, and it changes here with the next sync`);
}

/** For the list of connections: how many need a person. */
export async function docState(db: DB, integrationId: string) {
  return await all<{ type: DocRecord; id: string; name: string; client: string | null; problem: string }>(db, `SELECT l.record_type AS type, l.record_id AS id, COALESCE(a.name, s.name) AS name, c.name AS client, l.problem FROM doc_links l
    LEFT JOIN articles a ON l.record_type = 'article' AND a.id = l.record_id LEFT JOIN assets s ON l.record_type = 'asset' AND s.id = l.record_id LEFT JOIN companies c ON c.id = COALESCE(a.company_id, s.company_id)
    WHERE l.integration_id = ? AND l.resting = 0 AND (l.clash <> '' OR l.problem <> '') AND COALESCE(a.id, s.id) IS NOT NULL ORDER BY COALESCE(a.name, s.name) COLLATE NOCASE LIMIT 500`, integrationId);
}
/** Its fields are not chosen any more. The values stay, as ordinary ones, and are found again when they are. */
export const restLink = (db: DB, l: DocLink) => run(db, 'UPDATE doc_links SET resting = 1 WHERE integration_id = ? AND kind = ? AND external_id = ?', l.integration_id, l.kind, l.external_id);
export const dropLink = (db: DB, l: DocLink) => run(db, 'DELETE FROM doc_links WHERE integration_id = ? AND kind = ? AND external_id = ?', l.integration_id, l.kind, l.external_id);
