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

export function tableExists(db: DB, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

export function recordTableExists(db: DB, type: RecordType): boolean {
  return tableExists(db, RECORD_TABLES[type]);
}

export function companyName(db: DB, companyId: string | null): string {
  if (!companyId || !tableExists(db, 'companies')) return '';
  const row = db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId) as { name: string } | undefined;
  return row?.name ?? '';
}

/** Name + company of any addressable record, or null when the record (or its slice's table) does not exist. */
export function recordInfo(db: DB, type: RecordType, id: string): RecordInfo | null {
  if (!recordTableExists(db, type)) return null;
  const row = db.prepare(`SELECT id, company_id, name FROM ${RECORD_TABLES[type]} WHERE id = ?`).get(id) as
    | { id: string; company_id: string | null; name: string }
    | undefined;
  if (!row) return null;
  const companyId = type === 'company' ? row.id : row.company_id;
  return { type, id, name: row.name, companyId, companyName: type === 'company' ? row.name : companyName(db, companyId) };
}

/** Throws 404 when the record does not exist or `user` may not see it. */
export function requireRecord(db: DB, user: SessionUser, type: RecordType, id: string): RecordInfo {
  const info = recordInfo(db, type, id);
  if (!info || !recordFilter(db, user)(type, id, info.companyId)) throw ApiError.notFound('Record');
  return info;
}

export function requireAdmin(req: FastifyRequest): void {
  if (req.user?.role !== 'admin') throw ApiError.forbidden('Administrator role required');
  if (req.user.scope) throw ApiError.forbidden('This API key is limited to one client');
}
