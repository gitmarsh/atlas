/* Runs the official Bitwarden CLI (`bw`), which is the only supported way to read vault items: they are end-to-end
   encrypted, so whoever reads them needs the account's master password. Works with Bitwarden and Vaultwarden.

   - Each connection has its own CLI state directory next to the database, so it never touches the login of the
     person running the server. That directory holds only what Bitwarden itself keeps on disk (encrypted).
   - Secrets travel through the environment and stdin, never through arguments, which other users can list.
   - Calls for one connection run one at a time: the CLI's state file does not survive concurrent writers. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ConnectError, type ConnectContext } from './types.js';

const TIMEOUT_MS = 120_000;
const PASS_ENV = ['PATH', 'HOME', 'USER', 'LANG', 'XDG_RUNTIME_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'];

/** One unlocked vault. `input` is JSON sent to the command's stdin, base64 encoded as the CLI expects. */
export type Bw = <T = unknown>(args: string[], input?: unknown) => Promise<T>;

function stateDir(id: string): string {
  const root = process.env.ATLAS_BW_DIR ?? join(dirname(resolve(process.env.ATLAS_DB_PATH ?? './data/atlas.db')), 'bitwarden');
  return join(root, id.replace(/[^\w-]/g, '_'));
}

export function forgetVault(id: string): void {
  rmSync(stateDir(id), { recursive: true, force: true });
}

function exec<T>(args: string[], env: Record<string, string>, input?: unknown, timeout = TIMEOUT_MS): Promise<T> {
  return new Promise((done, fail) => {
    const child = spawn(process.env.ATLAS_BW_PATH ?? 'bw', ['--response', '--nointeraction', ...args], { env, timeout, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'ignore'] });
    const out: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stdin.on('error', () => {}); // the command may exit without reading its input
    child.on('error', (e: NodeJS.ErrnoException) => fail(new ConnectError(e.code === 'ENOENT' ? 'The Bitwarden CLI (bw) is not installed on the Atlas server' : `Could not run the Bitwarden CLI: ${e.code ?? 'unknown error'}`)));
    child.on('close', (code, signal) => {
      if (signal) return fail(new ConnectError('The Bitwarden CLI did not answer in time'));
      if (args[0] === '--version' && !code) return done(Buffer.concat(out).toString('utf8').trim() as T); // the only answer that is not JSON
      // Never put raw output in an error: it can hold decrypted items.
      let res: { success?: boolean; message?: string; data?: T };
      try { res = JSON.parse(Buffer.concat(out).toString('utf8').trim()) as typeof res; } catch { return fail(new ConnectError(`The Bitwarden CLI failed on "${args[0]}"`)); }
      if (!res.success) return fail(new ConnectError(`Bitwarden: ${res.message || `"${args[0]}" failed`}`));
      done(res.data as T);
    });
    child.stdin.end(input === undefined ? '' : Buffer.from(JSON.stringify(input)).toString('base64'));
  });
}

/** Whether a CLI version (year.month.patch) came before another. An unreadable one counts as new. */
export function older(version: string, than: string): boolean {
  const n = (v: string) => { const [year = 0, month = 0, patch = 0] = v.split('.').map(Number); return (year * 100 + month) * 100 + patch; };
  return n(version) < n(than);
}

const queues = new Map<string, Promise<unknown>>();
export const vaultBusy = (id: string): boolean => queues.has(id);

/** Logs in when needed, unlocks, and runs `fn` while no other call touches this connection's vault. `patience` is how
    long one command may take; somebody who presses Save waits for less than a sync does. */
export function withVault<T>(ctx: ConnectContext, fn: (bw: Bw) => Promise<T>, patience = TIMEOUT_MS): Promise<T> {
  const next = (queues.get(ctx.id) ?? Promise.resolve()).catch(() => {}).then(async () => await open(ctx, fn, patience));
  queues.set(ctx.id, next);
  void next.catch(() => {}).then(() => { if (queues.get(ctx.id) === next) queues.delete(ctx.id); });
  return next;
}

async function open<T>(ctx: ConnectContext, fn: (bw: Bw) => Promise<T>, patience: number): Promise<T> {
  const { clientId = '', clientSecret = '', masterPassword = '' } = ctx.credentials;
  if (!/^user\./.test(clientId)) throw new ConnectError('Use the personal API key of a Bitwarden user (its client ID starts with "user."); an organization key cannot read passwords');
  const dir = stateDir(ctx.id), marker = join(dir, 'atlas-login');
  const env: Record<string, string> = { BITWARDENCLI_APPDATA_DIR: dir };
  for (const k of PASS_ENV) if (process.env[k]) env[k] = process.env[k]!;

  // Logging in registers a device and can send an email, so one login is kept until the account or server changes.
  const login = createHash('sha256').update(JSON.stringify([ctx.baseUrl, clientId, clientSecret])).digest('hex');
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== login) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o700);
    await exec(['config', 'server', ctx.baseUrl], env);
    await exec(['login', '--apikey'], { ...env, BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret }, undefined, patience);
    writeFileSync(marker, login, { mode: 0o600 });
  }
  const unlocked = await exec<{ raw?: string }>(['unlock', '--passwordenv', 'BW_PASSWORD'], { ...env, BW_PASSWORD: masterPassword }, undefined, patience).catch((e: Error) => {
    if (/not logged in/i.test(e.message)) { rmSync(marker, { force: true }); throw new ConnectError('Bitwarden ended this login; run it again to sign in anew'); }
    if (/crypto|decrypt|master password/i.test(e.message)) throw new ConnectError('Bitwarden did not accept the master password');
    throw e;
  });
  if (!unlocked?.raw) throw new ConnectError('Bitwarden did not unlock the vault');
  const session = { ...env, BW_SESSION: unlocked.raw };
  const bw: Bw = (args, input) => exec(args, session, input, patience);
  await bw(['sync']); // the CLI otherwise answers from its local copy
  return await fn(bw);
}
