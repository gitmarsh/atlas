/* Shared setup for the slice C tests. */
import { makeTestApp, type TestApp } from '../test/app.js';

export { makeTestApp, type TestApp };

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
