/* Microsoft Graph (app registration, application permissions: User.Read.All, Organization.Read.All). */
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { dateOf, fact, facts, finish, LAYOUTS, source, text, type Row } from './assets.js';
import { bearer, clientCredentialsToken } from './oauth.js';
import { microsoftList } from './paging.js';

async function list(ctx: ConnectContext, path: string, query: Record<string, string> = {}) {
  const token = await clientCredentialsToken(ctx, `https://login.microsoftonline.com/${encodeURIComponent(ctx.credentials.tenantId ?? '')}/oauth2/v2.0/token`, { scope: 'https://graph.microsoft.com/.default' });
  return microsoftList(ctx.baseUrl, path, bearer(token), query);
}

const M = 'Microsoft 365';
/** Microsoft's product codes as people know them; an unknown one stays readable. */
const PRODUCTS: Record<string, string> = {
  O365_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic', O365_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard', SPB: 'Microsoft 365 Business Premium', O365_BUSINESS: 'Microsoft 365 Apps for Business', OFFICESUBSCRIPTION: 'Microsoft 365 Apps for Enterprise',
  EXCHANGESTANDARD: 'Exchange Online (Plan 1)', EXCHANGEENTERPRISE: 'Exchange Online (Plan 2)', EXCHANGEDESKLESS: 'Exchange Online Kiosk', STANDARDPACK: 'Office 365 E1', ENTERPRISEPACK: 'Office 365 E3', ENTERPRISEPREMIUM: 'Office 365 E5', SPE_E3: 'Microsoft 365 E3', SPE_E5: 'Microsoft 365 E5', SPE_F1: 'Microsoft 365 F3',
  AAD_PREMIUM: 'Microsoft Entra ID P1', AAD_PREMIUM_P2: 'Microsoft Entra ID P2', INTUNE_A: 'Microsoft Intune', EMS: 'Enterprise Mobility + Security E3', EMSPREMIUM: 'Enterprise Mobility + Security E5', ATP_ENTERPRISE: 'Defender for Office 365 (Plan 1)', PROJECTPROFESSIONAL: 'Project Plan 3', VISIOCLIENT: 'Visio Plan 2',
  POWER_BI_PRO: 'Power BI Pro', FLOW_FREE: 'Power Automate Free', POWER_BI_STANDARD: 'Power BI Free', MCOEV: 'Teams Phone Standard', TEAMS_EXPLORATORY: 'Teams Exploratory',
};
/** Free products everybody can add. They come with 10,000 or more "seats" and would only be noise. */
const FREE = /^(FLOW_FREE|POWER_BI_STANDARD|TEAMS_EXPLORATORY|WINDOWS_STORE|RIGHTSMANAGEMENT_ADHOC|POWERAPPS_VIRAL|CCIBOTS_PRIVPREV_VIRAL|STREAM)$/;
const product = (code: string) => PRODUCTS[code] ?? code.replace(/_/g, ' ');

const m365: Adapter = {
  /** One connection is one tenant: its people and its licenses. */
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), [org] = await list(ctx, '/organization', { $select: 'id,displayName' });
    const skus = (await list(ctx, '/subscribedSkus')) as Row[], byId = new Map(skus.map((s) => [text(s.skuId), text(s.skuPartNumber)])), tenant = String(org?.id ?? 'tenant');
    const users = (await list(ctx, '/users', { $select: 'id,displayName,userPrincipalName,mail,jobTitle,department,officeLocation,mobilePhone,businessPhones,userType,accountEnabled,assignedLicenses,createdDateTime', $top: '999' })) as Row[];
    const devices: Device[] = users.filter((u) => u.userType !== 'Guest').map((u) => {
      const licenses = ((u.assignedLicenses ?? []) as Row[]).map((l) => byId.get(text(l.skuId)) ?? '').filter((c) => c && !FREE.test(c)).map(product);
      return {
        id: `user:${u.id}`, sourceId: tenant, name: text(u.displayName) || text(u.userPrincipalName), layout: LAYOUTS.person, serial: '', same: { label: 'Email Address', value: text(u.mail) || text(u.userPrincipalName) }, names: [], importable: u.accountEnabled === true && licenses.length > 0, // not shared mailboxes and leavers
        facts: [
          fact('', 'Status', u.accountEnabled === false ? 'Disabled' : 'Active'), ...facts('', { Title: text(u.jobTitle), Department: text(u.department), 'Email Address': text(u.mail) || text(u.userPrincipalName), 'Office Phone number (DID)': text(u.businessPhones?.[0]), 'Cell Phone Number': text(u.mobilePhone) }),
          ...facts(M, { 'Sign-in name': text(u.userPrincipalName), 'Microsoft 365 licenses': licenses.sort().join(', '), Office: text(u.officeLocation) }), fact(M, 'Account created', dateOf(u.createdDateTime), { type: 'date' }),
        ],
      };
    });
    for (const s of skus) {
      const code = text(s.skuPartNumber), name = product(code), seats = Number(s.prepaidUnits?.enabled ?? 0);
      devices.push({ id: `sku:${s.skuId}`, sourceId: tenant, name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [], importable: seats > 0 && !FREE.test(code), facts: [...facts('', { 'Software / Product': name, 'License Type': code, 'Seats Purchased': String(seats), Vendor: 'Microsoft' }), fact('', 'Seats Used', text(s.consumedUnits), { volatile: true })] });
    }
    return finish(db, row, M, [source(tenant, org?.displayName)], devices);
  },
  async test(ctx) {
    await list(ctx, '/organization', { $select: 'id,displayName' });
  },
  async pull(ctx, syncKey) {
    if (syncKey === 'organization') return (await list(ctx, '/organization', { $select: 'id,displayName,verifiedDomains' })).map((o) => ({ kind: 'organization', externalId: String(o.id), name: String(o.displayName ?? o.id), data: o }));
    if (syncKey === 'users') {
      const users = await list(ctx, '/users', { $select: 'id,displayName,userPrincipalName,mail,assignedLicenses,accountEnabled', $top: '999' });
      const skus = await list(ctx, '/subscribedSkus');
      return [
        ...users.map((u) => ({ kind: 'user', externalId: String(u.id), name: String(u.displayName ?? u.userPrincipalName ?? u.id), data: u })),
        ...skus.map((s) => ({ kind: 'license', externalId: String(s.skuId), name: String(s.skuPartNumber ?? s.skuId), data: s })),
      ];
    }
    if (syncKey === 'mailboxes') return (await list(ctx, '/users', { $select: 'id,displayName,mail', $top: '999' })).filter((u) => u.mail).map((u) => ({ kind: 'mailbox', externalId: String(u.id), name: String(u.mail), data: u }));
    return [];
  },
};
export default m365;
