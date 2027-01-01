import { expect, it } from 'vitest';
import { makeTestApp, post } from '../slices/test-helpers.js';
import { storeObjects } from './runner.js';

it('lets others have their turn while it stores a long list, and drops what is gone', async () => {
  const t = await makeTestApp(), id = (await post(t, '/api/admin/integrations', { provider: 'ninjaone', name: 'N', credentials: { clientId: 'c', clientSecret: 's' }, schedule: 'manual' })).json().id as string;
  const list = Array.from({ length: 5000 }, (_, i) => ({ externalId: `x${i}`, name: `App ${i}`, data: { i } })) as never[], count = () => (t.db.prepare("SELECT COUNT(*) n, MIN(name) first FROM integration_objects WHERE kind = 'software'").get());
  let turns = 0, on = true; const other = () => { turns++; if (on) setImmediate(other); }; setImmediate(other);
  expect(await storeObjects(t.db, id, 'software', list)).toBe(5000); on = false;
  expect(turns).toBeGreaterThan(3);
  await storeObjects(t.db, id, 'software', list.slice(4000));
  expect(await count()).toEqual({ n: 1000, first: 'App 4000' });
  await t.close();
});
