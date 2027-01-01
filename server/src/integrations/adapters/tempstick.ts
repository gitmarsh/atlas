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
import { comma, fact, facts, finish, known, LAYOUTS, optional, orNone, source, text, type Row } from './assets.js';

const TS = 'Temp Stick', SENSOR = 'Sensor', LOW_BATTERY = 15, AT_ONCE = 4;
/** Pages of 100 alerts read in one run; they allow 60 questions in six minutes for each address. */
const EVENT_PAGES = 20;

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
const span = (seconds: number) => { const [n, unit] = seconds >= 86400 ? [seconds / 86400, 'day'] : seconds >= 3600 ? [seconds / 3600, 'hour'] : [seconds / 60, 'minute']; return `${round(n)} ${unit}${n === 1 ? '' : 's'}`; };
const often = (seconds: number | null) => (seconds ? `every ${span(seconds).replace(/^1 /, '')}` : '');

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
/** What the sensor itself watches for: on a first generation sensor limits of its own, on others copies of the rules, for a
    key that may not read those. The far ends mean "none". */
function ownLimits(x: Row): Limit[] {
  const one = (what: What, above: boolean, v: unknown, none: number): Limit[] => { const value = num(v); return value === null || (above ? value >= none : value <= none) ? [] : [{ what, above, value }]; };
  return [...one('temperature', false, x.alert_temp_below, -99), ...one('temperature', true, x.alert_temp_above, 200), ...one('humidity', false, x.alert_humidity_below, -99), ...one('humidity', true, x.alert_humidity_above, 100), ...one('probe', false, x.minTcTemp, -9999), ...one('probe', true, x.maxTcTemp, 9999)];
}
/** A difference between two temperatures: 2 °C are 3.6 °F, not 35.6. */
const margin = (c: number, s: Style) => (s.unit === 'C' ? `${round(c)} °C` : s.unit === 'F' ? `${round(c * 1.8)} °F` : `${round(c * 1.8)} °F (${round(c)} °C)`);
const listOf = (v: unknown): Row[] => (v && typeof v === 'object' ? Object.values(v) : []).filter((r): r is Row => !!r && typeof r === 'object'); // some of their lists are objects by id
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], hour = (v: unknown) => `${text(v).padStart(2, '0')}:00`;
/** "Mon, Tue 08:00 to 17:00": the days with the same hours together. */
function schedule(r: Row): string {
  const hours = new Map<string, number[]>();
  for (const w of listOf(r.active_when)) { const d = num(w.alert_day); if (d === null || !WEEK[d]) continue; const h = `${hour(w.alert_time_start)} to ${hour(w.alert_time_end)}`; hours.set(h, [...(hours.get(h) ?? []), d]); }
  return [...hours].map(([h, d]) => `${d.length === 7 ? 'every day' : d.sort().map((x) => WEEK[x]).join(', ')} ${h}`).join('; ') || 'at set times';
}
/** The ways a rule tells people. A rule that does not say so may use both. */
const byApp = (r: Row) => num(r.push_notifications) !== 0, byMail = (r: Row) => num(r.email_text_notifications) !== 0;
function ruleLine(r: Row, s: Style): string {
  const type = text(r.reading_type), limit = limitOf(r), v = num(r.reading_value);
  const line = limit ? say(limit, s) : /dew/i.test(type) && v !== null ? `Temperature within ${margin(v, s)} of the dew point` : [words(type), text(r.reading_condition).toLowerCase(), v && !/connection|power/i.test(type) ? (/heat/i.test(type) ? degrees(v, s) : round(v)) : ''].filter(Boolean).join(' ');
  const more = comma(text(r.always_active) === '0' && schedule(r), byApp(r) && byMail(r) ? '' : byApp(r) ? 'app only' : byMail(r) ? 'email and text only' : 'tells nobody');
  return line && `${line}${more && ` (${more})`}`;
}

