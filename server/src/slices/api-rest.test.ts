/* Pax8 and Temp Stick against made-up answers in the shapes of the vendors' own documentation. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toDevice } from '../integrations/adapters/tempstick.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, seen: URL[];
beforeEach(async () => { t = await makeTestApp(); seen = []; });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object): Promise<Rec> => (await t.asAdmin({ method, url, ...(payload ? { payload } : {}) })).json();
const syncOf = async (id: string): Promise<Rec> => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0];
const connect = async (provider: string, credentials: object): Promise<string> => (await call('POST', '/api/admin/integrations', { provider, credentials, companyId: 'exampleco', schedule: 'manual' })).id;
const assets = async (): Promise<Rec> => Object.fromEntries(((await call('GET', '/api/workspace')).assets as Rec[]).filter((a) => a.synced).map((a) => [a.name, { id: a.id, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) }]));
const paths = (part: string) => seen.filter((u) => u.pathname.includes(part)).map((u) => u.pathname);
const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);

describe('Pax8', () => {
  const sub = (id: string, name: string, o: Rec = {}): Rec => ({ id, companyId: 'co1', productId: `p-${name}`, quantity: 5, price: 22, partnerCost: 17.77, currencyCode: 'USD', productName: name, billingTerm: 'Monthly', status: 'Active', startDate: '2026-06-01T08:30:00Z', createdDate: '2024-03-05', billingStart: '2026-06-01', ...o });
  const committed = (days: number) => ({ commitmentTerm: { id: 'ct1', term: '1-Year', endDate: `${day(days)}T00:00:00Z` } });
  const rule = (o: Rec = {}): Rec => ({ id: 'ct1', term: '1-Year', autoRenew: true, renewalWindowDaysBeforeTermEnd: 30, renewalWindowDaysAfterTermEnd: 7, allowForQuantityIncrease: true, allowForQuantityDecrease: false, allowForEarlyCancellation: false, cancellationFeeApplied: false, isTransferable: false, ...o });
  let subs: Rec[], routes: Record<string, unknown>;
  beforeEach(() => {
    subs = [sub('s1', 'M365', committed(100)), sub('s2', 'M365', { ...committed(200), billingTerm: 'Annual' }), sub('s3', 'Mail')];
    routes = {
      '/v1/products/p-M365': { id: 'p-M365', name: 'M365', vendorName: 'Microsoft', sku: 'MST-1', vendorSku: 'CFQ7', requiresCommitment: true }, '/v1/products/p-Mail': { id: 'p-Mail', name: 'Mail', vendorName: 'Proofpoint', sku: 'PP-1' },
      '/v1/products/p-M365/dependencies': { commitmentDependencies: [rule({ id: 'other', term: '3-Year', autoRenew: false }), rule()], productDependencies: [] },
    };
    vi.stubGlobal('fetch', async (u: URL | string) => {
      const url = new URL(String(u)); seen.push(url);
      const a = url.pathname === '/v1/token' ? { access_token: 't' } : url.pathname === '/v1/companies' ? { content: [{ id: 'co1', name: 'ExampleCo' }], page: { totalPages: 1 } } : url.pathname === '/v1/subscriptions' ? { content: subs, page: { totalPages: 1 } } : routes[url.pathname];
      return typeof a === 'number' ? new Response(JSON.stringify({ message: 'no' }), { status: a }) : new Response(JSON.stringify(a ?? { message: 'Product not found' }), { status: a ? 200 : 404 });
    });
  });
  const start = () => connect('pax8', { clientId: `a-${Math.random()}`, clientSecret: 'b' });
  const M = 'M365', only = (...list: Rec[]) => { subs = list; };

  it('tells what was bought, from whom, and when it can be changed', async () => {
    only(sub('s1', M, committed(100)), sub('s3', 'Mail')); const run = await syncOf(await start()), a = await assets();
    expect(run).toMatchObject({ status: 'ok', note: '2 added' });
    expect(a[M]).toMatchObject({ 'License Type': '1-Year, billed monthly', Vendor: 'Microsoft', 'Vendor SKU': 'CFQ7', 'Pax8 SKU': 'MST-1', 'Bought through': 'Pax8', 'Client price': '22.00 USD, billed monthly', 'Renewal Date': day(100), 'Subscribed since': '2024-03-05',
      'Renews automatically': 'Yes', 'Change window': `${day(70)} to ${day(107)} (30 days before and 7 days after the term ends)`, 'Cancellation terms': 'Cannot be cancelled before the term ends. Seats cannot be reduced during the term', 'Pax8 status': 'Active' });
    for (const old of ['Cost', 'Start date', 'Ends on']) expect(a[M]).not.toHaveProperty(old);
    expect(a.Mail).toMatchObject({ 'License Type': 'Billed monthly', Vendor: 'Proofpoint' });
    for (const none of ['Renewal Date', 'Renews automatically', 'Change window', 'Vendor SKU']) expect(a.Mail).not.toHaveProperty(none);
    expect(JSON.stringify(await t.db.prepare('SELECT value FROM asset_fields').all())).not.toContain('17.77');
  });

  it('asks once per product, and in a fixed order', async () => {
    await syncOf(await start());
    expect(paths('/products/').sort()).toEqual(['/v1/products/p-M365', '/v1/products/p-M365/dependencies', '/v1/products/p-Mail']);
    expect(seen.filter((u) => /companies|subscriptions/.test(u.pathname)).map((u) => u.searchParams.get('sort'))).toEqual(['name', 'createdDate,asc']);
  });

  it('asks for no product while nothing belongs to a client', async () => {
    const id = (await call('POST', '/api/admin/integrations', { provider: 'pax8', credentials: { clientId: 'z', clientSecret: 'b' }, schedule: 'manual' })).id;
    expect((await syncOf(id)).note).toBe('3 not mapped to a client'); expect(paths('/products/')).toEqual([]);
  });

  it('takes the renewal date away when a subscription is cancelled or converted, and says so', async () => {
    only(sub('s1', M, committed(100)), sub('s3', 'Mail', committed(50))); const id = await start(); await syncOf(id);
    only(sub('s1', M, { ...committed(100), status: 'Cancelled', endDate: '2026-11-30' }), sub('s3', 'Mail', { ...committed(50), status: 'Converted' })); await syncOf(id);
    const a = await assets();
    expect(a[M]).toMatchObject({ 'Pax8 status': 'Cancelled (ended 2026-11-30)', 'Subscription state': 'Cancelled' }); expect(a.Mail['Pax8 status']).toBe('Converted');
    for (const x of [M, 'Mail']) for (const f of ['Renewal Date', 'Ends on', 'Renews automatically', 'Change window']) expect(a[x]).not.toHaveProperty(f);
    expect((await call('GET', '/api/workspace')).expirations.filter((e: Rec) => [a[M].id, a.Mail.id].includes(e.asset))).toEqual([]);
  });

  it('shows the end of a cancelled commitment and of a trial as an end, not as a renewal', async () => {
    only(sub('s1', M, { ...committed(100), endDate: `${day(100)}T00:00:00Z` }), sub('s3', 'Mail', { status: 'Trial', billingTerm: 'Trial', price: 0, endDate: day(20) })); await syncOf(await start());
    const a = await assets();
    expect(a[M]).toMatchObject({ 'Ends on': day(100), 'Renews automatically': `No, it ends on ${day(100)}` }); expect(a[M]).not.toHaveProperty('Renewal Date');
    expect(a.Mail).toMatchObject({ 'Ends on': day(20), 'License Type': 'Trial' }); expect(a.Mail).not.toHaveProperty('Client price');
    expect((await call('GET', '/api/workspace')).expirations).toContainEqual({ asset: a.Mail.id, type: 'Ends on', date: day(20) });
  });

  it('imports what is alive, not what is on its way out', async () => {
    only(...['Active', 'Activated', 'Trial', 'PendingManual', 'PendingAutomated', 'PendingActivation', 'PendingCancel', 'Cancelled', 'Converted'].map((status, i) => sub(`s${i}`, status, { status })), sub('old', 'Trial over', { status: 'Trial', endDate: day(-3) }));
    await syncOf(await start());
    expect(Object.keys(await assets()).sort()).toEqual(['Activated', 'Active', 'PendingActivation', 'PendingAutomated', 'PendingManual', 'Trial']);
  });

  it('leaves nothing behind under the old names, but what somebody typed', async () => {
    only(sub('s1', M), sub('s3', 'Mail')); const id = await start(); await syncOf(id); const a = await assets();
    // As an earlier version wrote it.
    const layout = await t.db.prepare("SELECT fields FROM asset_layouts WHERE id = 'licenses'").get() as { fields: string }, fields = JSON.parse(layout.fields) as Rec[];
    for (const label of ['Cost', 'Start date']) if (!fields.some((f) => f.label === label)) fields.push({ id: `old-${label}`, label, section: 'Pax8', type: 'text', wide: false, expiry: false });
    await t.db.prepare("UPDATE asset_layouts SET fields = ? WHERE id = 'licenses'").run(JSON.stringify(fields));
    for (const l of await t.db.prepare('SELECT asset_id, synced FROM asset_links').all() as { asset_id: string; synced: string }[]) {
      await t.db.prepare('UPDATE asset_links SET synced = ? WHERE asset_id = ?').run(JSON.stringify({ ...JSON.parse(l.synced), cost: '22.00 USD per seat', 'start date': '2026-06-01' }), l.asset_id);
      await t.db.prepare("DELETE FROM asset_fields WHERE asset_id = ? AND label IN ('Cost', 'Start date')").run(l.asset_id);
      for (const [label, value] of [['Cost', '22.00 USD per seat'], ['Start date', '2026-06-01']]) await t.db.prepare('INSERT INTO asset_fields (id, asset_id, position, label, value, "full") VALUES (?, ?, 90, ?, ?, 0)').run(`${l.asset_id}-${label}`, l.asset_id, label!, value!);
    }
    await t.db.prepare("UPDATE asset_fields SET value = 'agreed: 20' WHERE label = 'Cost' AND asset_id = ?").run(a.Mail.id);
    await syncOf(id); const b = await assets();
    expect(b[M]).not.toHaveProperty('Cost'); expect(b[M]).not.toHaveProperty('Start date'); expect(b.Mail.Cost).toBe('agreed: 20');
  });

  it('does without product answers: everything else arrives, and what was known stays', async () => {
    only(sub('s1', M, committed(100))); const id = await start(); await syncOf(id);
    routes['/v1/products/p-M365'] = 403; routes['/v1/products/p-M365/dependencies'] = 403; subs[0]!.quantity = 9;
    expect(await syncOf(id)).toMatchObject({ status: 'ok', note: expect.stringMatching(/vendors and SKUs unavailable \(Provider answered 403.*commitment rules unavailable/) });
    expect((await assets())[M]).toMatchObject({ 'Seats Purchased': '9', Vendor: 'Microsoft', 'Renews automatically': 'Yes', 'Pax8 status': 'Active' });
    delete routes['/v1/products/p-M365']; delete routes['/v1/products/p-M365/dependencies']; // a product that left the catalog
    expect((await syncOf(id)).note).toBeNull();
  });
});

describe('Temp Stick', () => {
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  const sensor = (id: string, name: string, o: Rec = {}): Rec => ({ id: `n-${id}`, created: '2025-03-05 17:38:39', version: '2013', sensor_id: id, sensor_name: name, sensor_mac_addr: 'C4:D8:D5:00:00:02', type: 'DHT', alert_interval: '900', send_interval: '900', connection_sensitivity: 2, last_temp: 4, last_humidity: 36.2, last_voltage: '2.9', rssi: '-67', last_checkin: at(0.1), ssid: 'Lab', offline: '0',
    alert_temp_below: '-99', alert_temp_above: '200', alert_humidity_below: '-99', alert_humidity_above: '100', battery_pct: 86, temp_offset: '0', humidity_offset: '0', ...o });
  const rule = (o: Rec = {}): Rec => ({ id: 'a', alert_name: 'x', reading_type: 'temperature', reading_condition: 'above', reading_value: '10.00', always_active: '1', sensors_global: '1', enabled: '1', push_notifications: '1', email_text_notifications: '1', active_when: [], contacts: [], sensors: [], ...o });
  type Args = Parameters<typeof toDevice>;
  const read = (x: Rec, extra: Partial<Args[2]> = {}, style: Args[1] = { unit: 'F', zone: 'UTC' }): Rec => Object.fromEntries(toDevice(x, style, { rules: [], events: [], day: [], ...extra }).facts.map((f) => [f.spec.label, f.value]));

  it('knows the limits that a first generation sensor keeps itself', () => {
    const old = sensor('A', 'Freezer', { version: '1200', last_temp: -2, alert_temp_above: '-15', alert_temp_below: '', alert_humidity_above: '' });
    expect(read(old)).toMatchObject({ State: 'Temperature above 5 °F', 'Alerts when': 'Temperature above 5 °F (set on the sensor itself)', Generation: '1st', 'Who is alerted': '' });
    expect(read(old, { rules: [rule()] })).toMatchObject({ State: 'Temperature above 5 °F', 'Alerts when': 'Temperature above 50 °F\nTemperature above 5 °F (set on the sensor itself)' });
    // On the second generation these are copies of rules, and may lag behind.
    expect(read({ ...old, version: '2013' })).toMatchObject({ State: 'Good', 'Alerts when': 'No alert is set for this sensor', 'Who is alerted': 'Nobody' });
  });

  it('writes a dew point margin as a difference', () => {
    const dew = [rule({ reading_type: 'dew_point', reading_condition: 'below', reading_value: '2.00' })];
    expect(read(sensor('A', 'x'), { rules: dew })['Alerts when']).toBe('Temperature within 3.6 °F of the dew point');
    expect(read(sensor('A', 'x'), { rules: dew }, { unit: 'C', zone: 'UTC' })['Alerts when']).toBe('Temperature within 2 °C of the dew point');
  });

  it('shows the probe over the day, how it is set up, offsets, and when a sensor counts as offline', () => {
    const v = read(sensor('EX1', 'Freezer', { type: 'EX', TC_M: 1, TC_TYPE: 'T', TC_SKIN: 'BUFFER_BOTTLE', use_offset: '1', temp_offset: '1', humidity_offset: '-2', probe_temp_offset: '0.5', use_alert_interval: '1', alert_interval: '300' }), { day: [{ temperature: 20, humidity: 40, tcTemp: -20 }, { temperature: 21, humidity: 41, tcTemp: '-18' }, { temperature: 21, humidity: 41, tcTemp: 'n' }] });
    expect(v).toMatchObject({ 'Last 24 hours': '68 °F to 69.8 °F, 40% to 41% humidity, probe -4 °F to -0.4 °F', Probe: 'Type T thermocouple, buffer bottle', Offsets: 'Temperature +1 °F\nHumidity -2%\nProbe +0.5 °F', 'Counts as offline': 'After 2 missed check-ins, about 30 minutes', 'Checks in': 'Every 15 minutes, every 5 minutes during an alert' });
    expect(read(sensor('EX1', 'x', { TC_M: '0', TC_TYPE: 'K', use_offset: '0', temp_offset: '3' }))).toMatchObject({ Probe: 'Switched off', Offsets: 'None' });
    expect(read(sensor('A', 'x', { use_log_mode: 1, log_secs: '7200', connection_sensitivity: '1' }))).toMatchObject({ Probe: '', 'Counts as offline': 'After 1 missed check-in, about 2 hours' });
  });

  it('takes the ZIP code only when somebody typed it', () => {
    expect(['user', 'ip', 'saved', undefined].map((zip_code_source) => read(sensor('A', 'x', { zip_code: '78701', zip_code_source }))['ZIP code'])).toEqual(['78701', '', '', '']);
  });

  it('says when a rule is active and how it tells people', () => {
    const hours = (...d: number[]) => Object.fromEntries(d.map((x) => [x, { alert_day: String(x), alert_time_start: 8, alert_time_end: 17 }]));
    const lines = read(sensor('A', 'x'), { rules: [rule({ always_active: '0', active_when: hours(1, 2, 3) }), rule({ always_active: '0', active_when: hours(0, 1, 2, 3, 4, 5, 6), email_text_notifications: '0' }), rule({ push_notifications: '0' }), rule({ push_notifications: '0', email_text_notifications: '0' })] })['Alerts when'].split('\n');
    expect(lines).toEqual(['Temperature above 50 °F (Mon, Tue, Wed 08:00 to 17:00)', 'Temperature above 50 °F (every day 08:00 to 17:00, app only)', 'Temperature above 50 °F (email and text only)', 'Temperature above 50 °F (tells nobody)']);
  });

  /* ---------- with the API ---------- */

  let api: Rec;
  beforeEach(() => {
    api = { '/sensors/all': { groups: [], items: [sensor('A1', 'Fridge'), sensor('B2', 'Office')] }, '/user': { temp_pref: 'F', timezone: 'UTC' }, '/alerts/all': [rule()], '/user/notifications': { count: '0', items: [] }, readings: { readings: [] } };
    vi.stubGlobal('fetch', async (u: URL | string) => {
      const url = new URL(String(u)), path = url.pathname.replace('/api/v1', ''); seen.push(url);
      let a = /\/readings$/.test(path) ? api.readings : api[path]; if (typeof a === 'function') a = a(url.searchParams);
      return new Response(JSON.stringify(a === undefined || typeof a === 'string' ? { type: 'error', message: a ?? "This API key doesn't have Contacts access.", data: false } : { type: 'success', message: '', data: a }));
    });
  });
  const start = () => connect('tempstick', { apiKey: 'k' });

  it('says who is alerted, and who may not hear of it', async () => {
    api['/alerts/all'] = [rule({ sensors_global: '0', sensors: ['A1'], contacts: { c1: { id: 'c1', send_email: 1, send_text: 1 }, c2: { id: 'c2', send_email: 1, send_text: 0 } } }), rule({ sensors_global: '0', sensors: ['A1'], reading_type: 'connection', reading_condition: 'lost', contacts: { c3: { id: 'c3', send_email: '1', send_text: '0' }, c4: { id: 'c4', send_email: '1', send_text: '1' } } })];
    api['/contacts/all'] = [
      { id: 'c1', contact_name: 'Ana', email: 'ana@example.com', alert_email: 'alerts@example.com', alert_text_number: '+15550100', email_consent: '1', text_consent: '1', invitation_accepted: '1', push: { login: true, phones: 1 } }, { id: 'c2', contact_name: 'Ben', email: 'ben@example.com' },
      { id: 'c3', contact_name: 'Cy', alert_email: 'cy@example.com', legacy: 1 }, { id: 'c4', contact_name: 'Di', alert_email: 'di@example.com', alert_text_number: '+15550101', email_consent: '1', text_consent: '0', invitation_accepted: '1' }, { id: 'c9', contact_name: 'Not used' }];
    const id = await start(); expect((await syncOf(id)).note).toBe('2 added');
    let a = await assets();
    expect(a.Fridge['Who is alerted'].split('\n')).toEqual(['Ana: email alerts@example.com, text +15550100, app', 'Ben: email ben@example.com. ATTENTION: never accepted the invitation', 'Cy: email cy@example.com', 'Di: email di@example.com, text +15550101. ATTENTION: did not agree to texts']);
    expect(a.Office['Who is alerted']).toBe('Nobody');
    // The key loses the area: rules come without contacts. What was known stays, and the run says why.
    for (const r of api['/alerts/all']) delete r.contacts;
    delete api['/contacts/all'];
    expect((await syncOf(id)).note).toBe("alert contacts unavailable (Temp Stick: This API key doesn't have Contacts access.)");
    a = await assets(); expect(a.Fridge['Who is alerted']).toContain('Ana: email');
  });

  it('does not claim "Nobody" when no rule names a contact', async () => {
    await syncOf(await start());
    expect(paths('/contacts')).toEqual([]); expect((await assets()).Fridge).not.toHaveProperty('Who is alerted');
  });

  it('reads all alerts of the week before it says "None"', async () => {
    const event = (n: number, sensor_id: string): Rec => ({ id: String(n), sensor_id, event_type: 'temperature', event_message: `above 50 F (#${n})`, created: `2026-12-${10 + (n % 10)} 10:00:00Z` });
    const events = Array.from({ length: 250 }, (_, i) => event(i, i < 249 ? 'A1' : 'B2')), pageOf = (q: URLSearchParams) => Number(q.get('page')) * 100;
    api['/user/notifications'] = (q: URLSearchParams) => ({ count: String(events.length), items: events.slice(pageOf(q), pageOf(q) + 100) });
    const id = await start(); await syncOf(id);
    let a = await assets();
    expect(a.Office['Alerts in the last 7 days']).toContain('#249'); expect(paths('/notifications')).toHaveLength(3);
    expect(a.Fridge['Alerts in the last 7 days'].split('\n')).toHaveLength(11); expect(a.Fridge['Alerts in the last 7 days']).toMatch(/^2026-12-19 [^]*and 239 more$/); // newest first
    // More than one run may read: no "None" for a sensor that was not met.
    api['/user/notifications'] = (q: URLSearchParams) => ({ count: '9000', items: Array.from({ length: 100 }, (_, i) => event(pageOf(q) + i, 'A1')) }); seen = [];
    expect((await syncOf(id)).note).toContain('more than 2000 alerts in a week');
    expect(paths('/notifications')).toHaveLength(20); a = await assets(); expect(a.Office['Alerts in the last 7 days']).toContain('#249');
  });

  it('keeps the limits when the rules cannot be read for once, and forgets what is really gone', async () => {
    Object.assign(api['/sensors/all'].items[0], { zip_code: '78701', zip_code_source: 'user', location_notes: 'Shelf 2' }); const id = await start(); await syncOf(id);
    api['/alerts/all'] = 'There was a problem'; Object.assign(api['/sensors/all'].items[0], { zip_code_source: 'ip', location_notes: '' }); await syncOf(id);
    const a = await assets(); expect(a.Fridge['Alerts when']).toBe('Temperature above 50 °F'); expect(a.Fridge).not.toHaveProperty('ZIP code'); expect(a.Fridge).not.toHaveProperty('Location');
  });
});
