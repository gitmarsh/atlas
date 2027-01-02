/* Everything an administrator can do in Atlas, as the assistant sees it: the routes of the API reference, those only the page
   uses, and the few it stays out of, each with the reason. A test compares this with the routes there are, so a new one is
   never forgotten: it is described here or in lib/api-docs.ts, or closed on purpose. */
import { API } from '../lib/api-docs.js';

export interface Action { method: string; url: string; what: string; area: string; body?: Record<string, unknown> }
type Doc = [method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, what: string, body?: Record<string, unknown>];
const fields = [{ id: 'plate', label: 'Plate', type: 'text' }], trigger = { event: 'expiration', days: [30] };
const MORE: [area: string, items: Doc[]][] = [
  ['Users and groups', [
    ['POST', '/api/admin/users/:id/invite', 'Send or renew the invitation. Answers with its link'], ['POST', '/api/admin/users/:id/password', 'Set a new password for somebody. Signs them out everywhere', { password: '«new password»' }], ['DELETE', '/api/admin/users/:id/2fa', 'Reset two-factor sign-in and passkeys of somebody who lost them']]],
  ['API keys', [['GET', '/api/admin/api-keys', 'The API keys, without the keys themselves'], ['POST', '/api/admin/api-keys', 'Create an API key. scope is all or the id of a client', { name: 'Reports', scope: 'all', ips: [], expires: '2027-12-31' }], ['DELETE', '/api/admin/api-keys/:id', 'Delete an API key. Programs that use it stop working']]],
  ['Settings', [
    ['GET', '/api/admin/settings/:section', 'Settings of a section: general, security, design, standards (what every client should have) or portal (what the client portal shows)'], ['PUT', '/api/admin/settings/:section', 'Change settings of a section: general, security, design, standards or portal. Only the fields you send change. Read them first', { instance: 'Atlas' }],
    ['GET', '/api/admin/mail', 'Email settings, and mails that wait or failed'], ['PUT', '/api/admin/mail', 'Change the email settings. kind is off, smtp or graph', { kind: 'smtp', host: 'mail.example.com', port: 587, security: 'starttls', from: 'atlas@example.com' }], ['POST', '/api/admin/mail/test', 'Send a test mail', { to: 'dana@example.com' }],
    ['GET', '/api/admin/ai', 'Settings of this assistant: provider, model, and what it may change'], ['PUT', '/api/admin/ai', 'Change the settings of this assistant. acts is off (only reads), ask (asks before what is hard to undo) or all', { model: '', acts: 'ask' }],
    ['GET', '/api/admin/sso', 'Settings of single sign-on'], ['PUT', '/api/admin/sso', 'Change single sign-on. Only the fields you send change. Read them first', { enabled: true }],
    ...([['header', 'logo in the header'], ['signin', 'logo on the sign-in page'], ['favicon', 'browser icon'], ['dashboard', 'background of the dashboard']] as const).flatMap(([key, what]): Doc[] => [['PUT', `/api/admin/branding/${key}`, `Set your own ${what}, with an attached picture as `+'`file`'], ['DELETE', `/api/admin/branding/${key}`, `Go back to the ${what} of Atlas`]]),
    ['PUT', '/api/admin/branding/css', 'Replace the style sheet of your own. Send the whole text with `text`, or an attached `file`'], ['DELETE', '/api/admin/branding/css', 'Remove the style sheet of your own']]],
  ['Backup and import', [
    ['GET', '/api/admin/backup', 'Backup settings and the last runs'], ['PUT', '/api/admin/backup', 'Change where and when backups go. schedule is off, daily or weekly', { schedule: 'daily', endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'atlas', accessKey: '…', secretKey: '…', keep: 14 }], ['POST', '/api/admin/backup/test', 'Test the storage for backups'],
    ['GET', '/api/admin/import/documentation', 'How the import from another documentation system is going'], ['POST', '/api/admin/import/documentation/check', 'Check address and key of the other documentation system', { url: 'https://docs.example.com', key: '…' }], ['POST', '/api/admin/import/documentation', 'Start the import from the other documentation system', { url: 'https://docs.example.com', key: '…', files: true }], ['POST', '/api/admin/import/documentation/stop', 'Stop the import. What is there stays']]],
  ['Layouts, lists, labels and flags', [
    ['GET', '/api/admin/asset-layouts', 'The asset layouts with the number of assets'], ['GET', '/api/admin/asset-layouts/:id', 'One asset layout with its fields'], ['GET', '/api/admin/flag-types', 'The kinds of flags'], ['POST', '/api/admin/flag-types', 'Create a kind of flag', { name: 'Needs review', color: '#f5c518' }], ['PUT', '/api/admin/flag-types/:id', 'Change a kind of flag. Send name and color', { name: 'Needs review', color: '#f5c518' }], ['DELETE', '/api/admin/flag-types/:id', 'Delete a kind of flag nothing uses'],
    ['POST', '/api/admin/labels', 'Create a label', { name: 'VIP', color: '#1f6feb' }], ['PUT', '/api/admin/labels/:id', 'Change a label. Send name and color', { name: 'VIP', color: '#1f6feb' }], ['DELETE', '/api/admin/labels/:id', 'Delete a label and take it off every record'],
    ['GET', '/api/admin/lists', 'The lists that fields offer to choose from'], ['POST', '/api/admin/lists', 'Create a list', { name: 'Offices', entries: [{ name: 'North' }] }], ['PUT', '/api/admin/lists/:id', 'Change a list. entries replaces all items: send each with its id, or it counts as new', { entries: [{ id: 'itm_1', name: 'North' }] }], ['DELETE', '/api/admin/lists/:id', 'Delete a list no field uses'], ['POST', '/api/admin/lists/bulk-delete', 'Delete several lists', { ids: ['list_1'] }]]],
  ['Process templates', [['POST', '/api/admin/process-templates', 'Create a process template', { name: 'Onboarding', tasks: [{ name: 'Accounts', subs: ['Email'] }] }], ['PUT', '/api/admin/process-templates/:id', 'Change a process template. Send all of it', { name: 'Onboarding', tasks: [{ name: 'Accounts', subs: ['Email'] }] }], ['DELETE', '/api/admin/process-templates/:id', 'Delete a process template']]],
  ['Alerts and workflows', [
    ['GET', '/api/admin/rules', 'The alerts and workflows with their last runs'], ['POST', '/api/admin/rules', 'Create an alert (only emails and webhooks) or a workflow. Events: record, expiration, integration, leaked and account among others. Actions: email, webhook, flag, label, process', { kind: 'alert', name: 'Warranties', active: true, trigger, actions: [{ do: 'email', to: ['dana@example.com'] }] }],
    ['PUT', '/api/admin/rules/:id', 'Change an alert or workflow. Only the fields you send change', { active: false }], ['DELETE', '/api/admin/rules/:id', 'Delete an alert or workflow'], ['POST', '/api/admin/rules/:id/test', 'Send the mails and webhooks of a rule as a test']]],
  ['Integrations', [
    ['GET', '/api/admin/integrations/providers', 'What can be connected, and the credentials and settings each needs'], ['POST', '/api/admin/integrations', 'Connect a service. Its config and credentials are told by the providers', { provider: 'ninjaone', name: 'NinjaOne', config: {}, credentials: {}, schedule: 'daily' }], ['GET', '/api/admin/integrations/:id', 'One connection with its settings and last runs'],
    ['PUT', '/api/admin/integrations/:id', 'Change a connection: name, schedule, status (active or paused), credentials, config. config replaces the whole: read it first and send all of it', { status: 'paused' }], ['DELETE', '/api/admin/integrations/:id', 'Delete a connection. What it brought stays'], ['POST', '/api/admin/integrations/:id/test', 'Test a connection'], ['POST', '/api/admin/integrations/:id/preview', 'What the next sync of passwords or documents would do'],
    ['GET', '/api/admin/integrations/:id/runs', 'The last syncs with their errors'], ['GET', '/api/admin/integrations/:id/objects', 'What the service sent. ?kind= and ?limit='], ['GET', '/api/admin/integrations/:id/sources', 'Organizations or collections, and the client each belongs to'], ['PUT', '/api/admin/integrations/:id/sources', 'Set which client an organization or collection belongs to', { items: [{ kind: 'organization', id: '10', companyId: 'cmp_1' }] }],
    ['GET', '/api/admin/integrations/:id/custom-fields', 'The custom fields NinjaOne has'], ['GET', '/api/admin/integrations/:id/templates', 'The document templates NinjaOne has'], ['GET', '/api/admin/integrations/:id/mapping', 'Where the documents of each NinjaOne template go'], ['PUT', '/api/admin/integrations/:id/mapping', 'Change where documents go. Use the tool propose_mapping for this'],
    ['DELETE', '/api/admin/integrations/:id/signin', 'End the sign-in to NinjaOne']]],
  ['My Vault', [['GET', '/api/vault', 'The private vault entries of the person, without passwords'], ['POST', '/api/vault', 'Add an entry to the private vault', { name: 'Bank', username: 'dana', password: '«new password»', url: '', folder: '' }], ['GET', '/api/vault/:id', 'One vault entry'], ['PUT', '/api/vault/:id', 'Change a vault entry. Only the fields you send change', { folder: 'Home' }], ['DELETE', '/api/vault/:id', 'Delete a vault entry for good'], ['GET', '/api/vault/:id/reveal', 'The password of a vault entry. This is written to the activity log'],
    ['POST', '/api/vault/export', 'Save the whole private vault as a file, for the person'], ['POST', '/api/vault/import', 'Add several vault entries', { items: [{ name: 'Bank', username: 'dana' }] }]]],
  ['Secure notes', [['GET', '/api/notes', 'The secure notes the person sent'], ['POST', '/api/notes', 'Make a link that shows a text to somebody without an account, once or until a set time', { title: 'Wi-Fi', text: '…', hours: 24, once: true }], ['DELETE', '/api/notes/:id', 'Take a secure note back']]],
  ['The person who asks', [['GET', '/api/auth/me', 'Their account'], ['PUT', '/api/auth/profile', 'Change their own name and profile', { name: 'Dana' }], ['GET', '/api/favorites', 'Their favorites'], ['POST', '/api/favorites/:type/:id', 'Add a record to their favorites, or take it off'], ['GET', '/api/recents', 'What they opened last'], ['GET', '/api/dashboard', 'What their dashboard shows']]],
  ['More about records', [['GET', '/api/flags/review', 'Flags that wait for a look'], ['GET', '/api/passwords/:id/links/:lid/submission', 'What somebody sent through a request link. This is written to the activity log']]],
];
export const ACTIONS: Action[] = [...API.map((g) => [g.title, g.items] as [string, Doc[]]), ...MORE].flatMap(([area, items]) => items.map(([method, url, what, body]) => ({ method, url, what, area, ...(body ? { body } : {}) })));

