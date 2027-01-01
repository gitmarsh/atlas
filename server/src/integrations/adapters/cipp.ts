/* CIPP, the CyberDrain Improved Partner Portal (https://docs.cipp.app/api-documentation): one connection for all
   Microsoft 365 tenants of an MSP. Read only.

   CIPP collects most of it once a night, and /api/ListDBCache hands that out in one go without asking Microsoft again.
   What is not in there, or older than a few days, is asked live (cipp-data.ts). Only tenants with a client are read. A tenant
   that does not answer leaves its assets as they are; the rest still arrives, and the run says what was missing. */
import type { Device } from '../asset-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError, type Adapter } from '../types.js';
import type { DB } from '../../db.js';
import { arr, cached, cacheKey, get, isTrue, load, remembered, rowsOf, tenants, TYPES, WORDS, type Collection, type Got, type Tenant } from './cipp-data.js';
import { emailRecord, emailRecordOf, sharedMailboxes } from './cipp-mail.js';
import { appSecrets, holders, securityFacts, type Holder } from './cipp-security.js';
import { dateOf, fact, facts, finish, known, LAYOUTS, msOf, optional, source, text, type Row } from './assets.js';
import { isFree, orgFacts, tenantRecord } from './microsoft-365.js';
import { COMPUTER, MOBILE, model, serial, size } from './ninjaone-devices.js';

const CIPP = 'CIPP', M365 = 'Microsoft 365', INTUNE = 'Intune', DAY = 86400e3;
/** Devices that have not been in touch for this long are not imported anew. */
const LOST_DAYS = 90;
const AT_ONCE = 4;

/* ---------- what it means in Atlas ---------- */

const METHODS: Record<string, string> = {
  microsoftauthenticatorpush: 'Authenticator app', microsoftauthenticatorpasswordless: 'Authenticator app, passwordless', softwareonetimepasscode: 'Authenticator code', hardwareonetimepasscode: 'Hardware token',
  mobilephone: 'Phone', alternatemobilephone: 'Phone', officephone: 'Office phone', windowshelloforbusiness: 'Windows Hello', fido2securitykey: 'Security key', passkeydevicebound: 'Passkey', passkeydeviceboundauthenticator: 'Passkey', passkeydeviceboundwindowshello: 'Windows Hello', email: 'Email', temporaryaccesspass: '',
};
function mfa(m: Row | undefined): { state: string; by: string } {
  if (!m) return { state: '', by: '' };
  const methods = [...new Set(arr(m.MFAMethods).map(text).filter(Boolean).map((x) => METHODS[x.toLowerCase()] ?? x))].filter(Boolean);
  const registered = m.MFARegistration === null || m.MFARegistration === undefined || m.MFARegistration === '' ? '' : isTrue(m.MFARegistration) ? `Registered${methods.length ? `: ${methods.join(', ')}` : ''}` : 'Not registered';
  const ca = text(m.CoveredByCA), by = [/^enforced/i.test(ca) ? `Conditional Access${/specific/i.test(ca) ? ' (some apps)' : ''}` : '', isTrue(m.CoveredBySD) ? 'Security defaults' : '', /^(enforced|enabled)$/i.test(text(m.PerUser)) ? 'Per user' : ''].filter(Boolean);
  return { state: registered, by: by.join(', ') || (/^not enforced$/i.test(ca) ? 'Nothing' : '') };
}

