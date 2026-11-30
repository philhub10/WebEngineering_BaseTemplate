import fp from 'fastify-plugin';
import type { FastifyPluginCallback } from 'fastify';
import { Cache } from '../cache/cache.js';
import type { Bear } from '../schemas/bear.js';

declare module 'fastify' {
  interface FastifyInstance {
    bearListCache: Cache<Bear[]>;
  }
}

const MAX_ENTRIES = 500;
const TTL_MS = 60_000;

const bearCache: FastifyPluginCallback = (app, _options, done) => {
  app.decorate(
    'bearListCache',
    new Cache<Bear[]>({ max: MAX_ENTRIES, ttlMs: TTL_MS })
  );
  done();
};

export const bearCachePlugin = fp(bearCache, {
  name: 'bear-cache',
  fastify: '5.x',
});
