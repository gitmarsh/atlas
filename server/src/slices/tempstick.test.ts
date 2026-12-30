/* Temp Stick against made-up answers in the shapes of its own documentation: HTTP 200 for errors, numbers as text, Celsius, UTC. */
import { beforeEach, expect, it, vi } from 'vitest';
import { toDevice } from '../integrations/adapters/tempstick.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
const sensor = (id: string, name: string, o: Rec = {}): Rec => ({ id: `n-${id}`, created: '2025-03-05 17:38:39', version: '2013', sensor_id: id, sensor_name: name, sensor_mac_addr: 'C4:D8:D5:00:00:02', type: 'DHT', alert_interval: '900', send_interval: '900', last_temp: 22.5, last_humidity: 36.2, last_voltage: '2.9',
  rssi: '-67', last_checkin: at(0.1), ssid: 'Setup-WiFi', offline: '0', alert_temp_below: '-99', alert_temp_above: '200', alert_humidity_below: '-99', alert_humidity_above: '100', use_log_mode: 0, log_secs: 7200, wlanA: 'Office-WiFi', wlanB: '', last_wlan: '1', battery_pct: 86, ...o });
const rule = (o: Rec): Rec => ({ id: 'a', alert_name: 'x', reading_type: 'temperature', reading_condition: 'above', reading_value: '26.67', always_active: '1', sensors_global: '0', enabled: '1', active_when: [], contacts: [], sensors: [], ...o });

let t: TestApp, api: Rec, seen: { path: string; headers: Headers; method: string }[];
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return r.json(); };
beforeEach(async () => {
  t = await makeTestApp(); seen = [];
  api = {
    '/sensors/all': { groups: [], items: [
      sensor('TS00DEF456', 'ExampleCo Server Room', { last_temp: 28.4, nist: { url: 'https://files.mytempstick.com/c.pdf', uploaded_at: '2026-01-02 12:00:00', expires_at: '2028-01-02 12:00:00' }, location_notes: 'Top of rack 1', zip_code: '78701', zip_code_source: 'user' }),
      sensor('EX00ABC123', 'Server Room', { type: 'EX', last_tcTemp: '4.4', last_pwr: '1', last_voltage: '2.35', battery_pct: 7, use_log_mode: '1', rssi: '-80' }), sensor('TS00OLD001', '', { version: '1200', last_tcTemp: 'n', last_voltage: '0', battery_pct: 100 })] },
    '/user': { temp_pref: 'F', timezone: 'America/Chicago', email: 'owner@example.com' },
    '/alerts/all': [rule({ sensors: ['TS00DEF456'] }), rule({ reading_type: 'connection', reading_condition: 'lost', reading_value: '0.00', sensors_global: '1' }), rule({ reading_type: 'humidity', reading_condition: 'below', reading_value: '20.00', sensors_global: '1', always_active: '0' }), rule({ enabled: '0', reading_value: '1', sensors_global: '1' })],
    '/user/notifications': { count: '1', items: [{ id: '1', sensor_id: 'TS00DEF456', event_type: 'temperature', event_message: 'above 80 F (83.1 F)', created: '2026-12-20 18:00:00Z', sensor: {} }] },
    readings: { start: '', end: '', readings: [{ temperature: 20, humidity: 40 }, { temperature: 28.5, humidity: 31.5 }] },
  };
  vi.stubGlobal('fetch', async (u: URL | string, o: RequestInit = {}) => {
    const url = new URL(String(u)), path = url.pathname.replace('/api/v1', ''); seen.push({ path, headers: new Headers(o.headers), method: o.method ?? 'GET' });
    const a = /\/readings$/.test(path) ? api.readings : api[path];
    return new Response(JSON.stringify(a === undefined || typeof a === 'string' ? { type: 'error', message: a ?? 'No permission to use this method', data: false } : { type: 'success', message: '', data: a }));
  });
  return async () => { vi.unstubAllGlobals(); await t.close(); };
});
const connect = async (o: object = {}) => (await call('POST', '/api/admin/integrations', { provider: 'tempstick', credentials: { apiKey: 'k-secret' }, schedule: 'manual', ...o })).id as string;
const sync = async (id: string) => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0] as Rec;
const map = (id: string, m: Record<string, string | null>) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: Object.entries(m).map(([k, v]) => ({ kind: 'organization', id: k, companyId: v })) });
const assets = async () => ((await call('GET', '/api/workspace')).assets as Rec[]).filter((a) => a.synced).map((a): Rec => ({ id: a.id, layout: a.layout, name: a.name, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) }));

it('maps each sensor to a client, and suggests the one its name mentions', async () => {
  const id = await connect();
  expect(await sync(id)).toMatchObject({ status: 'ok', note: '3 not mapped to a client' });
  expect(seen.map((s) => s.path)).toEqual(['/sensors/all']);
  expect(Object.fromEntries(seen[0]!.headers)).toMatchObject({ 'x-api-key': 'k-secret', 'user-agent': 'Atlas/1.0', 'x-client-name': 'Atlas' });
  expect((await call('GET', `/api/admin/integrations/${id}/sources`)).items).toEqual([
    expect.objectContaining({ id: 'TS00DEF456', name: 'ExampleCo Server Room (TS00DEF456, Wi-Fi Office-WiFi)', suggestedCompanyId: 'exampleco' }), expect.objectContaining({ id: 'EX00ABC123', name: 'Server Room (EX00ABC123, Wi-Fi Office-WiFi)', suggestedCompanyId: null }), expect.objectContaining({ id: 'TS00OLD001', name: 'TS00OLD001 (Wi-Fi Office-WiFi)' })]);
  await map(id, { TS00DEF456: 'exampleco' }); seen = [];
  expect(await sync(id)).toMatchObject({ note: '1 added, 2 not mapped to a client' });
  expect(seen.filter((s) => /readings/.test(s.path)).map((s) => s.path)).toEqual(['/sensor/TS00DEF456/readings']);
  expect(seen.every((s) => s.method === 'GET')).toBe(true);
});