/** What the assistant stays out of, and why. The reason is its answer when it tries. */
export const CLOSED: [RegExp, string][] = [
  [/^(GET|PUT) \/api\/(auth|users\/:id)\/(avatar|prefs)$|^POST \/api\/recents$|^POST \/api\/articles\/:id\/editing$|^GET \/api\/branding\//, 'This belongs to the page itself'],
  [/^\w+ \/api\/auth\/(?!me$|profile$)/, 'How somebody signs in is only changed by that person, under Profile'],
  [/^\w+ \/api\/(public|portal)(\/|$)/, 'This is for people outside Atlas'],
  [/^\w+ \/api\/(health|meta|mcp|openapi\.json|assistant(\/script)?|ai\/:id\/try|admin\/ai\/test)$/, 'This is for programs, or is the assistant itself'],
  [/^(GET|PUT) \/api\/admin\/integrations\/(:id\/)?signin$/, 'Signing in to NinjaOne happens in the browser, under Admin › Integrations'],
];
/** These answer with a file. It goes to the person with a button, not through the assistant. */
export const isDownload = (a: Action): boolean => /^GET \/api\/(files\/:id|(ai|scripts)\/:id\/download|companies\/:cid\/assets\/:layoutId\/export\.csv)$|^POST \/api\/vault\/export$/.test(`${a.method} ${a.url}`);
/** These take the file itself instead of a body. */
export const isUpload = (a: Action): boolean => /^POST \/api\/(records\/:type\/:id\/files|companies\/:cid\/photos|articles\/:id\/pictures)$|^PUT \/api\/(companies\/:cid\/logo|admin\/branding\/\w+)$/.test(`${a.method} ${a.url}`);
export const closed = (method: string, url: string): string | undefined => CLOSED.find(([re]) => re.test(`${method} ${url}`))?.[1];

/** Changes that happen at once: they add something, or change a record in a way that is easily seen and put right. Whatever is not
    named here waits for a click: deleting, accounts and rights, sharing, settings, connections, and many records at a time. */
const AT_ONCE = new Set(`
  POST /api/companies|PUT /api/companies/:id|POST /api/companies/:cid/assets|PUT /api/assets/:id|POST /api/assets/:id/comments|POST /api/companies/:cid/passwords|POST /api/vault
  POST /api/companies/:cid/websites|PUT /api/websites/:id|POST /api/websites/:id/check|POST /api/companies/:cid/articles|PUT /api/articles/:id|POST /api/kb
  POST /api/companies/:cid/processes|PUT /api/processes/:id|POST /api/processes/:id/runs|PUT /api/processes/:id/runs/:runId|POST /api/processes/:id/runs/:runId/tasks
  POST /api/companies/:cid/scripts|POST /api/scripts|POST /api/scripts/:id/copy|POST /api/scripts/:id/fill|POST /api/companies/:cid/ai|POST /api/ai|POST /api/ai/:id/copy|POST /api/ai/:id/fill
  POST /api/companies/:cid/networks|PUT /api/networks/:id|POST /api/networks/:id/subnets|POST /api/networks/:id/addresses|PUT /api/addresses/:id
  POST /api/companies/:cid/vlans|PUT /api/vlans/:id|POST /api/companies/:cid/vlan-zones|PUT /api/vlan-zones/:id|POST /api/companies/:cid/racks|PUT /api/racks/:id|PUT /api/racks/:id/units
  POST /api/companies/:cid/photo-folders|PUT /api/photo-folders/:id|PUT /api/files/:id|POST /api/records/:type/:id/files|PUT /api/records/:type/:id/labels|PUT /api/records/:type/:id/gold
  POST /api/companies/:cid/photos|POST /api/articles/:id/pictures
  POST /api/relations|POST /api/flags|PUT /api/flags/:id|POST /api/flags/:id/restore|POST /api/favorites/:type/:id
  POST /api/admin/labels|POST /api/admin/flag-types|POST /api/admin/lists|POST /api/admin/process-templates|POST /api/admin/asset-layouts|POST /api/admin/integrations/:id/test|POST /api/admin/integrations/:id/preview
`.trim().split(/[|\n]/).map((s) => s.trim()));
/** These ask even when everything else is allowed: the assistant does not widen its own rights. */
const ALWAYS = new Set(['PUT /api/admin/ai']);
export type Acts = 'off' | 'ask' | 'all';
export function asks(acts: Acts, a: Action, body: unknown): boolean {
  const name = `${a.method} ${a.url}`, b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (ALWAYS.has(name)) return true;
  // Out of the house: a public article, a login that goes to Bitwarden at once, a text with the real secrets in it.
  return acts !== 'all' && (!AT_ONCE.has(name) || !!b.public || !!b.target || !!b.reveal);
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/(ies|s)$/, '') : w));
/** The actions that fit some words, best first. */
export function findActions(about: string): Action[] {
  const want = words(about);
  return ACTIONS.filter((a) => !closed(a.method, a.url)).map((a) => { const head = `${a.area} ${a.url}`.toLowerCase(), all = `${head} ${a.what.toLowerCase()} ${a.method.toLowerCase()}`; return { a, n: want.filter((w) => all.includes(w)).length * 2 + want.filter((w) => head.includes(w)).length }; }).filter((x) => x.n).sort((x, y) => y.n - x.n).slice(0, 30).map((x) => x.a);
}
/** The route an address belongs to. A fixed word wins over a blank, as it does in the server itself. */
export function routeOf(method: string, path: string): { action: Action; params: Record<string, string> } | null {
  const at = path.split('/'), hits = ACTIONS.filter((a) => { const u = a.url.split('/'); return a.method === method && u.length === at.length && u.every((p, i) => (p.startsWith(':') ? at[i] !== '' : p === at[i])); });
  const rank = (a: Action) => a.url.split('/').map((p) => (p.startsWith(':') ? 1 : 0)).join(''), action = hits.sort((a, b) => (rank(a) < rank(b) ? -1 : 1))[0];
  return action ? { action, params: Object.fromEntries(action.url.split('/').flatMap((p, i) => (p.startsWith(':') ? [[p.slice(1), decodeURIComponent(at[i]!)]] : []))) } : null;
}
