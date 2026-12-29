/* Where the layouts Atlas comes with stand in the sidebar, and what one record of them is called. Both can be changed per layout. */
export const LAYOUT_GROUPS: Record<string, string> = Object.fromEntries(Object.entries({
  Devices: ['computer-assets', 'mobile-devices', 'virtual-machines', 'hyper-visor', 'nas', 'printing', 'special-role-devices', 'environment-sensors', 'ups-pdu', 'voip-phones'],
  Network: ['firewalls', 'switches', 'wireless', 'lan', 'isp-wan-circuits', 'cellular-backup', 'network-devices'],
  Services: ['active-directory-identity', 'applications', 'backup', 'cloud-accounts', 'databases', 'email', 'file-sharing', 'licenses', 'phone-systems-voip', 'api-secrets'],
  Security: ['security', 'security-cameras', 'door-access-systems'],
  Business: ['people', 'locations', 'vendors', 'contracts-slas', 'insurance-policies', 'requests-for-change'],
}).flatMap(([group, ids]) => ids.map((id) => [id, group])));
