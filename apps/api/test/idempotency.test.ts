import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import { fixture, setup, signIn } from './helpers.js';
import type { Session } from './helpers.js';

const URL = '/api/bears/ursus-arctos/comments';
const KEY = 'test-key-0001';

async function post(
  app: FastifyInstance,
  session: Session,
  key: string | null,
  text = 'Saw one in Slovenia'
): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
  return await app.inject({
    method: 'POST',
    url: URL,
    cookies: session,
    headers: key === null ? {} : { 'idempotency-key': key },
    payload: { author: 'Lena', text },
  });
}

async function commentCount(app: FastifyInstance): Promise<number> {
  const res = await app.inject({ method: 'GET', url: `${URL}?limit=20` });
  return res.json<{ items: unknown[] }>().items.length;
}

describe('Idempotency-Key on POST comments', () => {
  it('replays the stored 201 for the same key and body', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');

    const first = await post(app, lena, KEY);
    const retry = await post(app, lena, KEY);

    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(201);
    expect(retry.body).toBe(first.body);
    expect(retry.headers.location).toBe(first.headers.location);
    expect(await commentCount(app)).toBe(1);
  });

  it('answers 422 for the same key with another body', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');
    await post(app, lena, KEY);

    const res = await post(app, lena, KEY, 'Something else');

    expect(res.statusCode).toBe(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(await commentCount(app)).toBe(1);
  });

  it('creates exactly one comment for 20 concurrent duplicates', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');
    let events = 0;
    app.commentBus.subscribe('ursus-arctos', () => {
      events += 1;
    });

    const responses = await Promise.all(
      Array.from({ length: 20 }, async () => await post(app, lena, KEY))
    );

    expect(responses.every((res) => res.statusCode === 201)).toBe(true);
    expect(new Set(responses.map((res) => res.body)).size).toBe(1);
    expect(await commentCount(app)).toBe(1);
    expect(events).toBe(1);
  });

  it('enqueues one moderation job for 20 duplicates', async () => {
    const repos = createMemoryRepos(fixture);
    const enqueue = repos.jobs.enqueue.bind(repos.jobs);
    let enqueued = 0;
    repos.jobs.enqueue = async (job) => {
      enqueued += 1;
      return await enqueue(job);
    };
    const app = await setup(repos);
    const lena = await signIn(app, 'lena@example.com');

    await Promise.all(
      Array.from({ length: 20 }, async () => await post(app, lena, KEY))
    );

    expect(enqueued).toBe(1);
  });

  it('scopes keys per user', async () => {
    const app = await setup();
    const lena = await post(app, await signIn(app, 'lena@example.com'), KEY);
    const max = await post(app, await signIn(app, 'max@example.com'), KEY);

    expect(max.statusCode).toBe(201);
    expect(max.json<{ id: string }>().id).not.toBe(
      lena.json<{ id: string }>().id
    );
  });

  it('creates a new comment per request without a key', async () => {
    const app = await setup();
    const lena = await signIn(app, 'lena@example.com');

    await post(app, lena, null);
    await post(app, lena, null);

    expect(await commentCount(app)).toBe(2);
  });

  it('rejects a malformed key with 400', async () => {
    const app = await setup();
    const res = await post(app, await signIn(app, 'lena@example.com'), 'short');

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      errors: [{ path: 'idempotency-key' }],
    });
  });
});
