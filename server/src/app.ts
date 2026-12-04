import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { WEB_DIST } from './config.ts';
import type { AppContext } from './context.ts';
import { AppError } from './domain/errors.ts';
import { authenticate } from './http/auth.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { bidderRoutes } from './routes/bidder.ts';
import { publicRoutes } from './routes/public.ts';
import { sellerRoutes } from './routes/seller.ts';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export async function buildApp(ctx: AppContext, opts: { logger?: boolean; serveWeb?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ? { level: 'warn' } : false, bodyLimit: 64 * 1024 });

  await app.register(websocket, { options: { maxPayload: 4 * 1024 } });

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (request) => {
    request.user = await authenticate(ctx, request);
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    else reply.header('Content-Security-Policy', CSP);
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    }
    if (error.statusCode === 413) {
      return reply.status(413).send({ error: { code: 'TOO_LARGE', message: 'That request is too large.' } });
    }
    if (error.validation || (error.statusCode && error.statusCode >= 400 && error.statusCode < 500)) {
      return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: 'The request was not valid.' } });
    }
    // Never leak internals: log the real error on the server, send a generic message.
    console.error(`[api] ${request.method} ${request.url} failed:`, error);
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' } });
  });

  ctx.hub.register(app);

  await app.register(
    async (api) => {
      await api.register(publicRoutes(ctx));
      await api.register(authRoutes(ctx));
      await api.register(bidderRoutes(ctx));
      await api.register(sellerRoutes(ctx));
      await api.register(adminRoutes(ctx));
    },
    { prefix: '/api' },
  );

  const serveWeb = opts.serveWeb !== false && existsSync(WEB_DIST);
  if (serveWeb) {
    // wildcard: true serves whatever is in dist at request time (a rebuild never needs a restart);
    // unknown files fall through to the not-found handler below, which renders the SPA.
    await app.register(fastifyStatic, { root: WEB_DIST, wildcard: true, index: ['index.html'] });
  }
  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url.startsWith('/api/') || request.url.startsWith('/ws');
    if (serveWeb && request.method === 'GET' && !isApi) {
      // Single-page app: every unknown route renders the client, which handles its own 404.
      return reply.type('text/html').sendFile('index.html');
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });

  return app;
}