/** Who hears of an alert and how, one line each. Undefined when the key may not read it. */
function alerted(rules: Row[], contacts: Map<string, Row>): string | undefined {
  if (rules.some((r) => r.contacts === undefined)) return undefined;
  const ways = new Map<string, { mail: boolean; sms: boolean; app: boolean }>();
  for (const r of rules) for (const c of listOf(r.contacts)) {
    const w = ways.get(text(c.id)) ?? { mail: false, sms: false, app: false };
    ways.set(text(c.id), { mail: w.mail || (byMail(r) && on(c.send_email)), sms: w.sms || (byMail(r) && on(c.send_text)), app: w.app || byApp(r) });
  }
  const lines = [...ways].flatMap(([id, w]) => {
    const c = contacts.get(id); if (!c) return [`Contact ${id}, not in the list of contacts`];
    const mail = text(c.alert_email) || text(c.email), sms = text(c.alert_text_number) || text(c.tel_text), push = (c.push ?? {}) as Row, legacy = on(c.legacy); // those are from before invitations
    const how = [w.mail && `email ${mail || '(no address)'}`, w.sms && `text ${sms || '(no number)'}`, w.app && push.login && num(push.phones) && 'app'].filter(Boolean).join(', ');
    const but = legacy ? '' : !on(c.invitation_accepted) ? 'never accepted the invitation' : comma(w.mail && !on(c.email_consent) && 'did not agree to emails', w.sms && !on(c.text_consent) && 'did not agree to texts');
    return [`${text(c.contact_name) || mail || 'Contact without a name'}: ${how || 'gets nothing'}${but && `. ATTENTION: ${but}`}`];
  });
  return lines.sort((a, b) => a.localeCompare(b)).join('\n') || 'Nobody';
}

/* ---------- a sensor as an asset ---------- */

const MODELS: Record<string, string> = { DHT: 'Temp Stick', US: 'Temp Stick with power monitoring', EX: 'Temp Stick with probe and power monitoring' };
const nameOf = (x: Row) => text(x.sensor_name) || text(x.sensor_id);
const wifi = (x: Row) => (text(x.last_wlan) === '2' ? text(x.wlanB) : text(x.last_wlan) === '1' ? text(x.wlanA) : '') || text(x.ssid);

/** What is fitted to the probe. */
const FITTED: Record<string, string> = { DEFAULT: 'bare', CLAMP: 'pipe clamp', BUFFER_BOTTLE: 'buffer bottle', WINE_BOTTLE: 'wine bottle' };
function probeSetup(x: Row): string {
  if (x.TC_M === undefined && x.TC_TYPE === undefined) return '';
  if (num(x.TC_M) === 0) return 'Switched off';
  return comma(`Type ${text(x.TC_TYPE) || 'K'} thermocouple`, FITTED[text(x.TC_SKIN).toUpperCase()]);
}
/** Corrections somebody set, in the unit of the account. The readings have them already. Undefined when none came. */
function offsets(x: Row, s: Style): string | undefined {
  if ([x.temp_offset, x.humidity_offset, x.probe_temp_offset].every((v) => v === undefined)) return undefined;
  const one = (what: string, v: unknown, unit: string) => { const n = num(v); return n ? `${what} ${n > 0 ? '+' : ''}${n}${unit}` : ''; }, unit = s.unit ? ` °${s.unit}` : ' degrees', off = num(x.use_offset) === 0;
  return orNone([one('Temperature', off ? 0 : x.temp_offset, unit), one('Humidity', off ? 0 : x.humidity_offset, '%'), one('Probe', x.probe_temp_offset, unit)].filter(Boolean));
}
function offlineAfter(x: Row): string {
  const missed = num(x.connection_sensitivity), every = on(x.use_log_mode) ? num(x.log_secs) : num(x.send_interval);
  return missed ? `After ${missed} missed ${missed === 1 ? 'check-in' : 'check-ins'}${every ? `, about ${span(missed * every)}` : ''}` : '';
}

