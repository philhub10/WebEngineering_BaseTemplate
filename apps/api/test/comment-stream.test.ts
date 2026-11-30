import type { FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { setup, signIn } from './helpers.js';
import type { Session } from './helpers.js';

const URL = '/api/bears/ursus-arctos/comments/stream';

interface Stream {
  headers: Record<string, unknown>;
  text: () => string;
  close: () => void;
}

// The stream never ends: read it as it comes, abort at the end of the test.
async function open(
  app: FastifyInstance,
  url = URL,
  headers: Record<string, string> = {}
): Promise<Stream> {
  const controller = new AbortController();
  const res = await app.inject({
    method: 'GET',
    url,
    headers,
    payloadAsStream: true,
    signal: controller.signal,
  });
  let text = '';
  const body = res.stream();
  body.on('data', (chunk: Buffer) => {
    text += chunk.toString();
  });
  body.on('error', () => undefined);
  return {
    headers: res.headers,
    text: () => text,
    close: () => {
      controller.abort();
    },
  };
}

function ids(text: string): number[] {
  return [...text.matchAll(/^id: (?<id>\d+)$/gmv)].map((m) =>
    Number(m.groups?.id)
  );
}

async function post(app: FastifyInstance, session: Session): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/bears/ursus-arctos/comments',
    cookies: session,
    payload: { author: 'Lena', text: 'Saw one in Slovenia' },
  });
  return res.json<{ id: string }>().id;
}

describe('GET /api/bears/:id/comments/stream', () => {
  it('answers an unknown bear with a 404 problem, not a stream', async () => {
    const app = await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/bears/teddy-bear/comments/stream',
    });

    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('opens an event stream with retry and the request id', async () => {
    const app = await setup();
    const stream = await open(app);

    expect(stream.headers['content-type']).toBe('text/event-stream');
    expect(stream.headers['cache-control']).toBe('no-cache');
    expect(stream.headers['x-request-id']).toBeDefined();
    await vi.waitFor(() => {
      expect(stream.text()).toBe('retry: 3000\n\n');
    });
    stream.close();
  });

  it('starts live without a start point and pushes new comments', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');
    await post(app, lena); // seq 1, before the stream: not replayed
    const stream = await open(app);

    const id = await post(app, lena);

    await vi.waitFor(() => {
      expect(ids(stream.text())).toEqual([2]);
    });
    expect(stream.text()).toContain('event: comment.created\n');
    expect(stream.text()).toContain(`"id":"${id}"`);
    stream.close();
  });

  it('catches up after Last-Event-ID, then goes live', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');
    const first = await post(app, lena);
    await post(app, lena);
    await app.inject({
      method: 'DELETE',
      url: `/api/comments/${first}`,
      cookies: lena,
    });
    const stream = await open(app, URL, { 'last-event-id': '1' });

    await post(app, lena);

    await vi.waitFor(() => {
      expect(ids(stream.text())).toEqual([2, 3, 4]);
    });
    expect(stream.text()).toContain(
      `event: comment.deleted\ndata: {"id":"${first}"}\n\n`
    );
    stream.close();
  });

  it('unsubscribes from the bus when the client goes away', async () => {
    const app = await setup();
    const stream = await open(app);
    await vi.waitFor(() => {
      expect(app.commentBus.listenerCount('ursus-arctos')).toBe(1);
    });

    stream.close();

    await vi.waitFor(() => {
      expect(app.commentBus.listenerCount('ursus-arctos')).toBe(0);
    });
  });

  it('replays from ?after= on the first connect', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');
    await post(app, lena);
    await post(app, lena);
    const stream = await open(app, `${URL}?after=0`);

    await vi.waitFor(() => {
      expect(ids(stream.text())).toEqual([1, 2]);
    });
    stream.close();
  });
});
