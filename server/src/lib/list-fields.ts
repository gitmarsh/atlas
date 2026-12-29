/* The drop-down fields of the layouts Atlas comes with: layout -> [label, list]. */
export const LIST_FIELDS: Record<string, [label: string, listId: string][]> = {
  applications: [['Category', 'list-1'], ['Importance', 'list-2']],
  backup: [['Backup Type', 'list-7'], ['Backup Technology', 'list-6'], ['Backup Window', 'list-8'], ['Local Retention Policy', 'list-3'], ['Offsite Provider', 'list-4'], ['Offsite Replication', 'list-5']],
  'cellular-backup': [['Carrier', 'list-9']],
  'computer-assets': [['Brand', 'list-14']],
  'contracts-slas': [['Contract Type', 'list-15']],
  databases: [['Database Engine', 'list-16']],
  'door-access-systems': [['System Type', 'list-0']],
  email: [['Email Host', 'list-18'], ['Anti-Spam Solution', 'list-17']],
  'file-sharing': [['Type', 'list-19']],
  'hyper-visor': [['Platform', 'list-20']],
  'insurance-policies': [['Policy Type', 'list-21']],
  'mobile-devices': [['Device Type', 'list-22'], ['Carrier', 'list-9']],
  nas: [['Manufacturer', 'list-23']],
  'phone-systems-voip': [['System Type', 'list-24']],
  'requests-for-change': [['Status', 'list-13'], ['Priority', 'list-11'], ['Impact to Business', 'list-10'], ['Risk to Business', 'list-12']],
};
