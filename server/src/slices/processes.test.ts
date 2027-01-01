import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('processes', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  const tasks = [
    { name: 'Prepare', desc: 'before', subs: ['Image', 'Join domain'] },
    { name: 'Verify', desc: '', subs: ['Email works'] },
  ];

  it('seeds processes with descriptions, tasks and the prototype run', async () => {
    const r = await get(t, '/api/companies/exampleco/processes');
    expect(r.json().items).toHaveLength(2);
    const onboarding = r.json().items.find((p: { id: string }) => p.id === '3c7602507009');
    expect(onboarding.desc).toMatch(/^Standard IT onboarding/);
    expect(onboarding.tasks).toHaveLength(4);
    expect(onboarding.tasks[0]).toMatchObject({ name: 'Prepare workstation', subs: expect.any(Array) });
    expect(onboarding.tasks[0].subs).toHaveLength(6);
    expect(onboarding).toMatchObject({ runs: 1, complete: 0 });
    const runs = await get(t, '/api/processes/3c7602507009/runs');
    expect(runs.json().items).toHaveLength(1);
    expect(runs.json().items[0]).toMatchObject({ by: 'Atlas', done: {}, completed: 0, percent: 0 });
    expect(runs.json().items[0].total).toBe(19);
  });

  it('creates a process and tracks a run to completion', async () => {
    const c = await post(t, '/api/companies/exampleco/processes', { name: 'Offboarding', desc: 'Reverse onboarding', tasks });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: 'Offboarding', runs: 0, complete: 0, company: 'exampleco' });
    expect(c.json().tasks[1].subs).toEqual(['Email works']);

    const run = await post(t, `/api/processes/${c.json().id}/runs`, {});
    expect(run.statusCode).toBe(201);
    expect(run.json()).toMatchObject({ process: c.json().id, by: 'Marshall Hearn', total: 3, completed: 0, percent: 0 });

    const tick = await post(t, `/api/processes/${c.json().id}/runs/${run.json().id}/tasks`, { taskKey: '0', subKey: 1, done: true });
    expect(tick.statusCode).toBe(200);
    expect(tick.json()).toMatchObject({ done: { '0.1': true }, completed: 1, percent: 33 });

    // whole task = every subtask
    const whole = await post(t, `/api/processes/${c.json().id}/runs/${run.json().id}/tasks`, { taskKey: '1', done: true });
    expect(whole.json().done).toEqual({ '0.1': true, '1.0': true });
    expect(whole.json().completed).toBe(2);

    const last = await post(t, `/api/processes/${c.json().id}/runs/${run.json().id}/tasks`, { taskKey: '0.0', done: true });
    expect(last.json()).toMatchObject({ completed: 3, percent: 100 });
    expect((await get(t, `/api/processes/${c.json().id}`)).json()).toMatchObject({ runs: 1, complete: 100 });

    // untick
    const untick = await post(t, `/api/processes/${c.json().id}/runs/${run.json().id}/tasks`, { taskKey: '0.0', done: false });
    expect(untick.json().done).toEqual({ '0.1': true, '1.0': true });
    expect((await get(t, `/api/processes/${c.json().id}`)).json().complete).toBe(0);

    // a second complete run gives 50%
    const run2 = (await post(t, `/api/processes/${c.json().id}/runs`, {})).json();
    await post(t, `/api/processes/${c.json().id}/runs/${run2.id}/tasks`, { taskKey: '0', done: true });
    await post(t, `/api/processes/${c.json().id}/runs/${run2.id}/tasks`, { taskKey: '1', done: true });
    expect((await get(t, `/api/processes/${c.json().id}`)).json().complete).toBe(50);

    // editing tasks drops stale ticks
    await put(t, `/api/processes/${c.json().id}`, { tasks: [tasks[0]!] });
    const after = await get(t, `/api/processes/${c.json().id}/runs`);
    const [newest, older] = after.json().items;
    expect(newest).toMatchObject({ done: { '0.0': true, '0.1': true }, completed: 2, total: 2, percent: 100 });
    expect(older).toMatchObject({ done: { '0.1': true }, completed: 1, total: 2, percent: 50 });

    // delete a run, then the process (and its runs)
    expect((await del(t, `/api/processes/${c.json().id}/runs/${run2.id}`)).statusCode).toBe(200);
    expect((await get(t, `/api/processes/${c.json().id}/runs`)).json().items).toHaveLength(1);
    expect((await del(t, `/api/processes/${c.json().id}`)).statusCode).toBe(200);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM process_runs WHERE process_id = ?').get(c.json().id)).toEqual({ n: 0 });
    expect((await get(t, `/api/processes/${c.json().id}`)).statusCode).toBe(404);
  });

  it('rejects ticks that name no task or subtask, and bad bodies', async () => {
    const c = (await post(t, '/api/companies/exampleco/processes', { name: 'Tiny', tasks })).json();
    const run = (await post(t, `/api/processes/${c.id}/runs`, {})).json();
    for (const body of [{ taskKey: '5', done: true }, { taskKey: '0', subKey: 9, done: true }, { taskKey: 'x', done: true }, { done: true }]) {
      const r = await post(t, `/api/processes/${c.id}/runs/${run.id}/tasks`, body);
      expect(r.statusCode).toBe(400);
    }
    expect((await post(t, `/api/processes/${c.id}/runs/nope/tasks`, { taskKey: '0', done: true })).statusCode).toBe(404);
    expect((await post(t, '/api/companies/nope/processes', { name: 'x', tasks: [] })).statusCode).toBe(404);
    const bad = await post(t, '/api/companies/exampleco/processes', { name: '', tasks: [{ name: '' }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details['tasks.0.name']).toBeTruthy();
  });

  it('reports completion across companies', async () => {
    const r = await get(t, '/api/global/process-completion');
    expect(r.json().items.map((p: { id: string }) => p.id)).toContain('3c7602507009');
    expect(r.json().items.every((p: { companyName: string }) => p.companyName === 'ExampleCo')).toBe(true);
  });
});