/** `null` is for what could not be read. `cut`: there were more alerts than were read. */
export interface Extra { rules: Row[] | null; events: Row[] | null; cut?: boolean; contacts?: Row[] | null; day: Row[] | null }
export function toDevice(x: Row, s: Style, extra: Extra): Device {
  const id = text(x.sensor_id), seen = time(x.last_checkin), offline = on(x.offline), t = num(x.last_temp), h = num(x.last_humidity), probe = num(x.last_tcTemp), volts = num(x.last_voltage), battery = volts ? num(x.battery_pct) : null, rssi = num(x.rssi);
  const rules = extra.rules && rulesOf(x, extra.rules), version = num(x.version) || 2000, first = version < 2000;
  const ruled = rules?.map(limitOf).filter((l): l is Limit => !!l) ?? [], own = !rules || first ? ownLimits(x).filter((l) => !ruled.some((r) => say(r, s) === say(l, s))) : [], limits = [...ruled, ...own], now: Record<What, number | null> = { temperature: t, probe, humidity: h };
  const past = limits.filter((l) => { const v = now[l.what]; return v !== null && (l.above ? v > l.value : v < l.value); });
  const state = offline ? [`Offline since ${clock(seen, s).slice(0, 10) || 'an unknown day'}`] : [...new Set(past.map((l) => say(l, s)))]; // old readings say nothing about now
  if (battery !== null && battery <= LOW_BATTERY && volts) state.push('Battery low');

  const mine = (extra.events ?? []).filter((e) => [id, text(x.id)].includes(text(e.sensor_id))).sort((a, b) => (time(b.created)?.getTime() ?? 0) - (time(a.created)?.getTime() ?? 0));
  const range = (what: 'temperature' | 'humidity' | 'tcTemp') => { const v = (extra.day ?? []).map((r) => num(r[what])).filter((n): n is number => n !== null); return v.length ? [Math.min(...v), Math.max(...v)] as const : null; };
  const temps = range('temperature'), damp = range('humidity'), inside = range('tcTemp');
  const certificate = (x.nist ?? {}) as Row, log = on(x.use_log_mode), long = { type: 'textarea' as const, wide: true }, volatile = { volatile: true }, link = (v: unknown) => (/^https:\/\//i.test(text(v)) ? text(v) : '');
  // Without an answer nothing is said about it, so what an earlier run wrote stays.
  const when = (answer: unknown) => (answer ? known : fact), fixed = offsets(x, s), people = !rules || (!rules.length && own.length) ? undefined : !extra.rules!.length ? 'Nobody' : extra.contacts ? alerted(rules, new Map(extra.contacts.map((c) => [text(c.id), c]))) : undefined;
  const week = extra.events && !(extra.cut && !mine.length); // of alerts that were not all read, none for this sensor says nothing
  return {
    id, sourceId: id, name: nameOf(x), layout: LAYOUTS.sensor, serial: '', same: { label: 'Sensor ID', value: id }, names: [], importable: true,
    facts: [
      known('', 'State', state.join(', ') || 'Good', volatile), known('', 'Temperature', t === null ? '' : degrees(t, s), volatile), known('', 'Humidity', h === null ? '' : `${round(h)}%`, volatile),
      known('', 'Probe temperature', probe === null ? '' : degrees(probe, s), volatile), when(extra.day)('', 'Last 24 hours', comma(temps ? `${degrees(temps[0], s)} to ${degrees(temps[1], s)}` : '', damp ? `${round(damp[0])}% to ${round(damp[1])}% humidity` : '', inside ? `probe ${degrees(inside[0], s)} to ${degrees(inside[1], s)}` : ''), volatile),
      known('', 'Battery', battery === null ? '' : `${round(battery)}%`, volatile), known('', 'Power', x.last_pwr === undefined || x.last_pwr === null ? '' : on(x.last_pwr) ? 'External' : 'Battery', volatile), known('', 'Last check-in', clock(seen, s), volatile),
      known('', 'Location', text(x.location_notes)),
      when(rules || own.length)('Alerts', 'Alerts when', [...(rules ?? []).map((r) => ruleLine(r, s)), ...own.map((l) => `${say(l, s)}${rules ? ' (set on the sensor itself)' : ''}`)].filter(Boolean).join('\n') || (rules ? 'No alert is set for this sensor' : ''), long),
      when(people)('Alerts', 'Who is alerted', people ?? '', long),
      when(week)('Alerts', 'Alerts in the last 7 days', !week ? '' : orNone([...mine.slice(0, 10).map((e) => `${clock(time(e.created), s)}: ${words(text(e.event_type))} ${text(e.event_message)}`.trim()), ...(mine.length > 10 ? [`and ${mine.length - 10} more`] : [])]), { ...long, volatile: true }),
      ...facts(SENSOR, { 'Sensor ID': id, Model: MODELS[text(x.type).toUpperCase()] ?? TS, Generation: first ? '1st' : num(x.version) ? '2nd' : '', 'MAC address': text(x.sensor_mac_addr), 'Wi-Fi network': wifi(x) }),
      known(SENSOR, 'Wi-Fi signal', rssi !== null && rssi < 0 ? `${rssi >= -60 ? 'Good' : rssi >= -75 ? 'Fair' : 'Weak'} (${round(rssi)} dBm)` : '', volatile), known(SENSOR, 'Probe', probeSetup(x)),
      known(SENSOR, 'Checks in', words(comma(log ? `records ${often(num(x.send_interval))}, connects ${often(num(x.log_secs))}` : often(num(x.send_interval)), on(x.use_alert_interval) && num(x.alert_interval) !== num(x.send_interval) && num(x.alert_interval) ? `${often(num(x.alert_interval))} during an alert` : ''))),
      known(SENSOR, 'Counts as offline', offlineAfter(x)), known(SENSOR, 'ZIP code', text(x.zip_code_source) === 'user' ? text(x.zip_code) : ''), // others are a guess, or the address of the account
      known(SENSOR, 'Registered', time(x.created)?.toISOString().slice(0, 10) ?? '', { type: 'date' }), known(SENSOR, 'Photo of the place', link(x.location_photo_url), { type: 'url' }),
      when(fixed)('Calibration', 'Offsets', fixed ?? '', { type: 'textarea' }),
      known('Calibration', 'Certificate', link(certificate.url), { type: 'url' }), known('Calibration', 'Calibrated', time(certificate.uploaded_at)?.toISOString().slice(0, 10) ?? '', { type: 'date' }),
      known('Calibration', 'Certificate expires', text(x.nist_expiration).slice(0, 10) || (time(certificate.expires_at)?.toISOString().slice(0, 10) ?? ''), { type: 'date', expiry: true }),
    ],
  };
}

/** The alerts of the last week, of all sensors. */
async function recent(ctx: ConnectContext): Promise<{ events: Row[]; cut: boolean }> {
  const seen = new Map<string, Row>();
  for (let page = 0; page < EVENT_PAGES; page++) {
    const res = (await get(ctx, '/user/notifications', { page: String(page), items_per_page: '100' })) as { count?: unknown } | null, list = rowsIn(res);
    list.forEach((e, i) => seen.set(text(e.id) || `${page}/${i}`, e)); // a new alert moves the others to the next page
    if (list.length < 100 || (page + 1) * 100 >= (num(res?.count) ?? Infinity)) return { events: [...seen.values()], cut: false };
  }
  return { events: [...seen.values()], cut: true };
}

async function sync(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), list = await sensors(ctx), notes: string[] = [], extra = optional(notes);
  const clients = new Map((await sources(db, row.id)).map((s) => [s.external_id, s.client_id])), mine = list.filter((x) => clients.get(text(x.sensor_id)) ?? row.company_id);
  const user = mine.length ? ((await extra('account settings', () => get(ctx, '/user'), null)) as Row | null) : null, unit = text(user?.temp_pref).toUpperCase();
  const style: Style = { unit: unit === 'F' || unit === 'C' ? unit : null, zone: zoneOr((await getSettings<{ timeZone?: string }>(db, 'general'))?.timeZone, user?.timezone) };
  const rules = mine.length ? await extra('alert rules', async () => rowsIn(await get(ctx, '/alerts/all')) as Row[] | null, null) : null;
  const week = mine.length ? await extra('recent alerts', async () => (await recent(ctx)) as Awaited<ReturnType<typeof recent>> | null, null) : null;
  // Rules that name nobody at all may just not tell; that is no reason to say "Nobody".
  const contacts = rules?.some((r) => r.contacts === undefined || listOf(r.contacts).length) ? await extra('alert contacts', async () => rowsIn(await get(ctx, '/contacts/all')) as Row[] | null, null) : null;
  if (week?.cut) notes.push(`more than ${EVENT_PAGES * 100} alerts in a week, not all were read`);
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
  return await finish(db, row, TS, list.map((x) => source(text(x.sensor_id), label(x))), list.map((x) => toDevice(x, style, { rules, events: week?.events ?? null, cut: week?.cut, contacts, day: days.get(text(x.sensor_id)) ?? null })), notes);
}

const tempstick: Adapter = {
  async test(ctx) { await sensors(ctx); },
  sync: async (db, row, key) => (key === 'assets' ? await sync(db, row) : null),
  pull: async () => [],
};
export default tempstick;
