/* Temp Stick temperature and humidity sensors (https://tempstickapi.com/docs). Read only.

   An account is a list of sensors, so each sensor is mapped to a client. Every answer comes with HTTP 200, errors too;
   temperatures are Celsius, numbers often text, and times are UTC in three spellings. */
import type { DB } from '../../db.js';
import { getSettings } from '../../identity/shared.js';
import type { Device } from '../asset-sync.js';
import { fetchJson, joinUrl } from '../http.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError, type Adapter, type ConnectContext } from '../types.js';
import { fact, facts, finish, LAYOUTS, optional, source, text, type Row } from './assets.js';

const TS = 'Temp Stick', SENSOR = 'Sensor', LOW_BATTERY = 15, AT_ONCE = 4;

/** They ask every client to say who it is; without that requests may be refused. */
const WHO = { 'User-Agent': 'Atlas/1.0', 'X-Client-Name': 'Atlas', 'X-Client-Version': '1.0' };
async function get(ctx: ConnectContext, path: string, query: Record<string, string> = {}): Promise<unknown> {
  const res = (await fetchJson(joinUrl(ctx.baseUrl, path), { headers: { ...WHO, 'X-API-Key': ctx.credentials.apiKey ?? '' }, query, timeoutMs: 30_000 })) as { type?: string; message?: string; data?: unknown } | string | null;
  if (!res || typeof res !== 'object') throw new ConnectError('Temp Stick did not answer with data');
  if (res.type === 'success') return res.data;
  const why = text(res.message);
  throw new ConnectError(/invalid x-api-key/i.test(why) ? 'Temp Stick did not accept this API key. It may have been regenerated or deleted' : `Temp Stick: ${why || 'the request failed'}`);
}
const rowsIn = (v: unknown): Row[] => { const list = Array.isArray(v) ? v : (v as { items?: unknown } | null | undefined)?.items; return Array.isArray(list) ? list.filter((r): r is Row => !!r && typeof r === 'object') : []; };
const sensors = async (ctx: ConnectContext) => rowsIn(await get(ctx, '/sensors/all')).filter((s) => text(s.sensor_id));

/* ---------- formatting ---------- */

