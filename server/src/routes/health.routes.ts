import type { FastifyInstance } from 'fastify';
import type { RoutePlugin, RequestContext } from '../app.js';

const health: RoutePlugin = (app: FastifyInstance, _ctx: RequestContext) => {
  app.get('/api/health', async () => ({ ok: true, service: 'atlas-server', version: '0.1.0' }));
};

export default health;
