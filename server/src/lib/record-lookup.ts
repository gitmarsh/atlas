/* Record lookups that work across slices: tables owned by another slice may not exist yet in a
   given checkout, so every cross-table read first checks `sqlite_master`. */
import type { FastifyRequest } from 'fastify';
import type { SessionUser } from '../auth.js';
import { ApiError } from '../http.js';
import { recordFilter } from '../identity/access.js';
import { RECORD_TABLES, type RecordType } from '../records.js';
import type { DB } from '../db.js';

export interface RecordInfo {
  type: RecordType;
  id: string;
  name: string;
  companyId: string | null;
  companyName: string;
}

export async function tableExists(db: DB, table: string): Promise<boolean> {
  return await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

export async function recordTableExists(db: DB, type: RecordType): Promise<boolean> {
  return await tableExists(db, RECORD_TABLES[type]);
}

export async function companyName(db: DB, companyId: string | null): Promise<string> {
  if (!companyId || !await tableExists(db, 'companies')) return '';
  const row = await db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId) as { name: string } | undefined;
  return row?.name ?? '';
}

/** Name + company of any addressable record, or null when the record (or its slice's table) does not exist. */
export async function recordInfo(db: DB, type: RecordType, id: string): Promise<RecordInfo | null> {
  if (!await recordTableExists(db, type)) return null;
  const row = await db.prepare(`SELECT id, company_id, name FROM ${RECORD_TABLES[type]} WHERE id = ?`).get(id) as
    | { id: string; company_id: string | null; name: string }
    | undefined;
  if (!row) return null;
  const companyId = type === 'company' ? row.id : row.company_id;
  return { type, id, name: row.name, companyId, companyName: type === 'company' ? row.name : await companyName(db, companyId) };
}

/** Throws 404 when the record does not exist or `user` may not see it. */
export async function requireRecord(db: DB, user: SessionUser, type: RecordType, id: string): Promise<RecordInfo> {
  const info = await recordInfo(db, type, id);
  if (!info || !(await recordFilter(db, user))(type, id, info.companyId)) throw ApiError.notFound('Record');
  return info;
}

export function requireAdmin(req: FastifyRequest): void {
  if (req.user?.role !== 'admin') throw ApiError.forbidden('Administrator role required');
  if (req.user.scope) throw ApiError.forbidden('This API key is limited to one client');
}
