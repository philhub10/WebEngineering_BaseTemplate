import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import { BearId } from '../schemas/bear.js';
import type { CommentEvent } from '../schemas/comment-event.js';
import { problemResponses } from '../schemas/problem.js';
import { loadBear } from '../services/bears.js';

const RETRY_MS = 3_000; // reconnect delay for EventSource
const MAX_BUFFERED_BYTES = 1_048_576;

const Seq = z.coerce.number().int().nonnegative();

export const commentStreamRoutes: FastifyPluginCallback = (
  app,
  _options,
  done
) => {
  const api = app.withTypeProvider<ZodTypeProvider>();

  api.get(
    '/api/bears/:id/comments/stream',
    {
      sse: 'only',
      schema: {
        description:
          'text/event-stream of comment.created and comment.deleted; the event id is the per-bear seq.',
        params: z.object({ id: BearId }),
        querystring: z.object({ after: Seq.optional() }),
        response: problemResponses,
      },
    },
    async (request, reply) => {
      const {
        params: { id: bearId },
      } = request;
      await loadBear(app.repos.bears, bearId); // 404 before the stream starts

      const lastEventId = Seq.safeParse(reply.sse.lastEventId ?? undefined);
      let sent = lastEventId.success
        ? lastEventId.data
        : (request.query.after ??
          (await app.repos.commentEvents.latestSeq(bearId)));

      // onSend hooks don't run for a raw stream: set the request id here.
      reply.header('x-request-id', request.id);
      reply.sse.keepAlive();
      reply.sse.sendHeaders();
      reply.raw.write(`retry: ${RETRY_MS}\n\n`);

      const write = ({ seq, type, data }: CommentEvent): void => {
        if (seq <= sent) return; // already sent: catch-up and live overlap
        sent = seq;
        reply.sse
          .send({ id: String(seq), event: type, data })
          .catch(() => undefined); // only fails once the client is gone
        if (reply.raw.writableLength > MAX_BUFFERED_BYTES) {
          reply.raw.destroy(); // slow consumer: cut instead of buffering forever
        }
      };

      // 1. subscribe first, buffer, 2. catch up from the table, 3. go live.
      let live = false;
      const early: CommentEvent[] = [];
      const unsubscribe = app.commentBus.subscribe(bearId, (event) => {
        if (live) write(event);
        else early.push(event);
      });
      reply.sse.onClose(unsubscribe);

      for (const event of await app.repos.commentEvents.listSince(
        bearId,
        sent
      )) {
        write(event);
      }
      early.forEach(write);
      live = true;
    }
  );

  done();
};