const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : text(v) === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
const on = (v: unknown) => num(v) === 1;
/** "2026-10-14 21:45:26", with or without one of their two zone marks. */
const time = (v: unknown): Date | null => { const d = new Date(`${text(v).slice(0, 19).replace(' ', 'T')}Z`); return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d; };
const round = (n: number) => String(Math.round(n * 10) / 10);
const words = (s: string) => { const t = s.replace(/_/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const often = (seconds: number | null) => { if (!seconds) return ''; const [n, unit] = seconds >= 86400 ? [seconds / 86400, 'day'] : seconds >= 3600 ? [seconds / 3600, 'hour'] : [seconds / 60, 'minute']; return n === 1 ? `every ${unit}` : `every ${round(n)} ${unit}s`; };

/** How this account reads temperatures and times. */
interface Style { unit: 'F' | 'C' | null; zone: string }
function degrees(c: number, s: Style): string {
  const f = `${round(c * 1.8 + 32)} °F`, cc = `${round(c)} °C`;
  return s.unit === 'C' ? cc : s.unit === 'F' ? f : `${f} (${cc})`; // the key may not tell which one they use
}
function clock(d: Date | null, s: Style): string {
  if (!d) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: s.zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.timeZoneName}`;
}
const zoneOr = (...names: unknown[]) => names.map(text).find((z) => { if (!z) return false; try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } }) ?? 'UTC';

/* ---------- limits ---------- */

type What = 'temperature' | 'probe' | 'humidity';
interface Limit { what: What; above: boolean; value: number }
const kind = (type: string): What | null => (/probe|tc/i.test(type) ? 'probe' : /^temp/i.test(type) ? 'temperature' : /^humid/i.test(type) ? 'humidity' : null);
const NAMES: Record<What, string> = { temperature: 'Temperature', probe: 'Probe temperature', humidity: 'Humidity' };
const amount = (what: What, v: number, s: Style) => (what === 'humidity' ? `${round(v)}%` : degrees(v, s));
const say = (l: Limit, s: Style) => `${NAMES[l.what]} ${l.above ? 'above' : 'below'} ${amount(l.what, l.value, s)}`;

/** The alert rules that watch this sensor. */
const rulesOf = (x: Row, all: Row[]) => all.filter((r) => on(r.enabled) && (on(r.sensors_global) || (Array.isArray(r.sensors) ? r.sensors : []).some((id) => [text(x.sensor_id), text(x.id)].includes(text(typeof id === 'object' ? (id as Row | null)?.sensor_id : id)))));
const limitOf = (r: Row): Limit | null => { const what = kind(text(r.reading_type)), value = num(r.reading_value), c = text(r.reading_condition); return what && value !== null && /above|below/i.test(c) ? { what, above: /above/i.test(c), value } : null; };
/** The copies a sensor keeps itself, for a key that may not read the rules. The far ends mean "none". */
function ownLimits(x: Row): Limit[] {
  const one = (what: What, above: boolean, v: unknown, none: number): Limit[] => { const value = num(v); return value === null || (above ? value >= none : value <= none) ? [] : [{ what, above, value }]; };
  return [...one('temperature', false, x.alert_temp_below, -99), ...one('temperature', true, x.alert_temp_above, 200), ...one('humidity', false, x.alert_humidity_below, -99), ...one('humidity', true, x.alert_humidity_above, 100), ...one('probe', false, x.minTcTemp, -9999), ...one('probe', true, x.maxTcTemp, 9999)];
}
function ruleLine(r: Row, s: Style): string {
  const limit = limitOf(r), v = num(r.reading_value);
  const line = limit ? say(limit, s) : [words(text(r.reading_type)), text(r.reading_condition).toLowerCase(), v && !/connection|power/i.test(text(r.reading_type)) ? (/heat|dew/i.test(text(r.reading_type)) ? degrees(v, s) : round(v)) : ''].filter(Boolean).join(' ');
  return line && `${line}${text(r.always_active) === '0' ? ' (at set times)' : ''}`;
}

/* ---------- a sensor as an asset ---------- */

const MODELS: Record<string, string> = { DHT: 'Temp Stick', US: 'Temp Stick with power monitoring', EX: 'Temp Stick with probe and power monitoring' };
const nameOf = (x: Row) => text(x.sensor_name) || text(x.sensor_id);
const wifi = (x: Row) => (text(x.last_wlan) === '2' ? text(x.wlanB) : text(x.last_wlan) === '1' ? text(x.wlanA) : '') || text(x.ssid);

interface Extra { rules: Row[] | null; events: Row[] | null; day: Row[] | null }
export function toDevice(x: Row, s: Style, extra: Extra): Device {
  const id = text(x.sensor_id), seen = time(x.last_checkin), offline = on(x.offline), t = num(x.last_temp), h = num(x.last_humidity), probe = num(x.last_tcTemp), volts = num(x.last_voltage), battery = volts ? num(x.battery_pct) : null, rssi = num(x.rssi);
  const rules = extra.rules && rulesOf(x, extra.rules), limits = rules ? rules.map(limitOf).filter((l): l is Limit => !!l) : ownLimits(x), now: Record<What, number | null> = { temperature: t, probe, humidity: h };
  const past = limits.filter((l) => { const v = now[l.what]; return v !== null && (l.above ? v > l.value : v < l.value); });
  const state = offline ? [`Offline since ${clock(seen, s).slice(0, 10) || 'an unknown day'}`] : [...new Set(past.map((l) => say(l, s)))]; // old readings say nothing about now
  if (battery !== null && battery <= LOW_BATTERY && volts) state.push('Battery low');

  const mine = (extra.events ?? []).filter((e) => [id, text(x.id)].includes(text(e.sensor_id)));
  const range = (what: 'temperature' | 'humidity') => { const v = (extra.day ?? []).map((r) => num(r[what])).filter((n): n is number => n !== null); return v.length ? [Math.min(...v), Math.max(...v)] as const : null; };
  const temps = range('temperature'), damp = range('humidity');
  const certificate = (x.nist ?? {}) as Row, log = on(x.use_log_mode), long = { type: 'textarea' as const, wide: true }, volatile = { volatile: true }, link = (v: unknown) => (/^https:\/\//i.test(text(v)) ? text(v) : '');
  return {
    id, sourceId: id, name: nameOf(x), layout: LAYOUTS.sensor, serial: '', same: { label: 'Sensor ID', value: id }, names: [], importable: true,
    facts: [
      fact('', 'State', state.join(', ') || 'Good', volatile), fact('', 'Temperature', t === null ? '' : degrees(t, s), volatile), fact('', 'Humidity', h === null ? '' : `${round(h)}%`, volatile),
      fact('', 'Probe temperature', probe === null ? '' : degrees(probe, s), volatile), fact('', 'Last 24 hours', [temps && `${degrees(temps[0], s)} to ${degrees(temps[1], s)}`, damp && `${round(damp[0])}% to ${round(damp[1])}% humidity`].filter(Boolean).join(', '), volatile),
      fact('', 'Battery', battery === null ? '' : `${round(battery)}%`, volatile), fact('', 'Power', x.last_pwr === undefined || x.last_pwr === null ? '' : on(x.last_pwr) ? 'External' : 'Battery', volatile), fact('', 'Last check-in', clock(seen, s), volatile),
      fact('', 'Location', text(x.location_notes)),
      fact('Alerts', 'Alerts when', rules ? rules.map((r) => ruleLine(r, s)).filter(Boolean).join('\n') || 'No alert is set for this sensor' : limits.map((l) => say(l, s)).join('\n'), long),
      fact('Alerts', 'Alerts in the last 7 days', extra.events ? (mine.length ? [...mine.slice(0, 10).map((e) => `${clock(time(e.created), s)}: ${words(text(e.event_type))} ${text(e.event_message)}`.trim()), ...(mine.length > 10 ? [`and ${mine.length - 10} more`] : [])].join('\n') : 'None') : '', { ...long, volatile: true }),
      ...facts(SENSOR, { 'Sensor ID': id, Model: MODELS[text(x.type).toUpperCase()] ?? TS, Generation: (num(x.version) ?? 0) >= 2000 ? '2nd' : num(x.version) ? '1st' : '', 'MAC address': text(x.sensor_mac_addr), 'Wi-Fi network': wifi(x) }),
      fact(SENSOR, 'Wi-Fi signal', rssi !== null && rssi < 0 ? `${rssi >= -60 ? 'Good' : rssi >= -75 ? 'Fair' : 'Weak'} (${round(rssi)} dBm)` : '', volatile),
      fact(SENSOR, 'Checks in', words(log ? `records ${often(num(x.send_interval))}, connects ${often(num(x.log_secs))}` : often(num(x.send_interval)))), fact(SENSOR, 'ZIP code', text(x.zip_code)),
      fact(SENSOR, 'Registered', time(x.created)?.toISOString().slice(0, 10) ?? '', { type: 'date' }), fact(SENSOR, 'Photo of the place', link(x.location_photo_url), { type: 'url' }),
      fact('Calibration', 'Certificate', link(certificate.url), { type: 'url' }), fact('Calibration', 'Calibrated', time(certificate.uploaded_at)?.toISOString().slice(0, 10) ?? '', { type: 'date' }),
      fact('Calibration', 'Certificate expires', text(x.nist_expiration).slice(0, 10) || (time(certificate.expires_at)?.toISOString().slice(0, 10) ?? ''), { type: 'date', expiry: true }),
    ],
  };
}

async function sync(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), list = await sensors(ctx), notes: string[] = [], extra = optional(notes);
  const clients = new Map(sources(db, row.id).map((s) => [s.external_id, s.client_id])), mine = list.filter((x) => clients.get(text(x.sensor_id)) ?? row.company_id);
  const user = mine.length ? ((await extra('account settings', () => get(ctx, '/user'), null)) as Row | null) : null, unit = text(user?.temp_pref).toUpperCase();
  const style: Style = { unit: unit === 'F' || unit === 'C' ? unit : null, zone: zoneOr(getSettings<{ timeZone?: string }>(db, 'general')?.timeZone, user?.timezone) };
  const rules = mine.length ? await extra('alert rules', async () => rowsIn(await get(ctx, '/alerts/all')) as Row[] | null, null) : null;
  const events = mine.length ? await extra('recent alerts', async () => rowsIn(await get(ctx, '/user/notifications', { page: '0', items_per_page: '100' })) as Row[] | null, null) : null;
  const days = new Map<string, Row[]>(), queue = [...mine]; let silent = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let x = queue.shift(); x; x = queue.shift()) {
      const id = text(x.sensor_id);
      try { days.set(id, rowsIn((await get(ctx, `/sensor/${encodeURIComponent(id)}/readings`, { setting: '24_hours' }) as { readings?: unknown } | null)?.readings)); } catch (e) { if (!(e instanceof ConnectError)) throw e; silent++; }
    }
  }));
  if (silent) notes.push(`readings of ${silent} ${silent === 1 ? 'sensor' : 'sensors'} unavailable`);
  // Sensors are often called the same ("Server room"); the network they are on tells whose they are.
  const label = (x: Row) => `${nameOf(x)} (${[text(x.sensor_name) && text(x.sensor_id), wifi(x) && `Wi-Fi ${wifi(x)}`].filter(Boolean).join(', ')})`;
  return finish(db, row, TS, list.map((x) => source(text(x.sensor_id), label(x))), list.map((x) => toDevice(x, style, { rules, events, day: days.get(text(x.sensor_id)) ?? null })), notes);
}

const tempstick: Adapter = {
  async test(ctx) { await sensors(ctx); },
  sync: async (db, row, key) => (key === 'assets' ? sync(db, row) : null),
  pull: async () => [],
};
export default tempstick;
