/* The rules every provider's assets follow, without a provider. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { known, LAYOUTS, fact, source } from '../integrations/adapters/assets.js';
import { syncAssets, type Device } from '../integrations/asset-sync.js';
import type { IntegrationRow } from '../integrations/runner.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

let t: TestApp, row: IntegrationRow;
const connect = async (name: string) => { const r = await t.asAdmin({ method: 'POST', url: '/api/admin/integrations', payload: { provider: 'pax8', name, companyId: 'exampleco', credentials: { clientId: 'a', clientSecret: 'b' }, schedule: 'manual' } }); return await t.db.prepare('SELECT * FROM integrations WHERE id = ?').get(r.json().id) as unknown as IntegrationRow; };
beforeEach(async () => { t = await makeTestApp(); row = await connect('One'); });
afterEach(async () => await t.close());
const sync = (facts: Device['facts'], by = row) => syncAssets(t.db, by, 'Pax8', [source('c1', 'ExampleCo')], [{ id: 's1', sourceId: 'c1', name: 'Plan', layout: LAYOUTS.license, serial: 'SN-1', names: [], importable: true, facts }], { label: 'Pax8 status', section: 'Pax8' });
const field = async (label: string) => await t.db.prepare("SELECT f.value, f.expiry_date AS expires FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.name = 'Plan' AND f.label = ?").get(label) as { value: string; expires: string | null } | undefined;
const type = (label: string, value: string) => t.db.prepare("UPDATE asset_fields SET value = ? WHERE label = ? AND asset_id IN (SELECT id FROM assets WHERE name = 'Plan')").run(value, label);
const renewal = (v: string) => known('', 'Renewal Date', v, { type: 'date', expiry: true });

it('takes a value away when the provider says there is none any more', async () => {
  await sync([renewal('2027-03-01')]); expect(await field('Renewal Date')).toEqual({ value: '2027-03-01', expires: '2027-03-01' });
  expect((await sync([renewal('')])).upserted).toBe(1); expect(await field('Renewal Date')).toEqual({ value: '', expires: null });
  expect((await sync([renewal('')])).upserted).toBe(0);
  await sync([renewal('2028-03-01')]); expect((await field('Renewal Date'))!.value).toBe('2028-03-01');
});

it('leaves a value alone when there was no answer, or when somebody typed it', async () => {
  await sync([renewal('2027-03-01')]); await sync([fact('', 'Renewal Date', '')]); expect((await field('Renewal Date'))!.value).toBe('2027-03-01');
  await type('Renewal Date', '2029-01-01'); await sync([renewal('')]); expect((await field('Renewal Date'))!.value).toBe('2029-01-01');
});

it('does not add a field for a value that never was', async () => {
  await sync([known('Extra', 'Never there', '')]); expect(await field('Never there')).toBeUndefined();
});

it('hands the field to another connection once it has nothing to say', async () => {
  const two = await connect('Two'); await sync([known('', 'Vendor', 'A')]); await sync([fact('', 'Serial Number', 'SN-1')]);
  await sync([known('', 'Vendor', 'B')], two); expect((await field('Vendor'))!.value).toBe('A');
  await sync([known('', 'Vendor', '')]); await sync([known('', 'Vendor', 'B')], two); expect((await field('Vendor'))!.value).toBe('B');
});
