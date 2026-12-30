#!/usr/bin/env node
/* A stand-in for the Bitwarden CLI in tests. The "server" is vault.json next to the state directories:
   {password, items, collections, folders, organizations, log}. Every call is logged with its arguments and secret-free env.
   An item with `hidden` is one whose password this account may not see: null, as the real CLI answers since 2026.5.
   `unlisted` ones are found by id only, and `barred` ones not even that. `version` is the CLI's own; before 2026.8 a hidden password was written back as null. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.BITWARDENCLI_APPDATA_DIR, file = join(dir, '..', 'vault.json'), logged = join(dir, 'logged-in');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--response') && a !== '--nointeraction');
const v = JSON.parse(readFileSync(file, 'utf8'));
const stamp = () => new Date(Date.UTC(2027, 0, 1) + ++v.clock).toISOString();
const reply = (success, x) => { writeFileSync(file, JSON.stringify(v)); console.log(JSON.stringify(success ? { success, data: x } : { success, message: x })); process.exit(success ? 0 : 1); };
const input = () => JSON.parse(Buffer.from(readFileSync(0, 'utf8'), 'base64').toString());
v.log.push(process.argv.slice(2).join(' '));

const [cmd, what, id] = args;
const shown = (i) => (i.hidden ? { ...i, hidden: undefined, login: { ...i.login, password: null, totp: null }, fields: i.fields?.map((f) => (f.type === 1 ? { ...f, value: null } : f)) } : i);
if (cmd === '--version') { writeFileSync(file, JSON.stringify(v)); console.log(v.version ?? '2026.11.2'); process.exit(0); }
if (cmd === 'config') reply(true, {});
if (cmd === 'login') { if (process.env.BW_CLIENTSECRET !== 'api-secret') reply(false, 'client_id or client_secret is incorrect.'); writeFileSync(logged, ''); reply(true, {}); }
if (!existsSync(logged)) reply(false, 'You are not logged in.');
if (cmd === 'unlock') process.env.BW_PASSWORD === v.password ? reply(true, { raw: 'session' }) : reply(false, 'Cryptography error, The decryption operation failed');
if (process.env.BW_SESSION !== 'session') reply(false, 'Vault is locked.');
if (v.offline) reply(false, 'request to https://vault.example failed, reason: connect ECONNREFUSED');
if (cmd === 'sync') reply(true, {});
// Without the archive feature `--archived` is ignored and the ordinary list comes again.
if (cmd === 'list' && what === 'items') { const archived = args.includes('--archived') && v.archive !== false; reply(true, { object: 'list', data: v.items.filter((i) => !!i.archivedDate === archived && !i.unlisted).map(shown) }); }
if (cmd === 'list') reply(true, { object: 'list', data: v[what] ?? [] });
const at = v.items.findIndex((i) => i.id === id);
if (cmd === 'create' && v.full) reply(false, 'You do not have permission to create items here.');
if (cmd === 'create') { const item = { ...input(), id: `new-${v.items.length}`, revisionDate: stamp() }; if (v.hides) item.hidden = true; v.items.push(item); reply(true, shown(item)); }
if (at < 0) reply(false, 'Not found.');
if (cmd === 'get' && v.items[at].barred) reply(false, 'Access to this item is restricted.');
if (cmd === 'get') reply(true, shown(v.items[at]));
if (cmd === 'edit') { if (v.items[at].locked) reply(false, 'You do not have permission to edit this.'); const old = v.items[at], item = { ...input(), ...(old.hidden ? { hidden: true } : {}), revisionDate: stamp() }; if (old.hidden && !/^2026\.[5-7]\./.test(v.version ?? '')) for (const k of ['password', 'totp']) item.login[k] ??= old.login[k]; v.items[at] = item; reply(true, shown(item)); }
if (cmd === 'delete') { v.items.splice(at, 1); reply(true, null); }
reply(false, `Unknown command ${cmd}`);
