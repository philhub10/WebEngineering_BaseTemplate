import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';

const CacheStats = z.object({
  hits: z.number().int(),
  misses: z.number().int(),
  loads: z.number().int(), // real loads; misses that joined a load don't count
  size: z.number().int(),
  generation: z.number().int(),
});

const Metrics = z.object({
  bearListCache: CacheStats,
  wikipediaCache: CacheStats,
});

export const metricsRoutes: FastifyPluginCallback = (app, _options, done) => {
  const api = app.withTypeProvider<ZodTypeProvider>();

  api.get('/metrics', { schema: { response: { '2xx': Metrics } } }, () => ({
    bearListCache: app.bearListCache.stats(),
    wikipediaCache: app.wikipediaCache.stats(),
  }));

  done();
};
