/* What the providers besides NinjaOne have in common when their data becomes assets: the shipped layouts, small
   formatters, and the call into ../asset-sync.ts. Each adapter's `sync` answers to the key "assets" and hands over
   everything at once, because whatever is missing from a round is marked as removed. */
import type { DB } from '../../db.js';
import { syncAssets, type Device, type FieldSpec, type LayoutSpec } from '../asset-sync.js';
import type { IntegrationRow } from '../runner.js';
import type { SourceInput } from '../sources.js';

const layout = (id: string, name: string, desc: string, listColumns: string[]): LayoutSpec => ({ id, name, icon: id, desc, listColumns });
export const LAYOUTS = {
  firewall: layout('firewalls', 'Firewalls', 'Document firewalls, firmware and management access', ['Manufacturer', 'Model', 'Management IP']),
  switch: layout('switches', 'Switches', 'Document switch models, port counts, and firmware', ['Manufacturer', 'Model', 'Management IP']),
  wireless: layout('wireless', 'Wireless', 'Document access points, SSIDs, and wireless networks', ['Network SSID', 'Encryption Type', 'Manufacturer']),
  camera: layout('security-cameras', 'Security Cameras', 'Document camera systems and their recorders', ['Manufacturer / Platform', 'Retention Period']),
  cellular: layout('cellular-backup', 'Cellular Backup', 'Document cellular failover devices', ['Device Model', 'Carrier', 'Phone Number']),
  network: layout('network-devices', 'Network Devices', 'Track routers and other network equipment', ['Device type', 'IP address', 'MAC address']),
  backup: layout('backup', 'Backup', 'Document backup jobs, schedules, and retention policies', ['Backup Technology', 'Backup health', 'Last seen']),
  license: layout('licenses', 'Licenses', 'Track software licenses, seats and renewals', ['Software / Product', 'Seats Purchased', 'Renewal Date']),
  person: layout('people', 'People', 'Document staff, roles and contact details', ['Title', 'Email Address', 'Office Phone number (DID)']),
  vm: layout('virtual-machines', 'Virtual Machines', 'Track virtual machines and their hosts', ['Host Server', 'Operating System', 'vCPUs']),
  sensor: layout('environment-sensors', 'Sensors', 'Document temperature and humidity sensors, their limits and calibration', ['State', 'Temperature', 'Humidity', 'Battery']),
  cloud: layout('cloud-accounts', 'Cloud Accounts', 'Document cloud tenants, subscriptions and hosting accounts', ['Provider', 'Account / Tenant ID', 'Account Name']),
  email: layout('email', 'Email', 'Document email accounts, domains, and mail servers', ['Webmail URL', 'Admin Portal URL']),
  secret: layout('api-secrets', 'API Secrets', 'Track API keys and app registrations. Keep the secret itself in Passwords', ['Service Name', 'Environment', 'Expiration Date']),
};