function people(t: Tenant, users: Row[], names: Map<string, string>, state: Map<string, Row>, admins: Map<string, Holder> | null): Device[] {
  // Microsoft leaves out the manager of whoever has none, and CIPP may leave out all of them.
  const managed = users.some((u) => u.manager) ? known : fact;
  return users.filter((u) => text(u.id) && !/^guest$/i.test(text(u.userType))).map((u) => {
    const upn = text(u.userPrincipalName), mail = text(u.mail) || upn, licenses = [...new Set(rowsOf(u.assignedLicenses).map((l) => names.get(text(l.skuId).toLowerCase()) ?? ''))].filter(Boolean).sort(), m = state.get(upn.toLowerCase()), secured = mfa(m);
    return {
      id: `${t.id}:user:${text(u.id)}`, sourceId: t.id, name: text(u.displayName) || upn, layout: LAYOUTS.person, serial: '', same: { label: 'Email Address', value: mail }, names: [],
      importable: u.accountEnabled === true && licenses.length > 0, // not shared mailboxes and leavers
      facts: [
        fact('', 'Status', u.accountEnabled === false ? 'Disabled' : 'Active'), known('', 'Title', text(u.jobTitle)), known('', 'Department', text(u.department)), fact('', 'Email Address', mail), known('', 'Office Phone number (DID)', text(arr(u.businessPhones)[0])), known('', 'Cell Phone Number', text(u.mobilePhone)),
        fact(M365, 'Sign-in name', upn), known(M365, 'Microsoft 365 licenses', licenses.join(', ')), known(M365, 'Office', text(u.officeLocation)), managed(M365, 'Manager', text((u.manager as Row | null)?.displayName)),
        ...facts(M365, { 'Multi-factor sign-in': secured.state, 'Multi-factor required by': secured.by, Administrator: admins ? admins.get(text(u.id).toLowerCase())?.roles.join(', ') || 'No' : m ? (isTrue(m.IsAdmin) ? 'Yes' : 'No') : '' }),
        fact(M365, 'Account created', dateOf(u.createdDateTime), { type: 'date' }),
      ],
    };
  });
}

function licenses(t: Tenant, list: Row[]): Device[] {
  return list.filter((l) => text(l.skuId) && text(l.License)).map((l) => {
    const name = text(l.License), seats = Number(l.TotalLicenses) || 0, terms = rowsOf(l.TermInfo).filter((x) => !/deleted|suspended|lockedout/i.test(text(x.Status)) && !isTrue(x.IsTrial) && !/trial/i.test(text(x.Term)));
    const ends = terms.map((x) => dateOf(x.NextLifecycle)).filter((d) => d && d >= dateOf(Date.now())).sort()[0] ?? '';
    return {
      id: `${t.id}:sku:${text(l.skuId)}`, sourceId: t.id, name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [], importable: seats > 0 && !isFree(name, seats),
      facts: [
        ...facts('', { 'Software / Product': name, 'License Type': [...new Set(terms.map((x) => text(x.Term)).filter((x) => x && !/unknown/i.test(x)))].join(', '), 'Seats Purchased': String(seats), Vendor: 'Microsoft' }),
        fact('', 'Seats Used', text(l.CountUsed), { volatile: true }), (l.TermInfo === undefined ? fact : known)('', 'Renewal Date', ends, { type: 'date', expiry: true }),
      ],
    };
  });
}

const mac = (v: unknown) => { const s = text(v).replace(/[^0-9a-f]/gi, '').toUpperCase(); return s.length === 12 && !/^0+$/.test(s) ? s.match(/../g)!.join(':') : ''; };
const COMPLIANCE: Record<string, string> = { compliant: 'Compliant', noncompliant: 'Not compliant', ingraceperiod: 'In grace period', conflict: 'Conflict', error: 'Error', configmanager: 'Managed by Configuration Manager' };
function devices(t: Tenant, list: Row[]): Device[] {
  return list.filter((d) => text(d.id)).map((d) => {
    const mobile = /ios|ipad|android/i.test(text(d.operatingSystem)), personal = /personal/i.test(text(d.managedDeviceOwnerType)), sn = serial(d.serialNumber), HW = 'Hardware', OS = 'Operating system details', USE = 'Assignment', name = text(d.deviceName) || model({ manufacturer: text(d.manufacturer), model: text(d.model) }) || `Device ${text(d.id).slice(0, 8)}`;
    return {
      id: `${t.id}:device:${text(d.id)}`, sourceId: t.id, name, layout: mobile ? MOBILE : COMPUTER, serial: sn, names: [text(d.deviceName)],
      // The private phone of an employee is nobody's asset.
      importable: !(personal && mobile) && (!d.lastSyncDateTime || Date.now() - msOf(d.lastSyncDateTime) < LOST_DAYS * DAY),
      facts: [
        fact(HW, 'Model', model({ manufacturer: text(d.manufacturer), model: text(d.model) }), { aliases: ['Make / Model', 'Make/Model'] }), fact(HW, 'Service tag', sn, { aliases: ['Serial number'] }),
        // Memory and the wired MAC address are only told when a single device is asked for.
        fact(HW, 'Hard drive size', size(Number(d.totalStorageSpaceInBytes)), { aliases: ['Storage'] }),
        fact(OS, 'Operating system', text(d.operatingSystem)), fact(OS, 'OS version', text(d.osVersion)), fact('Network', 'MAC address', mac(d.wiFiMacAddress)),
        known(USE, 'Assigned to', text(d.userDisplayName) || text(d.userPrincipalName), { aliases: ['Assigned User'] }),
        ...(mobile ? facts(USE, { 'Phone Number': text(d.phoneNumber), IMEI: text(d.imei), Carrier: text(d.subscriberCarrier), 'MDM Enrolled': 'Yes' }) : []),
        ...facts(INTUNE, { 'Intune compliance': COMPLIANCE[text(d.complianceState).toLowerCase()] ?? '', 'Disk encryption': typeof d.isEncrypted === 'boolean' ? (d.isEncrypted ? 'On' : 'Off') : '', Ownership: personal ? 'Personal' : /company|corporate/i.test(text(d.managedDeviceOwnerType)) ? 'Company' : '' }),
        fact(INTUNE, 'Added to Intune', dateOf(d.enrolledDateTime), { type: 'date' }), fact(INTUNE, 'Last Intune contact', dateOf(d.lastSyncDateTime), { volatile: true }),
        fact(INTUNE, 'Intune link', `https://intune.microsoft.com/${t.domain}#view/Microsoft_Intune_Devices/DeviceSettingsMenuBlade/~/overview/mdmDeviceId/${encodeURIComponent(text(d.id))}`, { type: 'url' }),
      ],
    };
  });
}

