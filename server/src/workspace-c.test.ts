import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeTestApp, type TestApp } from './slices/test-helpers.js';

/* Slice C collections in /api/workspace: passwords, vault, articles, processes, runs. */
describe('workspace: slice C collections', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('returns the seeded passwords, articles, processes and runs in the prototype shape', async () => {
    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.passwords.length).toBe(5);
    const pw = ws.passwords.find((p: { id: string }) => p.id === 'f19e7e5078d8');
    expect(pw).toMatchObject({ company: 'exampleco', name: 'Domain Admin (AD)', username: 'admin@example.local', asset: 'b950cad05d1e', hasPassword: false });
    expect(pw.password).toBeUndefined();
    expect(pw.createdBy).toBe('Marshall Hearn');

    expect(ws.articles.length).toBe(3);
    const art = ws.articles.find((a: { id: string }) => a.id === 'f60e8fa0aa38');
    expect(art).toMatchObject({ company: 'exampleco', folder: 'IT Procedures & Guides', public: false, archived: false, createdBy: 'Marshall Hearn' });
    expect(art.html).toContain('<');

    expect(ws.processes.length).toBe(2);
    const proc = ws.processes.find((p: { id: string }) => p.id === '3c7602507009');
    expect(proc).toMatchObject({ company: 'exampleco', runs: 1, complete: 0 });
    expect(proc.tasks.length).toBe(4);
    expect(typeof proc.tasks[0].name).toBe('string');
    expect(Array.isArray(proc.tasks[0].subs)).toBe(true);

    expect(ws.runs.length).toBe(1);
    expect(ws.runs[0]).toMatchObject({ process: '3c7602507009', by: 'HuduBot' });
    expect(ws.runs[0].done).toEqual({});
    expect(ws.vault).toEqual([]);
    expect(ws.websites).toEqual([expect.objectContaining({ id: 'web-1', company: 'exampleco', name: 'https://www.example.com', domainExpires: '2026-08-12' })]);
    expect(ws.networks).toEqual([expect.objectContaining({ id: 'net-1', cidr: '192.168.1.0/24', subnets: 0, assigned: 4, firstFree: '192.168.1.6', utilization: '2%' })]);
    expect(ws.racks.length).toBe(1);
    expect(ws.racks[0]).toMatchObject({ id: 'ba17d9eddc78', height: 42, start: 1 });
    expect(ws.racks[0].units['3']).toEqual({ a: 'b950cad05d1e' });
    expect(ws.racks[0].units['1']).toEqual({ r: 'Cable management / patch panels' });
  });

  it('reflects mutations made through the API', async () => {
    const made = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/passwords', payload: { name: 'Router admin', username: 'root', password: 's3cret', notes: 'n' } })).json();
    expect(made.hasPassword).toBe(true);
    const run = (await t.asAdmin({ method: 'POST', url: '/api/processes/3c7602507009/runs', payload: {} })).json();
    await t.asAdmin({ method: 'POST', url: `/api/processes/3c7602507009/runs/${run.id}/tasks`, payload: { taskKey: '0.0', done: true } });
    const arch = (await t.asAdmin({ method: 'POST', url: '/api/articles/f60e8fa0aa38/archive', payload: { archived: true } })).json();
    expect(arch.archived).toBe(true);
    await t.asAdmin({ method: 'POST', url: '/api/vault', payload: { name: 'Personal', username: 'me', password: 'x' } });

    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    const pw = ws.passwords.find((p: { id: string }) => p.id === made.id);
    expect(pw).toMatchObject({ hasPassword: true, company: 'exampleco', notes: 'n' });
    expect(pw.password).toBeUndefined();
    expect(ws.vault).toEqual([expect.objectContaining({ name: 'Personal', username: 'me', hasPassword: true })]);
    expect(ws.runs.length).toBe(2);
    expect(ws.runs.find((r: { id: string }) => r.id === run.id).done).toEqual({ '0.0': true });
    expect(ws.processes.find((p: { id: string }) => p.id === '3c7602507009').runs).toBe(2);
    expect(ws.articles.find((a: { id: string }) => a.id === 'f60e8fa0aa38').archived).toBe(true);
  });

  it('carries VLANs, subnets and the tracked address count', async () => {
    const vlan = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/vlans', payload: { name: 'Voice', tag: 20 } })).json();
    const sub = (await t.asAdmin({ method: 'POST', url: '/api/networks/net-1/subnets', payload: { cidr: '192.168.1.16/28', name: 'Printers' } })).json();
    const ws = (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json();
    expect(ws.vlans).toEqual([expect.objectContaining({ id: vlan.id, company: 'exampleco', name: 'Voice', tag: 20 })]);
    expect(ws.networks[0]).toMatchObject({ subnets: 1, tracked: 4, assigned: 20, subnetItems: [{ id: sub.id, cidr: '192.168.1.16/28', name: 'Printers' }] });
  });
});
