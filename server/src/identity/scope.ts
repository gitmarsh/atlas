/* An API key limited to one client: it may use the routes of that client and of its records, and the few that belong
   to nobody. Everything not named here is refused, so a new route is closed until somebody thinks about it. */
import type { FastifyRequest } from 'fastify';
import { one, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { isRecordType, RECORD_TABLES } from '../records.js';

/** First part of a route with a record's :id -> where to find its client. */
const TABLES: Record<string, string> = { assets: 'assets', passwords: 'passwords', articles: 'articles', processes: 'processes', websites: 'websites', networks: 'networks', racks: 'racks', scripts: 'scripts', ai: 'ai_assets', vlans: 'vlans', 'vlan-zones': 'vlan_zones', 'photo-folders': 'photo_folders' };
/** No client data, or cut down to the key's client by the handler itself. */
const OPEN = new Set(['/api/asset-layouts', '/api/labels', '/api/auth/me', '/api/openapi.json', '/api/search', '/api/companies', '/api/mcp', '/api/password-targets', '/api/global/passwords']);

export async function requireScope(db: DB, req: FastifyRequest): Promise<void> {
  const scope = req.user?.scope;
  if (!scope) return;
  const route = req.routeOptions.url ?? '', p = req.params as Record<string, string>, company = async (table: string, id: string) => (await one<{ c: string | null }>(db, `SELECT company_id AS c FROM ${table} WHERE id = ?`, id))?.c;
  const fine = async (): Promise<boolean> => {
    if (OPEN.has(route)) return req.method === 'GET' || route === '/api/mcp';
    if (route.startsWith('/api/companies/:cid')) return p.cid === scope;
    if (route.startsWith('/api/companies/:id')) return p.id === scope && req.method !== 'DELETE';
    if (route.startsWith('/api/records/:type/:id')) return !route.endsWith('/move') && isRecordType(p.type!) && p.type !== 'vault' && (p.type === 'company' ? p.id : await company(RECORD_TABLES[p.type], p.id!)) === scope;
    if (route.startsWith('/api/addresses/:id')) return (await one<{ c: string }>(db, 'SELECT n.company_id AS c FROM ip_addresses a JOIN networks n ON n.id = a.network_id WHERE a.id = ?', p.id!))?.c === scope;
    if (route.startsWith('/api/files/:id')) { const f = await one<{ t: string; i: string }>(db, 'SELECT record_type AS t, record_id AS i FROM files WHERE id = ?', p.id!); return !!f && isRecordType(f.t) && (f.t === 'company' ? f.i : await company(RECORD_TABLES[f.t], f.i)) === scope; }
    const m = /^\/api\/([\w-]+)\/:id/.exec(route);
    return !!m && !route.endsWith('/copy') && !route.startsWith('/api/articles/:id/versions') /* may be from its time at another client */ && !!TABLES[m[1]!] && await company(TABLES[m[1]!]!, p.id!) === scope;
  };
  if (!await fine()) throw ApiError.forbidden('This API key is limited to one client');
}
