/* What a Windows server does, read off its services (/v2/queries/windows-services). A server has some 200 of them and
   nearly all say nothing, so only the two conclusions are kept: which roles it has, and which accounts its services sign in with. */
import { text } from './assets.js';
import type { Row } from './paging.js';

export interface ServerFacts { roles: string[]; /** One line per account: "EXAMPLE\svc-sql: SQL Server (MSSQLSERVER)". */ accounts: string[] }

/** Services that are there only when somebody installed the role. */
const ROLES: Record<string, string> = {
  ntds: 'Domain controller', dns: 'DNS server', dhcpserver: 'DHCP server', certsvc: 'Certificate authority', ias: 'Network Policy Server (RADIUS)', adfssrv: 'AD FS', adsync: 'Microsoft Entra Connect',
  w3svc: 'Web server (IIS)', ftpsvc: 'FTP server', smtpsvc: 'SMTP server', vmms: 'Hyper-V', clussvc: 'Failover cluster', dfs: 'DFS Namespaces', dfsr: 'DFS Replication', srmsvc: 'File Server Resource Manager', wintarget: 'iSCSI target',
  termservlicensing: 'Remote Desktop licensing', tssdis: 'Remote Desktop connection broker', tsgateway: 'Remote Desktop gateway', remoteaccess: 'Routing and remote access', wsusservice: 'WSUS', wdsserver: 'Windows Deployment Services',
  mssqlserver: 'SQL Server', sqlserverreportingservices: 'SQL Server Reporting Services', msexchangeis: 'Exchange', veeambackupsvc: 'Veeam Backup & Replication', mariadb: 'MariaDB',
};
/** Services with a name of their own per version or instance. */
const NAMED: [RegExp, (m: RegExpExecArray) => string][] = [[/^mssql\$(.+)$/i, (m) => `SQL Server (${m[1]})`], [/^mysql\d*$/i, () => 'MySQL'], [/^postgresql\b/i, () => 'PostgreSQL'], [/^quickbooksdb\d+$/i, () => 'QuickBooks database server']];
/** The accounts Windows brings itself, also in the form "NT SERVICE\name". */
const BUILT_IN = /^((\.\\)?local ?system|(\.\\)?(local|network) ?service|nt[ -][^\\]*\\.*)$/i;

function roleOf(name: string): string {
  if (Object.hasOwn(ROLES, name.toLowerCase())) return ROLES[name.toLowerCase()]!;
  for (const [is, say] of NAMED) { const m = is.exec(name); if (m) return say(m); }
  return '';
}

/** By device. One without an entry gave no list, which is not the same as having no roles. */
export function serverFacts(services: Row[]): Map<number, ServerFacts> {
  const by = new Map<number, { roles: Set<string>; accounts: Map<string, { name: string; services: Set<string> }> }>();
  for (const s of services) {
    const id = Number(s.deviceId), d = by.get(id) ?? { roles: new Set<string>(), accounts: new Map() }; by.set(id, d);
    if (s.startType === 'DISABLED') continue;
    const name = text(s.name), role = roleOf(name), account = text(s.userName);
    if (role) d.roles.add(role);
    if (!account || BUILT_IN.test(account)) continue;
    const a = d.accounts.get(account.toLowerCase()) ?? { name: account, services: new Set<string>() }; d.accounts.set(account.toLowerCase(), a);
    a.services.add(text(s.displayName) || name);
  }
  const sorted = (s: Iterable<string>) => [...s].sort((a, b) => a.localeCompare(b));
  return new Map([...by].map(([id, d]) => [id, { roles: sorted(d.roles), accounts: sorted([...d.accounts.values()].map((a) => `${a.name}: ${sorted(a.services).join(', ')}`)) }]));
}
