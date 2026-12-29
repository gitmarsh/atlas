/* Helpers shared by the slice C route files (passwords, vault, KB, processes, websites, IPAM, racks). */
import type { DB } from '../db.js';
import { ApiError } from '../http.js';
import type { FastifyRequest } from 'fastify';
import { logActivity, type RecordType } from '../records.js';

/** 409 for a request that clashes with existing data. */
export function conflict(message: string): ApiError {
  return new ApiError(409, 'conflict', message);
}

/** Path parameters used by the slice C routes, typed. */
export interface Params {
  cid: string;
  id: string;
  runId: string;
  sid: string;
}
export function params(req: FastifyRequest): Params {
  return req.params as Params;
}
export function query(req: FastifyRequest): Record<string, string | undefined> {
  return req.query as Record<string, string | undefined>;
}

export function tableExists(db: DB, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

/** Returns the company row or throws 404. */
export function requireCompany(db: DB, id: string): { id: string; name: string } {
  const row = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(id) as { id: string; name: string } | undefined;
  if (!row) throw ApiError.notFound('Company');
  return row;
}

export function companyName(db: DB, id: string | null): string | null {
  if (!id) return null;
  return (db.prepare('SELECT name FROM companies WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? null;
}

export function assetName(db: DB, id: string | null): string | null {
  if (!id || !tableExists(db, 'assets')) return null;
  return (db.prepare('SELECT name FROM assets WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? null;
}

/** Throws when `assetId` names no asset of this client. An asset of another client reads the same as one that does not exist. */
export function requireAsset(db: DB, assetId: string | null | undefined, companyId: string): void {
  if (!assetId) return;
  if (!db.prepare('SELECT 1 FROM assets WHERE id = ? AND company_id = ?').get(assetId, companyId)) throw ApiError.notFound('Asset');
}

/** Names of the standard record columns every slice C table shares. */
export function meta(row: { created_at: string; updated_at: string; created_by: string | null }, createdBy: string | null) {
  return { created: row.created_at, updated: row.updated_at, createdBy: row.created_by ? createdBy : null };
}

export function creatorName(db: DB, createdById: string | null): string | null {
  if (!createdById) return null;
  return (db.prepare('SELECT name FROM users WHERE id = ?').get(createdById) as { name: string } | undefined)?.name ?? null;
}

export interface ActivityEntry {
  action: string;
  title: string;
  record?: { type: RecordType; id: string } | null;
  companyId?: string | null;
}

/** Writes an activity entry for the signed-in user. Call inside the transaction of the change. */
export function log(db: DB, req: FastifyRequest, entry: ActivityEntry): void {
  logActivity(db, {
    actorUserId: req.user?.id ?? null,
    actorName: req.user?.name ?? 'System',
    action: entry.action,
    title: entry.title,
    record: entry.record ?? null,
    companyId: entry.companyId ?? null,
  });
}
