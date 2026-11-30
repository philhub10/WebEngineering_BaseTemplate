import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { fastifySSE } from '@fastify/sse';

const HEARTBEAT_MS = 15_000;

const sse: FastifyPluginAsync = async (app) => {
  await app.register(fastifySSE, { heartbeatInterval: HEARTBEAT_MS });
};

export const ssePlugin = fp(sse, { name: 'sse', fastify: '5.x' });
