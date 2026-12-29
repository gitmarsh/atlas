import { buildApp } from './app.js';
import { startAutomation } from './automation/scheduler.js';
import { startScheduler } from './integrations/sync.js';

const port = Number(process.env.PORT ?? 4000);
/** Set to 127.0.0.1 when a reverse proxy on the same machine is the only way in. */
const host = process.env.ATLAS_HOST ?? '0.0.0.0';
const app = await buildApp();
startScheduler(app.ctx.db);
startAutomation(app.ctx.db);
await app.listen({ port, host });
console.log(`atlas-server listening on http://${host}:${port}`);
