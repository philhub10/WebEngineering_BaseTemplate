import { describe, expect, it } from 'vitest';
import { setup, signIn } from './helpers.js';

const PUBLIC = 'public, max-age=60, stale-while-revalidate=300';

describe('HTTP caching', () => {
  it('gives the bear list a public policy and an ETag', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/bears' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe(PUBLIC);
    expect(res.headers.etag).toMatch(/^"[\w\-]+"$/v);
  });

  it('answers a matching If-None-Match with 304 and no body', async () => {
    const app = await setup();
    const first = await app.inject({ method: 'GET', url: '/api/bears' });
    const res = await app.inject({
      method: 'GET',
      url: '/api/bears',
      headers: { 'if-none-match': first.headers.etag },
    });

    expect(res.statusCode).toBe(304);
    expect(res.body).toBe('');
    expect(res.headers.etag).toBe(first.headers.etag);
    expect(res.headers['cache-control']).toBe(PUBLIC);
  });

  it('sends the full body for an outdated ETag', async () => {
    const app = await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/bears',
      headers: { 'if-none-match': '"outdated"' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toHaveLength(0);
  });

  it('produces a new ETag when the data changes', async () => {
    const app = await setup();
    const url = '/api/bears/ursus-arctos/comments';
    const before = await app.inject({ method: 'GET', url });

    const session = await signIn(app, 'lena@example.com');
    await app.inject({
      method: 'POST',
      url,
      cookies: session,
      payload: { author: 'Lena', text: 'Saw one in Slovenia' },
    });
    const after = await app.inject({
      method: 'GET',
      url,
      headers: { 'if-none-match': before.headers.etag },
    });

    expect(after.statusCode).toBe(200);
    expect(after.headers.etag).not.toBe(before.headers.etag);
  });

  it('keeps comments out of shared caches but lets the browser validate', async () => {
    const app = await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/bears/ursus-arctos/comments',
    });

    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers.etag).toBeDefined();
  });

  it('never stores authenticated responses', async () => {
    const app = await setup();
    const session = await signIn(app, 'lena@example.com');
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: session,
    });
    const post = await app.inject({
      method: 'POST',
      url: '/api/bears/ursus-arctos/comments',
      cookies: session,
      payload: { author: 'Lena', text: 'Hello' },
    });

    expect(me.headers['cache-control']).toBe('private, no-store');
    expect(me.headers.etag).toBeUndefined();
    expect(post.headers['cache-control']).toBe('private, no-store');
  });

  it('does not cache errors on a public route', async () => {
    const app = await setup();
    const res = await app.inject({
      method: 'GET',
      url: '/api/bears/teddy-bear',
    });

    expect(res.statusCode).toBe(404);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers.etag).toBeUndefined();
  });
});
