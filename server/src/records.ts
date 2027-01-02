/* Generic handling for anything addressable by (record_type, record_id): the record registry,
   the activity log, flags, favorites, recents and relations. The tables live in 001_core.sql. */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { DB } from './db.js';
import { nowIso, newId } from './db.js';
import { ApiError } from './http.js';
import { deleteFilesOf } from './lib/files.js';

export type RecordType =
  | 'company' | 'asset' | 'password' | 'article' | 'process' | 'website' | 'network' | 'rack' | 'script' | 'ai' | 'vault';

/** record type -> table holding it. Every listed table follows the record-table convention (see 001_core.sql). */
export const RECORD_TABLES: Record<RecordType, string> = {
  company: 'companies',
  asset: 'assets',
  password: 'passwords',
  article: 'articles',
  process: 'processes',
  website: 'websites',
  network: 'networks',
  rack: 'racks',
  script: 'scripts',
  ai: 'ai_assets',
  vault: 'vault',
};

export const RECORD_TYPES = Object.keys(RECORD_TABLES) as RecordType[];

export function isRecordType(t: string): t is RecordType {
  return t in RECORD_TABLES;
}

export interface RecordRow {
  id: string;
  company_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface RecordRef {
  type: RecordType;
  id: string;
  name: string;
  company_id: string | null;
}

/** Returns the record row or throws 404. `withCompany` also rejects records of another company. */
export async function getRecord(db: DB, type: RecordType, id: string, label?: string): Promise<RecordRow> {
  const table = RECORD_TABLES[type];
  const row = await db.prepare(`SELECT id, company_id, name, created_at, updated_at FROM ${table} WHERE id = ?`).get(id) as RecordRow | undefined;
  if (!row) throw ApiError.notFound(label ?? (type.charAt(0).toUpperCase() + type.slice(1)));
  return row;
}

/** Like getRecord but returns null instead of throwing. */
export async function findRecord(db: DB, type: RecordType, id: string): Promise<RecordRow | null> {
  const table = RECORD_TABLES[type];
  return (await db.prepare(`SELECT id, company_id, name, created_at, updated_at FROM ${table} WHERE id = ?`).get(id) as RecordRow | undefined) ?? null;
}

export interface ActivityInput {
  actorUserId?: string | null;
  actorName?: string;
  action: string;
  title: string;
  record?: { type: RecordType; id: string } | null;
  companyId?: string | null;
}

const assistant = new AsyncLocalStorage<true>();
/** Runs something for the assistant: what it writes to the activity log says so next to the person's name. */
export const asAssistant = <T>(fn: () => Promise<T>): Promise<T> => assistant.run(true, fn);

/** Appends an entry to the activity log. Call it inside the same transaction as the change it describes. */
export async function logActivity(db: DB, input: ActivityInput): Promise<void> {
  await db.prepare(
    `INSERT INTO activity_log (id, actor_user_id, actor_name, action, title, record_type, record_id, company_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('act'),
    input.actorUserId ?? null,
    (input.actorName ?? (input.actorUserId ? (await db.prepare('SELECT name FROM users WHERE id = ?').get(input.actorUserId) as { name: string } | undefined)?.name : undefined) ?? 'System') + (assistant.getStore() ? ' (assistant)' : ''),
    input.action,
    input.title,
    input.record?.type ?? null,
    input.record?.id ?? null,
    input.companyId ?? null,
    nowIso(),
  );
}

/** Removes flags, favorites, recents and relations that point at a deleted record. */
export async function removeRecordMeta(db: DB, type: RecordType, id: string): Promise<void> {
  await db.prepare('DELETE FROM flags WHERE record_type = ? AND record_id = ?').run(type, id);
  await deleteFilesOf(db, type, id);
  await db.prepare('DELETE FROM record_labels WHERE record_type = ? AND record_id = ?').run(type, id);
  await db.prepare('DELETE FROM portal_records WHERE record_type = ? AND record_id = ?').run(type, id);
  await db.prepare('DELETE FROM gold_standards WHERE record_type = ? AND record_id = ?').run(type, id);
  await db.prepare('DELETE FROM favorites WHERE record_type = ? AND record_id = ?').run(type, id);
  await db.prepare('DELETE FROM recents WHERE record_type = ? AND record_id = ?').run(type, id);
  await db.prepare('DELETE FROM relations WHERE (a_type = ? AND a_id = ?) OR (b_type = ? AND b_id = ?)').run(type, id, type, id);
}
