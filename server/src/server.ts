import { buildApp } from './app.js';
import { startAutomation } from './automation/scheduler.js';
import { startScheduler } from './integrations/sync.js';
import { usesDevSecret } from './slices/crypto.js';

/** ATLAS_DEMO=1: sample data, a sample administrator and a known key. For trying things out, never for real passwords. */
const demo = process.env.ATLAS_DEMO === '1';
if (!demo && usesDevSecret()) {
  console.error('ATLAS_SECRET is not set. It encrypts every stored password, so Atlas does not start without it.\nMake one with:  openssl rand -base64 32\nand keep a copy somewhere else: without it, neither the database nor a backup can be read.\n(To only try Atlas out with sample data, set ATLAS_DEMO=1.)');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 4000);
/** Only this machine unless told otherwise. Set 0.0.0.0, or one address, to let others reach it. */
const host = process.env.ATLAS_HOST ?? '127.0.0.1';
const app = await buildApp({ seed: demo ? true : 'base' }).catch((e: Error & { code?: string }) => {
  console.error(e.code === 'ECONNREFUSED' ? 'The database does not answer. Is Postgres running at the address in ATLAS_DATABASE_URL?' : `Atlas could not start: ${e.message}`);
  process.exit(1);
});
await startScheduler(app.ctx.db);
startAutomation(app.ctx.db);
await app.listen({ port, host });
console.log(`atlas-server listening on http://${host}:${port}`);
if (app.ctx.setupCode) console.log(`\nNobody has an account yet. Open Atlas and create the first administrator with this code:  ${app.ctx.setupCode}\n`);