/** The tenant itself: what somebody needs to know before opening an admin center. */
function tenantAsset(t: Tenant, got: Got, admins: Map<string, Holder> | null, partners: Row[] | null): Device {
  const org = got.Organization?.[0], score = got.SecureScore?.[0], people = got.MFAState ?? [], counted = people.filter((m) => isTrue(m.AccountEnabled) && isTrue(m.isLicensed) && m.MFARegistration !== null && m.MFARegistration !== undefined), ok = counted.filter((m) => isTrue(m.MFARegistration)).length;
  const long = { type: 'textarea' as const, wide: true }, lines = (list: string[]) => list.sort((a, b) => a.localeCompare(b)).join('\n') || 'None', open = new Set(people.filter((m) => mfa(m).state === 'Not registered').map((m) => text(m.UPN).toLowerCase())), left = new Set((got.Users ?? []).filter((u) => u.accountEnabled === false).map((u) => text(u.id).toLowerCase()));
  const who = admins ? lines([...admins].map(([id, h]) => `${h.name} (${h.what}): ${h.roles.join(', ')}${left.has(id) ? ', disabled' : h.upn && open.has(h.upn.toLowerCase()) ? ', no multi-factor' : ''}`))
    : got.MFAState ? lines(people.filter((m) => isTrue(m.IsAdmin) && isTrue(m.AccountEnabled)).map((m) => `${text(m.DisplayName) || text(m.UPN)} (${text(m.UPN)})${open.has(text(m.UPN).toLowerCase()) ? ', no multi-factor' : ''}`)) : '';
  return tenantRecord({ id: `${t.id}:tenant`, tenant: t.id, name: t.name, domain: t.domain, initial: t.initial, domains: got.Domains?.map((d) => text(d.id)).filter(Boolean), more: [
    fact('', 'MFA Enabled', counted.length ? (ok === counted.length ? 'Yes' : 'No') : '', { volatile: true }), ...(org ? orgFacts(org) : []),
    fact(M365, 'Administrators', who, long), fact(M365, 'Shared mailboxes', got.Mailboxes ? sharedMailboxes(got.Mailboxes) : '', long), ...securityFacts(t, got, partners),
    fact(M365, 'Multi-factor registered', counted.length ? `${ok} of ${counted.length} licensed people` : '', { volatile: true }), fact(M365, 'Secure Score', score && Number(score.maxScore) > 0 ? `${Math.round((Number(score.currentScore) / Number(score.maxScore)) * 100)}%` : '', { volatile: true }),
  ] });
}

/* ---------- the sync ---------- */

async function eachOf<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

