import type { FastifyInstance } from 'fastify';
import { openApi } from '../lib/api-docs.js';
import type { RoutePlugin, RequestContext } from '../app.js';

const health: RoutePlugin = (app: FastifyInstance, _ctx: RequestContext) => {
  app.get('/api/health', async () => ({ ok: true, service: 'atlas-server', version: '0.1.0' }));
  /** For every signed-in person and key; it says what there is, not what they may do. */
  app.get('/api/openapi.json', async (req) => openApi(`${req.protocol}://${req.host}`));
};

export default health;
