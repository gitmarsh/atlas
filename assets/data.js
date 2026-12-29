/* Sample data for the prototype. It mirrors the ExampleCo demo records on the reference site.
   No real password values are included. Edit freely; the app copies this into browser storage on first run. */
window.SEED = {
 "user": {
  "name": "Marshall Hearn",
  "short": "Marshall H.",
  "first": "Marshall",
  "role": "Super admin"
 },
 "instance": "Atlas",
 "flagTypes": [
  {
   "id": "critical",
   "name": "Critical",
   "color": "red"
  },
  {
   "id": "needs-review",
   "name": "Needs Review",
   "color": "yellow"
  },
  {
   "id": "break-glass",
   "name": "Break-Glass",
   "color": "purple"
  },
  {
   "id": "compliance",
   "name": "Compliance",
   "color": "blue"
  }
 ],
 "companies": [
  {
   "id": "exampleco",
   "name": "ExampleCo",
   "type": "Client",
   "idNumber": "EC-001",
   "address": "100 Innovation Drive\nSuite 400",
   "city": "Austin",
   "state": "TX",
   "zip": "78701",
   "phone": "+55 55 5234-5678",
   "fax": "+55 55 5234-5679",
   "website": "exampleco.com",
   "archived": false,
   "created": "2026-05-30T02:22:00",
   "notes": "<h3>Hours of Operation</h3><table><tbody><tr><td><strong>Monday – Friday</strong></td><td>8:00 AM – 5:00 PM CST</td></tr><tr><td><strong>Saturday – Sunday</strong></td><td>Closed</td></tr></tbody></table><h3>Emergency Contacts</h3><table><tbody><tr><td><strong>IT On-Call</strong></td><td>(555) 100-9999</td></tr><tr><td><strong>Building Security</strong></td><td>(555) 100-8000</td></tr><tr><td><strong>Facilities Manager</strong></td><td>(555) 100-8500</td></tr></tbody></table><h3>Key Links</h3><table><tbody><tr><td><strong>Helpdesk Portal</strong></td><td>support.exampleco.com</td></tr><tr><td><strong>VPN Client</strong></td><td>vpn.exampleco.com</td></tr><tr><td><strong>Password Reset</strong></td><td>passwordreset.exampleco.com</td></tr><tr><td><strong>Knowledge Base</strong></td><td>kb.exampleco.com</td></tr></tbody></table>"
  }
 ],
 "layouts": [
  {
   "id": "applications",
   "name": "Applications",
   "icon": "applications",
   "desc": "Track software, licenses, and SaaS tools",
   "cols": [
    "Category",
    "Version",
    "Importance"
   ]
  },
  {
   "id": "backup",
   "name": "Backup",
   "icon": "backup",
   "desc": "Document backup jobs, schedules, and retention policies",
   "cols": [
    "Backup Frequency",
    "Local Location",
    "Who approves backup requests?"
   ]
  },
  {
   "id": "cellular-backup",
   "name": "Cellular Backup",
   "icon": "cellular-backup",
   "desc": "Document LTE/5G failover devices and data plans",
   "cols": [
    "Device Model",
    "SIM Number",
    "Phone Number"
   ]
  },
  {
   "id": "computer-assets",
   "name": "Computer Assets",
   "icon": "computer-assets",
   "desc": "Manage workstations, laptops, and desktops",
   "cols": [
    "Model",
    "Service tag",
    "Operating system"
   ]
  },
  {
   "id": "contracts-slas",
   "name": "Contracts & SLAs",
   "icon": "contracts-slas",
   "desc": "Manage MSAs, SLAs, and support agreements",
   "cols": [
    "Parties",
    "Start Date",
    "End Date"
   ]
  },
  {
   "id": "databases",
   "name": "Databases",
   "icon": "databases",
   "desc": "Track database instances, engines, and backup schedules",
   "cols": [
    "Version",
    "Host Server",
    "Port"
   ]
  },
  {
   "id": "door-access-systems",
   "name": "Door Access Systems",
   "icon": "door-access-systems",
   "desc": "Document physical access control systems",
   "cols": [
    "Manufacturer",
    "Management URL",
    "Panel Location"
   ]
  },
  {
   "id": "email",
   "name": "Email",
   "icon": "email",
   "desc": "Document email accounts, domains, and mail servers",
   "cols": [
    "Webmail URL",
    "Admin Portal URL"
   ]
  },
  {
   "id": "file-sharing",
   "name": "File Sharing",
   "icon": "file-sharing",
   "desc": "Map shared drives, DFS paths, and cloud storage",
   "cols": [
    "Server / Host",
    "Share Path",
    "Mapped Drive Letter"
   ]
  },
  {
   "id": "insurance-policies",
   "name": "Insurance Policies",
   "icon": "insurance-policies",
   "desc": "Track cyber, liability, and property coverage",
   "cols": [
    "Carrier",
    "Policy Number",
    "Coverage Limit"
   ]
  },
  {
   "id": "mobile-devices",
   "name": "Mobile Devices",
   "icon": "mobile-devices",
   "desc": "Track phones, tablets, and hotspots",
   "cols": [
    "Make / Model",
    "Serial Number",
    "Phone Number"
   ]
  },
  {
   "id": "nas",
   "name": "NAS",
   "icon": "nas",
   "desc": "Document NAS devices, RAID levels, and shares",
   "cols": [
    "Model",
    "Serial Number",
    "Total Capacity"
   ]
  },
  {
   "id": "phone-systems-voip",
   "name": "Phone Systems / VoIP",
   "icon": "phone-systems-voip",
   "desc": "Document PBX systems, SIP trunks, and extensions",
   "cols": [
    "Provider",
    "Management URL",
    "Main Number"
   ]
  },
  {
   "id": "requests-for-change",
   "name": "Requests for Change",
   "icon": "requests-for-change",
   "desc": "Log change requests and approval workflows",
   "cols": [
    "Change Request Number"
   ]
  },
  {
   "id": "security-cameras",
   "name": "Security Cameras",
   "icon": "security-cameras",
   "desc": "Document camera systems, NVRs, and retention",
   "cols": [
    "Manufacturer / Platform",
    "NVR / DVR Model",
    "Management URL"
   ]
  },
  {
   "id": "special-role-devices",
   "name": "Special Role Devices",
   "icon": "special-role-devices",
   "desc": "Document servers, NAS, UPS, and other infrastructure",
   "cols": [
    "IP Address",
    "Management URL/IP",
    "Vendor"
   ]
  },
  {
   "id": "ups-pdu",
   "name": "UPS / PDU",
   "icon": "ups-pdu",
   "desc": "Track UPS units, battery health, and load ratings",
   "cols": [
    "Model",
    "Serial Number",
    "VA Rating"
   ]
  },
  {
   "id": "vendors",
   "name": "Vendors",
   "icon": "vendors",
   "desc": "Track vendor contacts, contracts, and support details",
   "cols": [
    "Status",
    "Use/Type of Vendor",
    "Webpage"
   ]
  },
  {
   "id": "virtual-machines",
   "name": "Virtual Machines",
   "icon": "virtual-machines",
   "desc": "Document VMs, hypervisors, and resource allocation",
   "cols": [
    "Host Server",
    "Operating System",
    "vCPUs"
   ]
  },
  {
   "id": "voip-phones",
   "name": "VoIP Phones",
   "icon": "voip-phones",
   "desc": "Track VoIP handsets, extensions, and assignments",
   "cols": [
    "Make / Model",
    "MAC Address",
    "Extension"
   ]
  }
 ],
 "assets": [
  {
   "id": "0b4fa68fe6bf",
   "company": "exampleco",
   "layout": "backup",
   "name": "Nightly Server Backup",
   "fields": [
    {
     "l": "Backup Description",
     "v": "Full image backup of SRV-DC01, SRV-FILE01, and SQL databases. Covers Active Directory, shared files, and financial data.",
     "html": "<p>Full image backup of SRV-DC01, SRV-FILE01, and SQL databases. Covers Active Directory, shared files, and financial data.</p>",
     "full": 1
    },
    {
     "l": "Backup Frequency",
     "v": "Daily at 11:00 PM CST"
    },
    {
     "h": "Local Backup"
    },
    {
     "l": "Local Location",
     "v": "D:\\Backups\\Nightly"
    },
    {
     "h": "Offsite Backup"
    },
    {
     "l": "Who approves backup requests?",
     "v": "IT Admin"
    },
    {
     "l": "Notes",
     "v": "Retention: 30 daily / 12 monthly / 1 yearly Restore tested quarterly — last test passed March 10. Offsite replication to Azure Blob Storage (US South Central) runs at 2:00 AM.",
     "html": "<p><strong>Retention:</strong> 30 daily / 12 monthly / 1 yearly</p><p>Restore tested quarterly — last test passed March 10. Offsite replication to Azure Blob Storage (US South Central) runs at 2:00 AM.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "16aaaa01b63a",
   "company": "exampleco",
   "layout": "insurance-policies",
   "name": "Cyber Liability — Coalition",
   "fields": [
    {
     "l": "Carrier",
     "v": "Coalition"
    },
    {
     "l": "Policy Number",
     "v": "CYB-2026-118842"
    },
    {
     "l": "Coverage Limit",
     "v": "$2,000,000 aggregate"
    },
    {
     "l": "Deductible",
     "v": "$10,000"
    },
    {
     "l": "Renewal Date",
     "v": "Saturday, 01 Aug. 2026"
    },
    {
     "l": "Agent Contact",
     "v": "Lindsey Park — lindsey@coalitioninc.com — (415) 555-0190"
    },
    {
     "l": "Notes",
     "v": "Covers ransomware response, regulatory fines, and business interruption. Annual security assessment required to maintain rate. Reviewed by Sarah Chen each May.",
     "html": "<p>Covers ransomware response, regulatory fines, and business interruption. Annual security assessment required to maintain rate. Reviewed by Sarah Chen each May.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "268e9be36b63",
   "company": "exampleco",
   "layout": "mobile-devices",
   "name": "iPhone 15 — James Rivera",
   "fields": [
    {
     "l": "Make / Model",
     "v": "Apple iPhone 15 Pro"
    },
    {
     "l": "Serial Number",
     "v": "F2LZX9KQPN"
    },
    {
     "l": "Phone Number",
     "v": "+55 55 5200-3015"
    },
    {
     "l": "IMEI",
     "v": "356789012345678"
    },
    {
     "l": "Carrier",
     "v": "Verizon"
    },
    {
     "l": "Assigned User",
     "v": "James Rivera"
    },
    {
     "l": "MDM Enrolled",
     "v": "Yes"
    },
    {
     "l": "Notes",
     "v": "Enrolled in Intune; corporate apps (Outlook, Teams, Authenticator) pushed via MDM. Personal data isolated under work profile. Used for on-call rotation.",
     "html": "<p>Enrolled in Intune; corporate apps (Outlook, Teams, Authenticator) pushed via MDM. Personal data isolated under work profile. Used for on-call rotation.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "3b1af5cb75ee",
   "company": "exampleco",
   "layout": "nas",
   "name": "Synology RS1221+ — Backup Target",
   "fields": [
    {
     "l": "Model",
     "v": "RS1221+"
    },
    {
     "l": "Serial Number",
     "v": "2240VRR12345"
    },
    {
     "l": "Total Capacity",
     "v": "32 TB raw / ~22 TB usable"
    },
    {
     "l": "RAID Level",
     "v": "SHR-2 (4x 8 TB)"
    },
    {
     "l": "IP Address",
     "v": "192.168.1.20"
    },
    {
     "l": "Shares",
     "v": "backup$ — Veeam repository for nightly server backups archive$ — Cold storage for closed-out finance years",
     "html": "<p><strong>backup$</strong> — Veeam repository for nightly server backups</p><p><strong>archive$</strong> — Cold storage for closed-out finance years</p>",
     "full": 1
    },
    {
     "l": "Notes",
     "v": "Mounted in server rack, Suite 401. Hyper Backup replicates the backup share off-site to Azure Blob nightly at 2:00 AM. DSM auto-updates enabled for security patches only.",
     "html": "<p>Mounted in server rack, Suite 401. Hyper Backup replicates the backup share off-site to Azure Blob nightly at 2:00 AM. DSM auto-updates enabled for security patches only.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "451074a68034",
   "company": "exampleco",
   "layout": "databases",
   "name": "SQL01 — Finance Database",
   "fields": [
    {
     "l": "Version",
     "v": "2022 Standard"
    },
    {
     "l": "Host Server",
     "v": "SRV-DC02"
    },
    {
     "l": "Port",
     "v": "1433"
    },
    {
     "l": "Size",
     "v": "42 GB"
    },
    {
     "l": "Backup Schedule",
     "v": "Nightly at 1:00 AM CST (full), hourly transaction-log backups"
    },
    {
     "l": "Notes",
     "v": "Backing store for QuickBooks Online local connector and the internal expense reporting tool. Restore tested quarterly. Only Sarah Chen and the IT Admin have direct DB access.",
     "html": "<p>Backing store for QuickBooks Online local connector and the internal expense reporting tool. Restore tested quarterly. Only Sarah Chen and the IT Admin have direct DB access.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "4c171eda986e",
   "company": "exampleco",
   "layout": "vendors",
   "name": "Dell Technologies",
   "fields": [
    {
     "l": "Status",
     "v": "Active"
    },
    {
     "l": "Use/Type of Vendor",
     "v": "Hardware — Workstations & Servers"
    },
    {
     "l": "Webpage",
     "v": "https://www.dell.com"
    },
    {
     "l": "Purchasing Terms",
     "v": "Net 30"
    },
    {
     "h": "Primary POC"
    },
    {
     "l": "POC Title",
     "v": "Account Manager"
    },
    {
     "l": "POC Name",
     "v": "Mike Tran"
    },
    {
     "l": "POC Email Address",
     "v": "mike.tran@dell.com",
     "href": "mailto:mike.tran@dell.com"
    },
    {
     "l": "POC Phone Number",
     "v": "(800) 456-7890"
    },
    {
     "l": "Contract",
     "v": "ProSupport Plus — next-business-day on-site"
    },
    {
     "l": "Notes",
     "v": "Preferred vendor for all workstations and servers. Volume discount applies to orders of 5+ units. Quote turnaround is typically 24 hours.",
     "html": "<p>Preferred vendor for all workstations and servers. Volume discount applies to orders of 5+ units. Quote turnaround is typically 24 hours.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "4f01c7634ab7",
   "company": "exampleco",
   "layout": "cellular-backup",
   "name": "Cradlepoint IBR900 — Failover",
   "fields": [
    {
     "l": "Device Model",
     "v": "Cradlepoint IBR900"
    },
    {
     "l": "SIM Number",
     "v": "8901-2345-6789-0123-456"
    },
    {
     "l": "Phone Number",
     "v": "(512) 555-7700"
    },
    {
     "l": "IP Address",
     "v": "192.168.1.254"
    },
    {
     "l": "Data Plan",
     "v": "20 GB/month — pooled (Verizon Business)"
    },
    {
     "l": "Failover Only",
     "v": "Yes"
    },
    {
     "l": "Notes",
     "v": "Connected to WAN2 on the Fortigate. Activates only if Spectrum primary fiber drops for more than 60 seconds. Tested quarterly.",
     "html": "<p>Connected to WAN2 on the Fortigate. Activates only if Spectrum primary fiber drops for more than 60 seconds. Tested quarterly.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "6ed30255b967",
   "company": "exampleco",
   "layout": "applications",
   "name": "Microsoft 365 Business Premium",
   "fields": [
    {
     "l": "Version",
     "v": "Latest (auto-updated)"
    },
    {
     "l": "Business Impact",
     "v": "Critical — all email, file storage, and internal communication depends on this. Downtime affects every department.",
     "html": "<p>Critical — all email, file storage, and internal communication depends on this. Downtime affects every department.</p>",
     "full": 1
    },
    {
     "l": "Application Champion",
     "v": "IT Admin"
    },
    {
     "h": "Licensing & Support Information"
    },
    {
     "l": "Notes",
     "v": "Company-wide license — includes Exchange Online, SharePoint, Teams, and Intune. Licensed for 25 seats. Renewal date: January 15.",
     "html": "<p>Company-wide license — includes Exchange Online, SharePoint, Teams, and Intune.</p><p>Licensed for 25 seats. Renewal date: January 15.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "777fa63b9cb1",
   "company": "exampleco",
   "layout": "contracts-slas",
   "name": "Dell ProSupport Plus — Workstations",
   "fields": [
    {
     "l": "Parties",
     "v": "ExampleCo and Dell Technologies"
    },
    {
     "l": "Start Date",
     "v": "Wednesday, 15 Jan. 2025"
    },
    {
     "l": "End Date",
     "v": "Friday, 14 Jan. 2028"
    },
    {
     "l": "Auto-Renew",
     "v": "No"
    },
    {
     "l": "Value",
     "v": "$8,400 (3-year term)"
    },
    {
     "l": "Notes",
     "v": "Covers next-business-day on-site support for all Dell OptiPlex and ProEdge workstations. Account manager: Mike Tran (mike.tran@dell.com).",
     "html": "<p>Covers next-business-day on-site support for all Dell OptiPlex and ProEdge workstations. Account manager: Mike Tran (mike.tran@dell.com).</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "8d7bf867b0a8",
   "company": "exampleco",
   "layout": "security-cameras",
   "name": "Ubiquiti UniFi Protect — Main Office",
   "fields": [
    {
     "l": "Manufacturer / Platform",
     "v": "Ubiquiti UniFi Protect"
    },
    {
     "l": "NVR / DVR Model",
     "v": "UniFi Network Video Recorder (UNVR)"
    },
    {
     "l": "Management URL",
     "v": "https://unifi.example.local"
    },
    {
     "l": "Total Cameras",
     "v": "8"
    },
    {
     "l": "Retention Period",
     "v": "30 days"
    },
    {
     "l": "Storage Capacity",
     "v": "8 TB (4x 2 TB HDD, RAID 1)"
    },
    {
     "l": "Camera Locations",
     "v": "Reception: G4 Pro, ceiling-mounted Back entrance: G4 Bullet Server room: G4 Instant Main hallways: 5x G4 Dome",
     "html": "<p><strong>Reception:</strong> G4 Pro, ceiling-mounted</p><p><strong>Back entrance:</strong> G4 Bullet</p><p><strong>Server room:</strong> G4 Instant</p><p><strong>Main hallways:</strong> 5x G4 Dome</p>",
     "full": 1
    },
    {
     "l": "Notes",
     "v": "Footage exports require IT Admin approval. Smart detection alerts (person/vehicle) routed to a private Teams channel.",
     "html": "<p>Footage exports require IT Admin approval. Smart detection alerts (person/vehicle) routed to a private Teams channel.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "9cf9e8418a81",
   "company": "exampleco",
   "layout": "file-sharing",
   "name": "\\\\SRV-FILE01\\Shared",
   "fields": [
    {
     "l": "Server / Host",
     "v": "SRV-FILE01"
    },
    {
     "l": "Share Path",
     "v": "\\\\SRV-FILE01\\Shared"
    },
    {
     "l": "Mapped Drive Letter",
     "v": "S:"
    },
    {
     "l": "Permissions",
     "v": "Finance: Read/Write to S:\\Finance (AD group: corp\\\\finance) Engineering: Read/Write to S:\\Engineering (AD group: corp\\\\engineering) Everyone: Read-only to S:\\Public",
     "html": "<p><strong>Finance:</strong> Read/Write to S:\\Finance (AD group: corp\\\\finance)</p><p><strong>Engineering:</strong> Read/Write to S:\\Engineering (AD group: corp\\\\engineering)</p><p><strong>Everyone:</strong> Read-only to S:\\Public</p>",
     "full": 1
    },
    {
     "l": "Notes",
     "v": "VSS snapshots every 4 hours, 7-day retention. Replicated nightly to the Synology NAS as the off-host backup target.",
     "html": "<p>VSS snapshots every 4 hours, 7-day retention. Replicated nightly to the Synology NAS as the off-host backup target.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "ae9ddf891990",
   "company": "exampleco",
   "layout": "voip-phones",
   "name": "Polycom VVX 450 — Reception",
   "fields": [
    {
     "l": "Make / Model",
     "v": "Polycom VVX 450"
    },
    {
     "l": "MAC Address",
     "v": "00:04:F2:8B:3C:7A"
    },
    {
     "l": "Extension",
     "v": "1000"
    },
    {
     "l": "Assigned User",
     "v": "Reception (shared)"
    },
    {
     "l": "IP Address",
     "v": "192.168.30.21"
    },
    {
     "l": "Provisioning Server",
     "v": "RingCentral (zero-touch via MAC import)"
    },
    {
     "l": "Notes",
     "v": "Front-desk handset. Forwards to the auto-attendant after 5 rings if unanswered. PoE-powered from SW-CORE-01 port 12.",
     "html": "<p>Front-desk handset. Forwards to the auto-attendant after 5 rings if unanswered. PoE-powered from SW-CORE-01 port 12.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "b23deacead95",
   "company": "exampleco",
   "layout": "requests-for-change",
   "name": "Firewall Rule — Allow VPN Split Tunnel",
   "fields": [
    {
     "l": "Change Request Number",
     "v": "CR-001"
    },
    {
     "l": "Rollout Plan",
     "v": "1. Update firewall policy to allow split-tunnel routing for VPN client subnet (10.8.0.0/24). 2. Test with James Rivera's laptop — confirm local printer access + internet. 3. Roll out to all VPN users during next maintenance window. Rollback: Revert firewall rule and restart VPN service.",
     "html": "<p><strong>1.</strong> Update firewall policy to allow split-tunnel routing for VPN client subnet (10.8.0.0/24).</p><p><strong>2.</strong> Test with James Rivera's laptop — confirm local printer access + internet.</p><p><strong>3.</strong> Roll out to all VPN users during next maintenance window.</p><p><strong>Rollback:</strong> Revert firewall rule and restart VPN service.</p>",
     "full": 1
    },
    {
     "l": "Comments",
     "v": "Requested by James Rivera. Remote users currently lose local printer access when connected to VPN. Split-tunnel resolves this with low risk — only affects outbound traffic routing.",
     "html": "<p>Requested by James Rivera. Remote users currently lose local printer access when connected to VPN. Split-tunnel resolves this with low risk — only affects outbound traffic routing.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "b950cad05d1e",
   "company": "exampleco",
   "layout": "special-role-devices",
   "name": "SRV-DC01 (Domain Controller)",
   "fields": [
    {
     "l": "IP Address",
     "v": "192.168.1.5"
    },
    {
     "h": "Management"
    },
    {
     "l": "Management URL/IP",
     "v": "https://192.168.1.5:443/idrac"
    },
    {
     "l": "Vendor",
     "v": "Dell — ProSupport Plus"
    },
    {
     "l": "Notes",
     "v": "Role: Primary Domain Controller / DNS / DHCP OS: Windows Server 2022 Standard Hardware: Dell PowerEdge R650xs — 64 GB RAM, 2x 960 GB SSD RAID 1 Hosts Active Directory, internal DNS, and DHCP for 192.168.1.0/24. Backed up nightly. iDRAC configured for out-of-band management.",
     "html": "<p><strong>Role:</strong> Primary Domain Controller / DNS / DHCP</p><p><strong>OS:</strong> Windows Server 2022 Standard</p><p><strong>Hardware:</strong> Dell PowerEdge R650xs — 64 GB RAM, 2x 960 GB SSD RAID 1</p><p>Hosts Active Directory, internal DNS, and DHCP for 192.168.1.0/24. Backed up nightly. iDRAC configured for out-of-band management.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": [],
   "rack": {
    "name": "Server Room — Rack A",
    "pos": "Front Rows 3 to 4"
   }
  },
  {
   "id": "c4a67dc068f3",
   "company": "exampleco",
   "layout": "ups-pdu",
   "name": "APC Smart-UPS 1500VA — Server Rack",
   "fields": [
    {
     "l": "Model",
     "v": "Smart-UPS SMT1500RM2UC"
    },
    {
     "l": "Serial Number",
     "v": "AS2034123456"
    },
    {
     "l": "VA Rating",
     "v": "1500 VA / 1000 W"
    },
    {
     "l": "Runtime (Minutes)",
     "v": "30 minutes at current load (~450 W)"
    },
    {
     "l": "Management IP",
     "v": "192.168.1.10"
    },
    {
     "l": "Last Battery Replacement",
     "v": "Monday, 10 Jun. 2024"
    },
    {
     "l": "Next Battery Replacement",
     "v": "Thursday, 10 Jun. 2027"
    },
    {
     "l": "Notes",
     "v": "Powers SRV-DC01, SRV-FILE01, SW-CORE-01, and the FortiGate. PowerChute Network Shutdown installed on both servers — graceful shutdown triggers at 5 minutes remaining.",
     "html": "<p>Powers SRV-DC01, SRV-FILE01, SW-CORE-01, and the FortiGate. PowerChute Network Shutdown installed on both servers — graceful shutdown triggers at 5 minutes remaining.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "cfdbc967cd84",
   "company": "exampleco",
   "layout": "phone-systems-voip",
   "name": "RingCentral MVP — Cloud PBX",
   "fields": [
    {
     "l": "Provider",
     "v": "RingCentral"
    },
    {
     "l": "Management URL",
     "v": "https://service.ringcentral.com"
    },
    {
     "l": "Main Number",
     "v": "+55 55 5100-1000"
    },
    {
     "l": "DID Range",
     "v": "(555) 100-2000 – (555) 100-2099"
    },
    {
     "l": "Extension Range",
     "v": "1000 – 1999"
    },
    {
     "l": "Notes",
     "v": "25 active extensions. e911 verified for the Austin office (123 Commerce Dr, Suite 400). Auto-attendant routes after-hours to the on-call queue. Account #RC-EXC-00112.",
     "html": "<p>25 active extensions. e911 verified for the Austin office (123 Commerce Dr, Suite 400). Auto-attendant routes after-hours to the on-call queue. Account #RC-EXC-00112.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "dba90bcb0149",
   "company": "exampleco",
   "layout": "virtual-machines",
   "name": "VM-FIN01 — QuickBooks Host",
   "fields": [
    {
     "l": "Host Server",
     "v": "SRV-DC02"
    },
    {
     "l": "Operating System",
     "v": "Windows Server 2022 Standard"
    },
    {
     "l": "vCPUs",
     "v": "4"
    },
    {
     "l": "RAM",
     "v": "8 GB"
    },
    {
     "l": "Storage",
     "v": "200 GB (Dynamic VHDX)"
    },
    {
     "l": "IP Address",
     "v": "192.168.1.30"
    },
    {
     "l": "Notes",
     "v": "Runs the QuickBooks Online local connector and the SFTP gateway used by the bank's lockbox file drop. Snapshots taken nightly before the QB sync; retained 7 days.",
     "html": "<p>Runs the QuickBooks Online local connector and the SFTP gateway used by the bank's lockbox file drop. Snapshots taken nightly before the QB sync; retained 7 days.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "e49c21908339",
   "company": "exampleco",
   "layout": "email",
   "name": "Exchange Online (M365)",
   "fields": [
    {
     "l": "Webmail URL",
     "v": "https://outlook.office365.com"
    },
    {
     "h": "Admin"
    },
    {
     "l": "Admin Portal URL",
     "v": "https://admin.microsoft.com"
    },
    {
     "l": "Notes",
     "v": "MX Record: example-com.mail.protection.outlook.com SPF / DKIM / DMARC: All configured and passing Mailboxes: 25 active users Shared mailboxes: support@, billing@, info@ Anti-spam handled by Microsoft Defender for Office 365.",
     "html": "<p><strong>MX Record:</strong> example-com.mail.protection.outlook.com</p><p><strong>SPF / DKIM / DMARC:</strong> All configured and passing</p><p><strong>Mailboxes:</strong> 25 active users</p><p><strong>Shared mailboxes:</strong> support@, billing@, info@</p><p>Anti-spam handled by Microsoft Defender for Office 365.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "ff3c74c44924",
   "company": "exampleco",
   "layout": "door-access-systems",
   "name": "Brivo OnAir — Main Office",
   "fields": [
    {
     "l": "Manufacturer",
     "v": "Brivo"
    },
    {
     "l": "Management URL",
     "v": "https://account.brivo.com"
    },
    {
     "l": "Panel Location",
     "v": "Server room (Suite 401) — wall-mounted next to network rack"
    },
    {
     "l": "Total Doors",
     "v": "4"
    },
    {
     "l": "Notes",
     "v": "Controls front door, side entrance, server room, and executive suite. Badge-only access; 24/7 audit log retained for 90 days. Auto-locks at 6:00 PM CST weekdays, all day on weekends.",
     "html": "<p>Controls front door, side entrance, server room, and executive suite. Badge-only access; 24/7 audit log retained for 90 days. Auto-locks at 6:00 PM CST weekdays, all day on weekends.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "551710fb6fee",
   "company": "exampleco",
   "layout": "applications",
   "name": "QuickBooks Online",
   "fields": [
    {
     "l": "Version",
     "v": "Plus"
    },
    {
     "l": "Business Impact",
     "v": "High — invoicing and payroll cannot occur during an outage.",
     "html": "<p>High — invoicing and payroll cannot occur during an outage.</p>",
     "full": 1
    },
    {
     "l": "Application Champion",
     "v": "Sarah Chen"
    },
    {
     "h": "Licensing & Support Information"
    },
    {
     "l": "Notes",
     "v": "Used by the finance team for invoicing, payroll, and expense tracking. Integrated with company bank account.",
     "html": "<p>Used by the finance team for invoicing, payroll, and expense tracking. Integrated with company bank account.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "7fdf133bf0ef",
   "company": "exampleco",
   "layout": "computer-assets",
   "name": "DESKTOP-FIN-001",
   "fields": [
    {
     "l": "Model",
     "v": "Dell OptiPlex 7090"
    },
    {
     "l": "Memory",
     "v": "16 GB DDR4"
    },
    {
     "l": "Hard drive size",
     "v": "512 GB NVMe SSD"
    },
    {
     "l": "Service tag",
     "v": "HTJX9F3"
    },
    {
     "l": "Operating system",
     "v": "Windows 11 Pro 23H2"
    },
    {
     "l": "Notes",
     "v": "Assigned to Sarah Chen (Finance). Dual monitor setup at desk 4B.",
     "html": "<p>Assigned to Sarah Chen (Finance). Dual monitor setup at desk 4B.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  },
  {
   "id": "afe1ecb16218",
   "company": "exampleco",
   "layout": "computer-assets",
   "name": "LAPTOP-ENG-014",
   "fields": [
    {
     "l": "Model",
     "v": "Lenovo ThinkPad T14s Gen 4"
    },
    {
     "l": "Memory",
     "v": "32 GB DDR5"
    },
    {
     "l": "Hard drive size",
     "v": "1 TB NVMe SSD"
    },
    {
     "l": "Service tag",
     "v": "PF4RM2K"
    },
    {
     "l": "Operating system",
     "v": "Windows 11 Pro 23H2"
    },
    {
     "l": "Notes",
     "v": "Assigned to James Rivera (Engineering). VPN configured for remote access.",
     "html": "<p>Assigned to James Rivera (Engineering). VPN configured for remote access.</p>",
     "full": 1
    }
   ],
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "createdBy": "HuduBot",
   "comments": []
  }
 ],
 "passwords": [
  {
   "id": "f19e7e5078d8",
   "company": "exampleco",
   "name": "Domain Admin (AD)",
   "username": "admin@example.local",
   "notes": "Primary Active Directory administrator account for SRV-DC01. Use for domain-level changes only — day-to-day work should use personal admin accounts.",
   "asset": "b950cad05d1e",
   "url": "https://192.168.1.5:443/idrac"
  },
  {
   "id": "4274ece643cd",
   "company": "exampleco",
   "name": "Firewall Admin",
   "username": "fwadmin",
   "notes": "Admin login for the perimeter firewall. Web UI available at the gateway IP.",
   "url": "https://192.168.1.1"
  },
  {
   "id": "bc8303d970f8",
   "company": "exampleco",
   "name": "Microsoft 365 Admin",
   "username": "admin@example.com",
   "notes": "Global admin for the M365 tenant. MFA is enforced — OTP shown above. Break-glass use only.",
   "asset": "e49c21908339",
   "url": "https://admin.microsoft.com"
  },
  {
   "id": "a74683b81282",
   "company": "exampleco",
   "name": "QuickBooks Online",
   "username": "sarah.chen@example.com",
   "notes": "Finance team master login. Sarah Chen is the primary user — see People asset for contact info.",
   "url": "https://qbo.intuit.com"
  },
  {
   "id": "93e9465a257e",
   "company": "exampleco",
   "name": "Wi-Fi — CorpNet (RADIUS)",
   "username": "radius_svc@example.local",
   "notes": "Service account used by the RADIUS server to authenticate 802.1X wireless clients on the CorpNet SSID."
  }
 ],
 "passwordNote": "Not copied from the live site",
 "articles": [
  {
   "id": "f60e8fa0aa38",
   "company": "exampleco",
   "folder": "IT Procedures & Guides",
   "name": "Security Incident Response Plan",
   "html": "<h2>1. Identification</h2> <p>Determine if an incident is occurring. Common indicators:</p> <ul> <li>Unusual login activity (impossible travel, off-hours, failed MFA)</li> <li>Ransomware notes or encrypted files</li> <li>Reports of phishing emails that were clicked</li> <li>Unexpected outbound network traffic</li> <li>Alerts from EDR, SIEM, or Microsoft Defender</li> </ul> <h2>2. Containment</h2> <p><strong>Goal:</strong> Stop the spread without destroying evidence.</p> <ul> <li>Isolate affected machines from the network (disable Wi-Fi/ethernet, do <strong>not</strong> power off)</li> <li>Disable compromised accounts immediately</li> <li>Block known malicious IPs/domains at the firewall</li> <li>Revoke active sessions for compromised users</li> </ul> <h2>3. Eradication</h2> <ul> <li>Run full antivirus/EDR scans on affected and adjacent systems</li> <li>Remove any persistence mechanisms (scheduled tasks, registry keys, startup items)</li> <li>Patch the vulnerability that was exploited</li> <li>Reset all credentials that may have been exposed</li> </ul> <h2>4. Recovery</h2> <ul> <li>Restore from clean backups (verify backup integrity first)</li> <li>Re-enable accounts with fresh credentials and MFA</li> <li>Monitor closely for 48–72 hours for reinfection</li> <li>Bring systems online in phases — critical services first</li> </ul> <h2>5. Post-Incident</h2> <ul> <li>Document a timeline of events, actions taken, and outcome</li> <li>Conduct a blameless post-mortem within 5 business days</li> <li>Update this runbook with lessons learned</li> <li>Notify affected parties per legal/compliance requirements</li> </ul> <h2>Escalation Contacts</h2> <table> <thead><tr><th>Role</th><th>Name</th><th>Phone</th></tr></thead> <tbody> <tr><td>IT Lead</td><td>(update)</td><td>(update)</td></tr> <tr><td>Security Vendor</td><td>(update)</td><td>(update)</td></tr> <tr><td>Legal / Compliance</td><td>(update)</td><td>(update)</td></tr> <tr><td>Cyber Insurance</td><td>(update)</td><td>(update)</td></tr> </tbody> </table>",
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "public": false,
   "archived": false
  },
  {
   "id": "976975624a10",
   "company": "exampleco",
   "folder": "IT Procedures & Guides",
   "name": "New Employee Onboarding — IT Checklist",
   "html": "<h2>Before Day 1</h2> <ul> <li>Create Active Directory / Entra ID account</li> <li>Assign Microsoft 365 license</li> <li>Provision workstation — image, domain-join, install LOB apps</li> <li>Create email account and add to appropriate distribution lists</li> <li>Set up phone / Teams voice if applicable</li> <li>Prepare welcome packet with credentials (use a secure method — never plain email)</li> </ul> <h2>Day 1</h2> <ul> <li>Walk through workstation setup and dual-monitor arrangement</li> <li>Help user set up MFA (Authenticator app)</li> <li>Walk through VPN connection if remote/hybrid</li> <li>Verify email, Teams, and SharePoint access</li> <li>Confirm printer access and test print</li> <li>Show how to submit a helpdesk ticket</li> </ul> <h2>First Week Follow-Up</h2> <ul> <li>Verify all LOB applications are working</li> <li>Confirm badge/door access is active</li> <li>Check that backups are running for the new workstation</li> <li>Add user to any monitoring or asset management tools</li> </ul> <h2>Access Summary Template</h2> <table> <thead><tr><th>System</th><th>Username</th><th>Access Level</th><th>Provisioned?</th></tr></thead> <tbody> <tr><td>Active Directory</td><td>first.last</td><td>Standard User</td><td>☐</td></tr> <tr><td>Microsoft 365</td><td>first.last@company.com</td><td>Business Premium</td><td>☐</td></tr> <tr><td>VPN</td><td>first.last</td><td>Standard</td><td>☐</td></tr> <tr><td>Helpdesk Portal</td><td>first.last@company.com</td><td>End User</td><td>☐</td></tr> </tbody> </table>",
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "public": false,
   "archived": false
  },
  {
   "id": "ec70e11e232c",
   "company": "exampleco",
   "folder": "IT Procedures & Guides",
   "name": "Employee Offboarding — IT Checklist",
   "html": "<h2>Immediate Actions (Day of Departure)</h2> <ul> <li>Disable Active Directory / Entra ID account (do <strong>not</strong> delete yet)</li> <li>Reset the user's password to a random string</li> <li>Revoke all active sessions (M365, VPN, SSO apps)</li> <li>Remove from MFA — revoke Authenticator app registration</li> <li>Convert mailbox to shared mailbox and grant access to manager</li> <li>Set email auto-reply: \"This person is no longer with the organization…\"</li> <li>Disable/remove from VPN access</li> <li>Collect hardware: laptop, monitors, phone, badge, keys</li> </ul> <h2>Within 48 Hours</h2> <ul> <li>Transfer OneDrive files to manager or archive</li> <li>Remove user from all distribution lists and Teams channels</li> <li>Reassign any shared calendar ownership</li> <li>Remove from third-party SaaS apps (CRM, project management, etc.)</li> <li>Revoke any API keys or service account credentials the user managed</li> <li>Update asset records in Hudu — mark workstation as available</li> </ul> <h2>Within 30 Days</h2> <ul> <li>Archive or delete the AD account per retention policy</li> <li>Wipe and reimage the returned workstation</li> <li>Remove the M365 license</li> <li>Document any outstanding issues or knowledge transfer gaps</li> </ul>",
   "created": "2026-05-30T02:22:00",
   "updated": "2026-05-30T02:22:00",
   "public": false,
   "archived": false
  }
 ],
 "processes": [
  {
   "id": "3c7602507009",
   "company": "exampleco",
   "name": "New Employee Onboarding",
   "runs": 1,
   "complete": 0,
   "created": "2026-05-30",
   "tasks": [
    {
     "name": "Prepare workstation",
     "desc": "Image, configure, and stage the employee's workstation before day one.",
     "subs": [
      "Join to domain and apply group policies",
      "Install line-of-business applications",
      "Configure dual monitor and peripherals",
      "Apply all pending Windows updates",
      "Register in asset management (Hudu)",
      "Image workstation with standard build"
     ]
    },
    {
     "name": "Day 1 — user walkthrough",
     "desc": "Walk the new employee through their setup in person or via remote session.",
     "subs": [
      "Verify email, Teams, and SharePoint access",
      "Test printer access",
      "Walk through VPN connection",
      "Show how to submit a helpdesk ticket",
      "Help user set up MFA (Authenticator app)"
     ]
    },
    {
     "name": "First week follow-up",
     "desc": "Check in to catch anything that was missed during initial setup.",
     "subs": [
      "Confirm badge and door access is active",
      "Ensure backups are running for the workstation",
      "Verify all LOB applications are working"
     ]
    },
    {
     "name": "Create user accounts",
     "desc": "Provision all accounts the employee will need before their start date.",
     "subs": [
      "Assign Microsoft 365 license",
      "Create email address and add to distribution lists",
      "Set up VPN access if remote/hybrid",
      "Add to helpdesk portal as end user",
      "Create Active Directory / Entra ID account"
     ]
    }
   ]
  },
  {
   "id": "c4e36a7f3b54",
   "company": "exampleco",
   "name": "Server Maintenance — Monthly",
   "runs": 0,
   "complete": 0,
   "created": "2026-05-30",
   "tasks": [
    {
     "name": "Apply patches and updates",
     "desc": "Install approved patches. Follow change control if applicable.",
     "subs": [
      "Update firmware if vendor advisory requires it",
      "Update antivirus / EDR definitions",
      "Reboot server and confirm all services restart",
      "Install approved Windows/Linux security updates"
     ]
    },
    {
     "name": "Post-maintenance verification",
     "desc": "Verify everything is healthy after changes.",
     "subs": [
      "Test key application connectivity",
      "Confirm backup job kicks off on schedule",
      "Check resource utilization (CPU, RAM, disk)",
      "Verify all critical services are running"
     ]
    },
    {
     "name": "Documentation",
     "desc": "Update Hudu with what was done.",
     "subs": [
      "Note any issues encountered and resolution",
      "Update the asset record with current OS version",
      "Log patches applied with KB numbers"
     ]
    },
    {
     "name": "Pre-maintenance checks",
     "desc": "Verify the environment is healthy before making changes.",
     "subs": [
      "Review server event logs for critical errors",
      "Check disk space — flag anything above 85%",
      "Verify monitoring alerts are current and functioning",
      "Confirm full backup completed successfully"
     ]
    }
   ]
  }
 ],
 "websites": [
  {
   "id": "web-1",
   "company": "exampleco",
   "name": "https://www.example.com",
   "monitored": "2026-06-20T00:00:00",
   "status": "",
   "notes": ""
  }
 ],
 "networks": [
  {
   "id": "net-1",
   "company": "exampleco",
   "cidr": "192.168.1.0/24",
   "name": "Office LAN",
   "subnets": 0,
   "description": "",
   "utilization": "2%",
   "vlan": ""
  }
 ],
 "racks": [
  {
   "id": "ba17d9eddc78",
   "company": "exampleco",
   "name": "Server Room — Rack A",
   "height": 42,
   "start": 1,
   "utilization": "10%",
   "power": "0%",
   "draw": "0%",
   "units": {
    "1": {
     "r": "Cable management / patch panels"
    },
    "2": {
     "r": "Cable management / patch panels"
    },
    "3": {
     "a": "b950cad05d1e"
    },
    "4": {
     "a": "b950cad05d1e"
    },
    "8": {
     "r": "Reserved — future file server expansion"
    }
   }
  }
 ],
 "photos": [
  {
   "id": "photo-1",
   "company": "exampleco",
   "name": "Photo 1 (not copied)"
  }
 ],
 "expirations": [
  {
   "asset": "777fa63b9cb1",
   "type": "End Date",
   "date": "2028-01-14"
  },
  {
   "asset": "c4a67dc068f3",
   "type": "Next Battery Replacement",
   "date": "2027-06-10"
  }
 ],
 "flags": [
  {
   "id": "f1",
   "type": "article",
   "record": "f60e8fa0aa38",
   "flag": "compliance",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f2",
   "type": "asset",
   "record": "b23deacead95",
   "flag": "needs-review",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f3",
   "type": "password",
   "record": "bc8303d970f8",
   "flag": "break-glass",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f4",
   "type": "password",
   "record": "f19e7e5078d8",
   "flag": "break-glass",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f5",
   "type": "asset",
   "record": "0b4fa68fe6bf",
   "flag": "critical",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f6",
   "type": "asset",
   "record": "6ed30255b967",
   "flag": "critical",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f7",
   "type": "asset",
   "record": "e49c21908339",
   "flag": "critical",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  },
  {
   "id": "f8",
   "type": "asset",
   "record": "b950cad05d1e",
   "flag": "critical",
   "desc": "",
   "by": "HuduBot",
   "date": "2026-05-30"
  }
 ],
 "favorites": [],
 "vault": [],
 "recents": [
  {
   "type": "company",
   "id": "exampleco"
  },
  {
   "type": "asset",
   "id": "3b1af5cb75ee"
  },
  {
   "type": "password",
   "id": "f19e7e5078d8"
  }
 ],
 "activity": [
  {
   "who": "Marshall Hearn",
   "title": "Marshall Hearn",
   "action": "signed in",
   "at": "2026-12-26T19:20:00"
  },
  {
   "who": "Marshall Hearn",
   "title": "Marshall Hearn",
   "action": "updated profile",
   "at": "2026-12-26T19:12:00"
  },
  {
   "who": "Marshall Hearn",
   "title": "NinjaOne",
   "action": "created integration",
   "at": "2026-12-26T17:41:00"
  },
  {
   "who": "Marshall Hearn",
   "title": "ExampleCo",
   "action": "created",
   "at": "2026-05-30T02:22:00",
   "type": "company",
   "id": "exampleco",
   "company": "exampleco"
  }
 ],
 "integrations": [
  {
   "name": "Ninja",
   "next": "26 Dec. 2026 9:43 pm"
  }
 ],
 "users": [
  {
   "name": "Marshall Hearn",
   "email": "(hidden in prototype)",
   "groups": "",
   "role": "Super admin",
   "last": "26 Dec. 2026 7:20 pm"
  }
 ]
};
