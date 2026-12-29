# Feature completeness

Atlas against Hudu 2.50.3, page by page. A line is ticked when it works in a browser and has tests.

## 1. Accounts and sign-in
- [x] Two-factor sign-in, recovery codes, "required for everyone", reset by an administrator
- [x] Single sign-on (OpenID Connect)
- [x] Slowing down password guessing
- [x] Profile page: name, email, password, time zone, avatar
- [x] Password generator defaults

## 2. Lists, labels, flags, IPAM, racks
- [x] Lists with items, and a drop-down field type for layouts
- [x] Labels on records
- [x] Flag types: add, edit, delete; edit a flag
- [x] IPAM: status, role, parent network, VLAN zones, IP addresses
- [x] Rack roles; description, serial, asset tag, width, wattage, descending units

## 3. Files and writing
- [x] File uploads on records, photos with folders
- [x] Article editor that keeps formatting; public article links
- [x] Clients: parent, logo, nickname, second address line, country, map link, quick notes, portal overview
- [x] Own logos, custom CSS

## 4. Email and automation
- [x] Email setup (SMTP and Microsoft Graph) with a test message
- [x] Invitations and password reset by email
- [x] Alerts
- [x] Workflows
- [x] Website monitoring: reachability, DNS, SSL, domain expiry, SPF / DKIM / DMARC
- [x] Secure notes

## 5. Everyday work
- [x] Archive and restore for every record type (Hudu's Museum, here: Archived)
- [x] Move a record to another client
- [x] Runs with an assignee and a due date; My Tasks
- [x] Gold Standards, Leaderboard, Documentation Quality
- [x] General settings: client wording, time zone, core tools on / off (no week start: Atlas has no calendar that would use it)
- [x] Create and add another; shortcuts page; dashboard background

## 6. In and out
- [x] Meraki, Datto, Slide, Pax8, Microsoft 365 and Azure as assets
- [x] Client portal
- [x] PDF handoff, QR labels, scheduled S3 export, API documentation
- [x] Assistant with your own AI provider, and an MCP server
- [x] Import from Hudu
- [x] My Vault: folders, export, import from other password managers; folders for a client's passwords

## Left out on purpose
Hudu's own products and business: Radar (network scanner), Bridge, the License Key and billing pages, External Apps
(Hudu's browser extension and mobile app), rights per password folder (Atlas gives rights per client), community, feedback and release-notes links.
