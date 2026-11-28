import { createHash } from 'node:crypto';
import fp from 'fastify-plugin';
import type { FastifyPluginCallback } from 'fastify';

export type CachePolicy = 'public' | 'revalidate';

declare module 'fastify' {
  interface FastifyContextConfig {
    cache?: CachePolicy;
  }
}

const CACHE_CONTROL: Record<CachePolicy, string> = {
  public: 'public, max-age=60, stale-while-revalidate=300',
  revalidate: 'private, no-cache',
};
// Everything without a policy: auth, writes, errors, health.
const NO_STORE = 'private, no-store';

const OK = 200;
const NOT_MODIFIED = 304;

function etagOf(body: string | Buffer): string {
  return `"${createHash('sha1').update(body).digest('base64url')}"`;
}

const httpCache: FastifyPluginCallback = (app, _options, done) => {
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.hasHeader('cache-control')) return payload;

    const {
      routeOptions: {
        config: { cache },
      },
    } = request;
    const cacheable =
      cache !== undefined &&
      request.method === 'GET' &&
      reply.statusCode === OK &&
      (typeof payload === 'string' || Buffer.isBuffer(payload));
    if (!cacheable) {
      void reply.header('cache-control', NO_STORE);
      return payload;
    }

    const etag = etagOf(payload);
    void reply
      .header('cache-control', CACHE_CONTROL[cache])
      .header('etag', etag);
    if (request.headers['if-none-match'] === etag) {
      void reply.code(NOT_MODIFIED);
      return '';
    }
    return payload;
  });
  done();
};

export const httpCachePlugin = fp(httpCache, {
  name: 'http-cache',
  fastify: '5.x',
});
