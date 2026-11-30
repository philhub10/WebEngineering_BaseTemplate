import fp from 'fastify-plugin';
import type { FastifyPluginCallback } from 'fastify';
import { CommentBus } from '../events/comment-bus.js';

declare module 'fastify' {
  interface FastifyInstance {
    commentBus: CommentBus;
  }
}

const commentBus: FastifyPluginCallback = (app, _options, done) => {
  app.decorate('commentBus', new CommentBus());
  done();
};

export const commentBusPlugin = fp(commentBus, {
  name: 'comment-bus',
  fastify: '5.x',
});
