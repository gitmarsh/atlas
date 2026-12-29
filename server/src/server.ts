import { buildApp } from './app.js';
import { startScheduler } from './integrations/sync.js';

const port = Number(process.env.PORT ?? 4000);
const app = await buildApp();
startScheduler(app.ctx.db);
await app.listen({ port, host: '0.0.0.0' });
console.log(`atlas-server listening on http://0.0.0.0:${port}`);
