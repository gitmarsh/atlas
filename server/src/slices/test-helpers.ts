/* Shared setup for the slice C tests. */
import { makeTestApp, type TestApp } from '../test/app.js';

export { makeTestApp, type TestApp };

export async function post(t: TestApp, url: string, payload: Record<string, unknown> | unknown[] | string | undefined, token?: string) {
  const opts = { method: 'POST' as const, url, payload };
  return token ? await t.as(token, opts) : await t.asAdmin(opts);
}

export async function put(t: TestApp, url: string, payload: Record<string, unknown> | unknown[] | string | undefined) {
  return await t.asAdmin({ method: 'PUT', url, payload });
}

export async function get(t: TestApp, url: string) {
  return await t.asAdmin({ method: 'GET', url });
}

export async function del(t: TestApp, url: string) {
  return await t.asAdmin({ method: 'DELETE', url });
}