async function sync(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), all = await tenants(ctx), cache = await cached(ctx), before = remembered(ctx, cache), clients = new Map((await sources(db, row.id)).map((s) => [s.external_id, s.client_id])), clientOf = (t: Tenant) => clients.get(t.id) ?? row.company_id;
  const mine = all.filter(clientOf), out: Device[] = [], missing = new Map<Collection, { names: string[]; why: string }>(), old = { types: new Set<Collection>(), names: new Set<string>() }, unread = new Set<string>();
  // One question each for all tenants.
  const extras: string[] = [], extra = optional(extras), [analysed, partners] = mine.length ? await Promise.all([
    extra<Row[] | null>('mail security', () => get(ctx, 'ListDomainAnalyser', { tenantFilter: 'AllTenants' }), null), extra<Row[] | null>('partner access', () => get(ctx, 'ListGDAPRelationships'), null)]) : [null, null];
  await eachOf(mine, async (t) => {
    await new Promise((next) => setImmediate(next)); // most is in memory already, and others want to use Atlas meanwhile
    const got: Got = {};
    for (const type of TYPES) {
      if (type.startsWith('Exo') && got.Mailboxes && !got.Mailboxes.length) continue;
      try {
        const rows = await load(ctx, cache, before, t, type); if (rows) got[type] = rows; else { old.types.add(type); old.names.add(t.name); }
      } catch (e) {
        if (!(e instanceof ConnectError) || e.status === 401 || e.status === 429) throw e; // the same for every tenant
        const m = missing.get(type) ?? { names: [], why: e.message }; m.names.push(t.name); missing.set(type, m);
      }
    }
    const names = new Map((got.LicenseOverview ?? []).filter((l) => !isFree(text(l.License), Number(l.TotalLicenses) || 0)).map((l) => [text(l.skuId).toLowerCase(), text(l.License)])), admins = got.Roles ? holders(got.Roles) : null;
    // Without the license names nobody counts as licensed, so the people wait for the next run as well.
    if (got.Users && got.LicenseOverview) out.push(...people(t, got.Users, names, new Map((got.MFAState ?? []).map((m) => [text(m.UPN).toLowerCase(), m])), admins)); else unread.add(`${t.id}:user:`);
    if (got.LicenseOverview) out.push(...licenses(t, got.LicenseOverview)); else unread.add(`${t.id}:sku:`);
    if (got.ManagedDevices) out.push(...devices(t, got.ManagedDevices)); else unread.add(`${t.id}:device:`);
    if (got.Apps) out.push(...appSecrets(t, got.Apps, false)); else unread.add(`${t.id}:app:`);
    if (got.ServicePrincipals) out.push(...appSecrets(t, got.ServicePrincipals, true)); else unread.add(`${t.id}:sso:`);
    out.push(tenantAsset(t, got, admins, partners), emailRecord(t, got, analysed, await emailRecordOf(db, clientOf(t)!)));
  });
  const core = (['Users', 'LicenseOverview', 'ManagedDevices'] as const).map((k) => missing.get(k));
  if (mine.length && core.every((m) => m?.names.length === mine.length)) throw new ConnectError(core[0]!.why);

  const read = new Set(mine.map((t) => t.id)), here = new Set(all.map((t) => t.id)), waiting = all.length - mine.length, few = (names: string[]) => (names.length > 3 ? many(names.length, 'tenant') : names.join(', '));
  const notes = [waiting ? `${many(waiting, 'tenant')} not mapped to a client` : '', ...[...missing].map(([type, m]) => `${WORDS[type]} unavailable for ${few(m.names)} (${m.why})`), old.types.size ? `not collected by CIPP lately: ${TYPES.filter((x) => old.types.has(x)).map((x) => WORDS[x]).join(', ')} (${few([...old.names])})` : '', ...extras].filter(Boolean);
  const counted = all.map((t) => ({ ...source(t.id, t.name), items: (['Users', 'ManagedDevices', 'LicenseOverview'] as const).reduce((n, type) => n + (cache.get(cacheKey(t.domain, type))?.count ?? 0), 0) }));
  // Left alone: tenants without a client, and parts that did not answer. A tenant that left CIPP is marked as gone.
  return await finish(db, row, CIPP, counted, out, notes, (id) => { const t = id.split(':')[0]!; return (here.has(t) && !read.has(t)) || [...unread].some((p) => id.startsWith(p)); });
}

const cipp: Adapter = {
  async test(ctx) {
    if (!(await tenants(ctx)).length) throw new ConnectError('Connected, but this API client sees no tenants. Check its role in CIPP');
  },
  sync: async (db, row, key) => (key === 'assets' ? await sync(db, row) : null),
  pull: async () => [],
};
export default cipp;
