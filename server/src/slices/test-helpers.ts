/* Shared setup for the slice C tests. */
import type { TestApp } from '../test/app.js';
import { makeTestApp as base } from '../test/app.js';

function has(t: TestApp, table: string): boolean {
  return t.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

/** An in-memory seeded app. Until slice B lands, minimal `companies` and `assets` tables stand in for its. */
export async function makeTestApp(): Promise<TestApp> {
  const t = await base();
  if (!has(t, 'companies')) {
    t.db.exec('CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)');
    t.db.prepare('INSERT INTO companies (id, name) VALUES (?, ?)').run('exampleco', 'ExampleCo');
  }
  if (!has(t, 'assets')) {
    t.db.exec('CREATE TABLE assets (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NULL)');
    t.db.prepare('INSERT INTO assets (id, company_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('b950cad05d1e', 'exampleco', 'SRV-DC01 (Domain Controller)', '2026-05-30T02:22:00', '2026-05-30T02:22:00');
  }
  return t;
}

export function post(t: TestApp, url: string, payload: Record<string, unknown> | unknown[] | string | undefined, token?: string) {
  const opts = { method: 'POST' as const, url, payload };
  return token ? t.as(token, opts) : t.asAdmin(opts);
}

export function put(t: TestApp, url: string, payload: Record<string, unknown> | unknown[] | string | undefined) {
  return t.asAdmin({ method: 'PUT', url, payload });
}

export function get(t: TestApp, url: string) {
  return t.asAdmin({ method: 'GET', url });
}

export function del(t: TestApp, url: string) {
  return t.asAdmin({ method: 'DELETE', url });
}
