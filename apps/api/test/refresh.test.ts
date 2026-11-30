import { setTimeout as sleep } from 'node:timers/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import type { Bear } from '../src/schemas/bear.js';
import { fetchBearsFromWikipedia } from '../src/services/wikipedia-bears.js';
import { createModerator, fixture, setup, signIn } from './helpers.js';

vi.mock('../src/services/wikipedia-bears.js', () => ({
  fetchBearsFromWikipedia: vi.fn(),
}));

const polarBear: Bear = {
  id: 'ursus-maritimus',
  name: 'Polar bear',
  binomial: 'Ursus maritimus',
  imageUrl: null,
  range: 'Arctic',
};

const fetchMock = vi.mocked(fetchBearsFromWikipedia);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    await sleep(20);
    return [...fixture, polarBear];
  });
});

async function moderatorApp(): Promise<{
  app: Awaited<ReturnType<typeof setup>>;
  cookies: Record<string, string>;
}> {
  const repos = createMemoryRepos(fixture);
  await createModerator(repos, 'mod@example.com');
  const app = await setup(repos);
  return { app, cookies: await signIn(app, 'mod@example.com') };
}

describe('POST /api/bears/refresh', () => {
  it('is only allowed for moderators', async () => {
    const app = await setup();
    const anonymous = await app.inject({
      method: 'POST',
      url: '/api/bears/refresh',
    });
    const user = await app.inject({
      method: 'POST',
      url: '/api/bears/refresh',
      cookies: await signIn(app, 'lena@example.com'),
    });

    expect(anonymous.statusCode).toBe(401);
    expect(user.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('invalidates the cached bear list', async () => {
    const { app, cookies } = await moderatorApp();
    const before = await app.inject({ method: 'GET', url: '/api/bears' });

    const refresh = await app.inject({
      method: 'POST',
      url: '/api/bears/refresh',
      cookies,
    });
    const after = await app.inject({ method: 'GET', url: '/api/bears' });

    expect(before.json()).toHaveLength(2);
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json()).toEqual({ count: 3 });
    expect(after.json()).toContainEqual(polarBear);
    expect(app.bearListCache.stats()).toMatchObject({
      loads: 2,
      generation: 2,
    });
  });

  it('calls Wikipedia once for concurrent refreshes', async () => {
    const { app, cookies } = await moderatorApp();

    const responses = await Promise.all(
      Array.from(
        { length: 5 },
        async () =>
          await app.inject({
            method: 'POST',
            url: '/api/bears/refresh',
            cookies,
          })
      )
    );

    expect(responses.every((res) => res.statusCode === 200)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(app.wikipediaCache.stats()).toMatchObject({ misses: 5, loads: 1 });
  });

  it('caches nothing when Wikipedia fails', async () => {
    const { app, cookies } = await moderatorApp();
    fetchMock.mockRejectedValueOnce(new Error('down'));

    const failed = await app.inject({
      method: 'POST',
      url: '/api/bears/refresh',
      cookies,
    });
    const retried = await app.inject({
      method: 'POST',
      url: '/api/bears/refresh',
      cookies,
    });

    expect(failed.statusCode).toBe(500);
    expect(retried.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
