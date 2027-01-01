/* The contacts of NinjaOne as people. Only when config.contacts says so, because Microsoft 365 often knows them already. One that
   is there with the same email address is filled in, not doubled. The name alone never decides: two people may share one. */
import { one, type DB } from '../../db.js';
import { syncAssets, type Device } from '../asset-sync.js';
import { rows } from '../http.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError } from '../types.js';
import { known, LAYOUTS, optional, text, type Row } from './assets.js';
import { get } from './ninjaone-api.js';
import { CONTACT_ID, STATUS } from './ninjaone-devices.js';

export function toPeople(list: Row[]): Device[] {
  const key = (...parts: string[]) => parts.join('\n').toLowerCase(), seen = new Set<string>(), times = new Map<string, number>(), found: { c: Row; org: string; name: string; email: string }[] = [];
  for (const c of [...list].sort((a, b) => Number(a.id) - Number(b.id))) {
    const org = text(c.organizationId), email = text(c.email), name = [text(c.firstName), text(c.lastName)].filter(Boolean).join(' ') || email;
    if (!org || !name) continue;
    // The same person entered twice. Two people behind one address are not: both stay, and the address proves nothing about either.
    if (email) { if (seen.has(key(org, email, name))) continue; seen.add(key(org, email, name)); times.set(key(org, email), (times.get(key(org, email)) ?? 0) + 1); }
    found.push({ c, org, name, email });
  }
  return found.map(({ c, org, name, email }) => ({
    id: `${CONTACT_ID}${c.id}`, sourceId: org, name, layout: LAYOUTS.person, serial: '', names: [], nameless: true, importable: true,
    ...(email && times.get(key(org, email)) === 1 ? { same: { label: 'Email Address', value: email } } : {}),
    facts: [known('', 'Title', text(c.jobTitle)), known('', 'Email Address', email), known('', 'Office Phone number (DID)', text(c.phone))],
  }));
}

export async function syncContacts(db: DB, row: IntegrationRow) {
  const notes: string[] = [], list = await optional(notes)<Row[] | null>('contacts', async () => rows(await get(contextFor(row), '/v2/contacts')), null);
  if (!list) return { fetched: 0, upserted: 0, note: notes.join(', ') };
  const people = toPeople(list);
  if (!people.length && await one(db, 'SELECT 1 AS x FROM asset_links WHERE integration_id = ? AND asset_id IS NOT NULL AND external_id ILIKE ?', row.id, `${CONTACT_ID}%`)) throw new ConnectError('NinjaOne returned no contacts, so the people from there were left alone. Check what this API app can see');
  // The organizations and how many devices each has are up to the device sync; here they stay as they are.
  const orgs = (await sources(db, row.id)).map((s) => ({ kind: s.kind, id: s.external_id, name: s.name, items: s.items }));
  const res = await syncAssets(db, row, 'NinjaOne', orgs, people, STATUS, (id) => !id.startsWith(CONTACT_ID));
  return { fetched: list.length, upserted: res.upserted, note: res.notes.join(', ') || null };
}