it('documents what a sensor measures, its limits, alerts and certificate', async () => {
  const id = await connect({ companyId: 'exampleco' }); // the whole account belongs to one client
  expect(await sync(id)).toMatchObject({ status: 'ok', note: '3 added' });
  const list = await assets(), get = (n: string) => list.find((a) => a.name === n)!;
  expect(get('ExampleCo Server Room')).toMatchObject({ layout: 'environment-sensors', State: 'Temperature above 80 °F', Temperature: '83.1 °F', Humidity: '36.2%', 'Last 24 hours': '68 °F to 83.3 °F, 31.5% to 40% humidity', Battery: '86%', 'Last check-in': expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d C[SD]T$/), Location: 'Top of rack 1',
    'Alerts when': 'Temperature above 80 °F\nConnection lost\nHumidity below 20% (at set times)', 'Alerts in the last 7 days': '2026-12-20 12:00 CST: Temperature above 80 F (83.1 F)', 'Sensor ID': 'TS00DEF456', Model: 'Temp Stick', Generation: '2nd', 'Wi-Fi network': 'Office-WiFi', 'Wi-Fi signal': 'Fair (-67 dBm)', 'Checks in': 'Every 15 minutes', 'ZIP code': '78701', Registered: '2025-03-05', Certificate: 'https://files.mytempstick.com/c.pdf', 'Certificate expires': '2028-01-02', 'Temp Stick status': 'Active' });
  expect(get('Server Room')).toMatchObject({ State: 'Battery low', 'Probe temperature': '39.9 °F', Power: 'External', Battery: '7%', 'Wi-Fi signal': 'Weak (-80 dBm)', 'Checks in': 'Records every 15 minutes, connects every 2 hours', 'Alerts in the last 7 days': 'None' });
  expect(get('TS00OLD001')).toMatchObject({ State: 'Good', Generation: '1st' });
  expect(get('TS00OLD001')).not.toHaveProperty('Battery'); expect(get('TS00OLD001')).not.toHaveProperty('Probe temperature');
  const ws = await call('GET', '/api/workspace');
  expect(ws.expirations).toContainEqual(expect.objectContaining({ type: 'Certificate expires', date: '2028-01-02' }));
  expect(ws.layouts.find((l: Rec) => l.id === 'environment-sensors')).toMatchObject({ name: 'Sensors', category: 'Devices', icon: 'environment-sensors' });
  expect(JSON.stringify(ws)).not.toMatch(/k-secret|owner@example/);

  // Offline: what it measured last says nothing about now. New readings do not count as a change of the record.
  const before = ws.assets.find((a: Rec) => a.name === 'Server Room').updated;
  Object.assign(api['/sensors/all'].items[0], { offline: '1', last_checkin: '2026-12-01 06:00:00' }); api['/sensors/all'].items[1].last_humidity = 50; await sync(id);
  const later = await assets();
  expect(later.find((a) => a.name === 'ExampleCo Server Room')!.State).toBe('Offline since 2026-12-01');
  expect(later.find((a) => a.name === 'Server Room')!.Humidity).toBe('50%');
  expect((await call('GET', '/api/workspace')).assets.find((a: Rec) => a.name === 'Server Room').updated).toBe(before);
  api['/sensors/all'].items.splice(2, 1); await sync(id);
  expect((await assets()).find((a) => a.name === 'TS00OLD001')!['Temp Stick status']).toBe('Removed from Temp Stick');
});

it('does without what the key may not read, and shows both units then', async () => {
  delete api['/user']; api['/alerts/all'] = 'This API key doesn\'t have Alerts access.'; delete api['/user/notifications']; api.readings = 'Too many requests, please wait before trying again';
  Object.assign(api['/sensors/all'].items[0], { alert_temp_above: '26.67' });
  const id = await connect({ companyId: 'exampleco' }), run = await sync(id);
  expect(run).toMatchObject({ status: 'ok', note: expect.stringMatching(/alert rules unavailable \(Temp Stick: This API key doesn't have Alerts access\.\).*readings of 3 sensors unavailable/) });
  expect((await assets()).find((a) => a.name === 'ExampleCo Server Room')).toMatchObject({ Temperature: '83.1 °F (28.4 °C)', State: 'Temperature above 80 °F (26.7 °C)', 'Alerts when': 'Temperature above 80 °F (26.7 °C)', 'Last check-in': expect.stringMatching(/UTC$/) });
});

it('takes an error for an error although it comes as a success', async () => {
  const id = await connect(), test = async () => (await call('POST', `/api/admin/integrations/${id}/test`, {})).message as string;
  expect(await test()).toBe('Connected');
  api['/sensors/all'] = 'Invalid X-API-KEY'; expect(await test()).toContain('did not accept this API key');
  expect(await sync(id)).toMatchObject({ status: 'error', error: expect.stringContaining('did not accept') });
});

it('reads Celsius accounts and odd values', () => {
  const d = toDevice(sensor('X', 'Freezer', { last_temp: '-18.04', last_humidity: '', rssi: '0', battery_pct: '100' }), { unit: 'C', zone: 'UTC' }, { rules: [], events: null, day: [] });
  const v = Object.fromEntries(d.facts.map((f) => [f.spec.label, f.value]));
  expect(v).toMatchObject({ State: 'Good', Temperature: '-18 °C', Humidity: '', 'Wi-Fi signal': '', 'Alerts when': 'No alert is set for this sensor', 'Alerts in the last 7 days': '', 'Last 24 hours': '' });
});
