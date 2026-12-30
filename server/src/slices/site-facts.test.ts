import { describe, expect, it } from 'vitest';
import { dnsProvider, emailProvider } from '../lib/site-facts.js';

describe('who runs the DNS and the mail of a domain', () => {
  it('goes by the names of the servers', () => {
    expect([['ada.ns.cloudflare.com'], ['ns-1.awsdns-01.org'], ['ns1-02.azure-dns.com'], ['dns1.registrar-servers.com'], ['ns1.some-host.net'], []].map(dnsProvider)).toEqual(['Cloudflare', 'Amazon Route 53', 'Microsoft Azure', 'Namecheap', 'some-host.net', '']);
    expect([['x.mail.protection.outlook.com'], ['aspmx.l.google.com'], ['mx1.x.iphmx.com'], ['mxa.pphosted.com', 'x.mail.protection.outlook.com'], ['mail.own.example'], []].map(emailProvider)).toEqual(['Microsoft 365', 'Google Workspace', 'Cisco Secure Email', 'Proofpoint', 'own.example', 'None']);
  });
});
