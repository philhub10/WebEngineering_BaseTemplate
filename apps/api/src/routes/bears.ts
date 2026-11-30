import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import { authorize } from '../auth/authorize.js';
import { requireAuth } from '../plugins/auth.js';
import { Bear, BearId, BearsQuery } from '../schemas/bear.js';
import { NoBody } from '../schemas/no-body.js';
import { problemResponses } from '../schemas/problem.js';
import { loadBear, loadBears, refreshBears } from '../services/bears.js';
import { fetchBearsFromWikipedia } from '../services/wikipedia-bears.js';

const OK = 200;

export const bearRoutes: FastifyPluginCallback = (app, _options, done) => {
  const api = app.withTypeProvider<ZodTypeProvider>();

  api.get(
    '/api/bears',
    {
      config: { cache: 'public' },
      schema: {
        querystring: BearsQuery,
        response: { [OK]: z.array(Bear), ...problemResponses },
      },
    },
    async (request) => {
      return await loadBears(
        app.repos.bears,
        app.bearListCache,
        request.query.q
      );
    }
  );

  api.get(
    '/api/bears/:id',
    {
      config: { cache: 'public' },
      schema: {
        params: z.object({ id: BearId }),
        response: { [OK]: Bear, ...problemResponses },
      },
    },
    async (request) => {
      return await loadBear(app.repos.bears, request.params.id);
    }
  );

  api.post(
    '/api/bears/refresh',
    {
      preHandler: [requireAuth, authorize('bears:refresh')],
      schema: {
        body: NoBody,
        response: {
          [OK]: z.object({ count: z.number().int() }),
          ...problemResponses,
        },
      },
    },
    async () => {
      const count = await refreshBears(
        app.repos.bears,
        { wikipedia: app.wikipediaCache, list: app.bearListCache },
        async () => await fetchBearsFromWikipedia(app.config)
      );
      return { count };
    }
  );

  done();
};
