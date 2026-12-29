# Feature completeness

Atlas against Hudu 2.50.3, page by page. A line is ticked when it works in a browser and has tests.

## 1. Accounts and sign-in
- [x] Two-factor sign-in, recovery codes, "required for everyone", reset by an administrator
- [x] Single sign-on (OpenID Connect)
- [x] Slowing down password guessing
- [x] Profile page: name, email, password, time zone, avatar
- [x] Password generator defaults

## 2. Lists, labels, flags, IPAM, racks
- [ ] Lists with items, and a drop-down field type for layouts
- [ ] Labels on records
- [ ] Flag types: add, edit, delete; edit a flag
- [ ] IPAM: status, role, parent network, VLAN zones, IP addresses
- [ ] Rack roles; description, serial, asset tag, width, wattage, descending units

## 3. Files and writing
- [ ] File uploads on records, photos with folders
- [ ] Article editor that keeps formatting; public article links
- [ ] Clients: parent, logo, nickname, second address line, country, map link, quick notes, portal overview
- [ ] Own logos, custom CSS

## 4. Email and automation
- [ ] Email setup (SMTP and Microsoft Graph) with a test message
- [ ] Invitations and password reset by email
- [ ] Alerts
- [ ] Workflows
- [ ] Website monitoring: reachability, DNS, SSL, domain expiry, SPF / DKIM / DMARC
- [ ] Secure notes

## 5. Everyday work
- [ ] Archive and restore for every record type (Museum)
- [ ] Move a record to another client
- [ ] Runs with an assignee and a due date; My Tasks
- [ ] Gold Standards, Leaderboard, Documentation Quality
- [ ] General settings: client wording, week start, time zone, core tools on / off
- [ ] Create and add another; shortcuts page; dashboard background

## 6. In and out
- [ ] Meraki, Datto, Slide, Pax8, Microsoft 365 and Azure as assets
- [ ] Client portal
- [ ] PDF handoff, QR labels, scheduled S3 export, API documentation
- [ ] Assistant with your own AI provider, and an MCP server
- [ ] Import from Hudu

## Left out on purpose
Hudu's own products and business: Radar (network scanner), Bridge, the License Key and billing pages, External Apps
(Hudu's browser extension and mobile app), community, feedback and release-notes links.