export type Row = Record<string, any>;
export const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
/** A date in any form a provider sends (ISO text, seconds since 1970) as YYYY-MM-DD. '' when it is none. */
export function dateOf(v: unknown): string {
  if (v === null || v === undefined || v === '' || v === 0) return '';
  const d = typeof v === 'number' ? new Date(v > 1e11 ? v : v * 1000) : new Date(String(v).replace(/ UTC$/, ' GMT'));
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? '' : d.toISOString().slice(0, 10);
}
export const msOf = (v: unknown): number => { const n = typeof v === 'number' ? (v > 1e11 ? v : v * 1000) : Date.parse(String(v ?? '')); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Facts without a value are left out by the sync, so adapters can name everything they might know. */
export function facts(section: string, list: Record<string, string>, more: Partial<FieldSpec> = {}): Device['facts'] {
  return Object.entries(list).map(([label, value]) => ({ spec: { label, section, ...more }, value }));
}
export function fact(section: string, label: string, value: string, more: Partial<FieldSpec> = {}): Device['facts'][number] {
  return { spec: { label, section, ...more }, value };
}

/** A fact the provider gave a full answer to: '' means that there is none now, so what this connection wrote goes away.
    Only for what was really read; without an answer use `fact`. */
export function known(section: string, label: string, value: string, more: Partial<FieldSpec> = {}): Device['facts'][number] {
  return { ...fact(section, label, value, more), known: true };
}

export const LONG: Partial<FieldSpec> = { type: 'textarea', wide: true, volatile: true };
/** One protected machine on a backup appliance. */
export interface Protected { name: string; os: string; lastBackup: number; /** Did the last test boot work? undefined: not tested. */ boots?: boolean; paused: boolean; /** The last backup failed: why, or 'failed'. */ error?: string; /** What else is wrong. */ trouble?: string[]; /** What it is and how it is backed up, for "System details". */ details?: string[]; /** How old a backup may get, when the usual three days do not fit. */ hours?: number; /** The provider itself says that it is late. */ overdue?: boolean }
/** Friday evening to Monday morning is 62 hours, and nothing is wrong. A laptop may be away for a week. */
const STALE_HOURS = 72;
export const AWAY_HOURS = 7 * 24;
export const stale = (at: number, now = Date.now(), hours = STALE_HOURS) => now - at > hours * 3600e3;
/** A message on one line, not too long. */
export const short = (v: unknown, most = 160): string => { const s = text(v).replace(/\s+/g, ' '); return s.length > most ? `${s.slice(0, most - 1)}…` : s; };
/** 'agent_backup_failed' as 'Agent backup failed'. */
export const words = (v: unknown): string => { const s = text(v).replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
export const comma = (...parts: (string | false | undefined)[]): string => parts.filter(Boolean).join(', ');
/** The lines of a list that was read; an empty one says so, or the old lines would stay. */
export const orNone = (lines: string[]): string => lines.join('\n') || 'None';
export const verdict = (bad: number, all: number): string => (!all ? 'Nothing protected' : bad ? `${bad} of ${all} need attention` : `All ${all} good`);
/** The machines as lines, those that need attention first, and a verdict for the list column. Only for a list that was read. */
export function backupFacts(section: string, machines: Protected[], now = Date.now()): Device['facts'] {
  const trouble = (m: Protected) => [m.paused ? 'paused' : !m.lastBackup ? 'no backup yet' : m.overdue || stale(m.lastBackup, now, m.hours) ? 'no recent backup' : '', m.boots === false ? 'boot test failed' : '', m.error ? `last backup failed${m.error === 'failed' ? '' : ` (${short(m.error)})`}` : '', ...(m.trouble ?? [])].filter(Boolean);
  const lines = machines.map((m) => ({ m, t: trouble(m) })).sort((a, b) => b.t.length - a.t.length || a.m.name.localeCompare(b.m.name));
  const details = lines.filter(({ m }) => m.details?.some(Boolean)).map(({ m }) => `${m.name}: ${comma(...m.details!)}`).join('\n');
  const bad = lines.filter((l) => l.t.length).length;
  return [
    known(section, 'Backup health', verdict(bad, machines.length), { volatile: true }),
    known(section, 'Protected systems', lines.map(({ m, t }) => [m.name, m.os, m.lastBackup ? `last backup ${dateOf(m.lastBackup)}` : '', m.boots ? 'boots' : '', ...t].filter(Boolean).join(', ')).join('\n'), LONG),
    known(section, 'System details', details, LONG),
  ];
}

export async function finish(db: DB, row: IntegrationRow, provider: string, sources: SourceInput[], devices: Device[], notes: string[] = [], leave?: (externalId: string) => boolean) {
  const per = new Map<string, number>();
  for (const d of devices) per.set(d.sourceId, (per.get(d.sourceId) ?? 0) + 1);
  const res = await syncAssets(db, row, provider, sources.map((s) => ({ ...s, items: per.get(s.id) ?? s.items })), devices, { label: `${provider} status`, section: provider }, leave);
  return { fetched: res.fetched, upserted: res.upserted, note: [...res.notes, ...notes].join(', ') || null };
}
/** For extras that a key or plan may not allow: everything else still arrives, and the run says what was missing. */
export const optional = (notes: string[]) => async <T>(what: string, load: () => Promise<T>, none: T): Promise<T> => {
  try { return await load(); } catch (e) { notes.push(`${what} unavailable (${(e as Error).message})`); return none; }
};
export const source = (id: unknown, name: unknown): SourceInput => ({ kind: 'organization', id: String(id), name: String(name || id), items: 0 });
