import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import Fastify from 'fastify';
import type {
  FastifyError,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  FastifyServerOptions,
} from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from '@fastify/type-provider-zod';
import { z } from 'zod';
import { authPlugin } from './plugins/auth.js';
import { bearCachePlugin } from './plugins/bear-cache.js';
import { bearsChangedPlugin } from './plugins/bears-changed.js';
import { commentBusPlugin } from './plugins/comment-bus.js';
import { configPlugin } from './plugins/config.js';
import { corsPlugin } from './plugins/cors.js';
import { dbPlugin } from './plugins/db.js';
import { httpCachePlugin } from './plugins/http-cache.js';
import { rateLimitPlugin } from './plugins/rate-limit.js';
import { repositoriesPlugin } from './plugins/repositories.js';
import { sessionPlugin } from './plugins/session.js';
import { securityHeadersPlugin } from './plugins/security-headers.js';
import { ssePlugin } from './plugins/sse.js';
import { swaggerPlugin } from './plugins/swagger.js';
import { PROBLEM_CONTENT_TYPE, problem, toProblem } from './problem.js';
import type { Repos } from './repositories/index.js';
import { authRoutes } from './routes/auth.js';
import { bearRoutes } from './routes/bears.js';
import { commentStreamRoutes } from './routes/comment-stream.js';
import { commentRoutes } from './routes/comments.js';
import { debugRoutes } from './routes/debug.js';
import { healthRoutes } from './routes/health.js';
import { metricsRoutes } from './routes/metrics.js';

const REQUEST_ID_HEADER = 'x-request-id';
const NOT_FOUND = 404;
const INTERNAL_SERVER_ERROR = 500;
const BODY_LIMIT_BYTES = 16_384;

// Reuses an incoming x-request-id if it is a UUID, otherwise creates one.
function genReqId(request: IncomingMessage): string {
  const result = z.uuid().safeParse(request.headers[REQUEST_ID_HEADER]);
  return result.success ? result.data : randomUUID();
}

// Router errors (malformed URL, param over 100 characters) bypass the error
// handler and all hooks; this renders them as problems with a request id too.
function sendFrameworkError(
  err: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply
): void {
  const body = toProblem(err, request);
  void reply
    .code(body.status)
    .header(REQUEST_ID_HEADER, request.id)
    .type(PROBLEM_CONTENT_TYPE)
    .send(body);
}

export interface AppDependencies {
  repos?: Repos;
}

export function buildApp(
  options: FastifyServerOptions = {},
  dependencies: AppDependencies = {}
): FastifyInstance {
  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES, // larger bodies: 413 before any parsing
    ...options,
    requestIdHeader: false,
    genReqId,
    frameworkErrors: sendFrameworkError,
  });

  // Route schemas are written with zod instead of JSON Schema.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Every response, including errors, carries the request id.
  app.addHook('onSend', async (request, reply) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
  });

  // One error format for everything: RFC 9457 Problem Details.
  app.setErrorHandler(async (err, request, reply) => {
    const body = toProblem(err, request);
    if (body.status >= INTERNAL_SERVER_ERROR) {
      request.log.error({ err }, 'request failed');
    } else {
      request.log.info({ err }, 'request rejected');
    }
    return await reply.code(body.status).type(PROBLEM_CONTENT_TYPE).send(body);
  });

  app.setNotFoundHandler(async (request, reply) => {
    const body = problem(
      NOT_FOUND,
      `No route for ${request.method} ${request.url}`,
      request
    );
    return await reply.code(NOT_FOUND).type(PROBLEM_CONTENT_TYPE).send(body);
  });

  void app.register(configPlugin);
  void app.register(dbPlugin);
  void app.register(repositoriesPlugin, { repos: dependencies.repos });
  void app.register(bearCachePlugin);
  // Only the real database can LISTEN.
  void app.register(bearsChangedPlugin, {
    enabled: dependencies.repos === undefined,
  });
  void app.register(commentBusPlugin);
  void app.register(securityHeadersPlugin);
  void app.register(httpCachePlugin);
  void app.register(rateLimitPlugin);
  void app.register(sessionPlugin);
  void app.register(authPlugin);
  void app.register(corsPlugin);
  void app.register(swaggerPlugin);
  void app.register(ssePlugin);
  void app.register(healthRoutes);
  void app.register(metricsRoutes);
  void app.register(authRoutes);
  void app.register(bearRoutes);
  void app.register(commentRoutes);
  void app.register(commentStreamRoutes);
  void app.register(debugRoutes);
  return app;
}
