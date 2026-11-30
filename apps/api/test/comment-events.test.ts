import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import type { CommentEvent } from '../src/schemas/comment-event.js';
import { fixture, setup, signIn } from './helpers.js';
import type { Session } from './helpers.js';

function listen(app: FastifyInstance, bearId: string): CommentEvent[] {
  const heard: CommentEvent[] = [];
  app.commentBus.subscribe(bearId, (event) => {
    heard.push(event);
  });
  return heard;
}

async function post(
  app: FastifyInstance,
  session: Session,
  bearId = 'ursus-arctos'
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/bears/${bearId}/comments`,
    cookies: session,
    payload: { author: 'Lena', text: 'Saw one in Slovenia' },
  });
  return res.json<{ id: string }>().id;
}

describe('comment events', () => {
  it('announces created and deleted comments with gapless ids', async () => {
    const app = await setup();
    const heard = listen(app, 'ursus-arctos');
    const lena = await signIn(app, 'lena@example.com');

    const first = await post(app, lena);
    await post(app, lena);
    await app.inject({
      method: 'DELETE',
      url: `/api/comments/${first}`,
      cookies: lena,
    });

    expect(heard.map((e) => [e.seq, e.type])).toEqual([
      [1, 'comment.created'],
      [2, 'comment.created'],
      [3, 'comment.deleted'],
    ]);
    expect(heard[0]?.data).toMatchObject({
      id: first,
      text: 'Saw one in Slovenia',
    });
    expect(heard[2]?.data).toEqual({ id: first });
    expect(await app.repos.commentEvents.listSince('ursus-arctos', 1)).toEqual(
      heard.slice(1)
    );
  });

  it('numbers the events of each bear on its own', async () => {
    const app = await setup();
    const panda = listen(app, 'ailuropoda-melanoleuca');
    const lena = await signIn(app, 'lena@example.com');

    await post(app, lena, 'ursus-arctos');
    await post(app, lena, 'ailuropoda-melanoleuca');

    expect(panda.map((e) => e.seq)).toEqual([1]);
  });

  it('announces nothing for a forbidden delete', async () => {
    const app = await setup();
    const id = await post(app, await signIn(app, 'lena@example.com'));
    const heard = listen(app, 'ursus-arctos');

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/comments/${id}`,
      cookies: await signIn(app, 'max@example.com'),
    });

    expect(res.statusCode).toBe(403);
    expect(heard).toEqual([]);
    expect(await app.repos.commentEvents.listSince('ursus-arctos', 1)).toEqual(
      []
    );
  });

  it('announces nothing when the transaction fails', async () => {
    const repos = createMemoryRepos(fixture);
    repos.commentEvents.append = async () =>
      await Promise.reject(new Error('event insert failed'));
    const app = await setup(repos);
    const heard = listen(app, 'ursus-arctos');

    const res = await app.inject({
      method: 'POST',
      url: '/api/bears/ursus-arctos/comments',
      cookies: await signIn(app, 'lena@example.com'),
      payload: { author: 'Lena', text: 'Never announced' },
    });

    expect(res.statusCode).toBe(500);
    expect(heard).toEqual([]);
  });
});
