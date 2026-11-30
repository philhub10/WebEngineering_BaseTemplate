import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { Cache } from '../src/cache/cache.js';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import type { Repos } from '../src/repositories/index.js';
import { onBearsChanged } from '../src/services/bears.js';
import { fixture, setup } from './helpers.js';

const options = { max: 10, ttlMs: 60_000 };

// Memory repos whose bear list is slow and counts its calls.
function countingRepos(): { repos: Repos; calls: () => number } {
  const repos = createMemoryRepos(fixture);
  const list = repos.bears.list.bind(repos.bears);
  let calls = 0;
  repos.bears.list = async (nameFilter) => {
    calls += 1;
    await sleep(20);
    return await list(nameFilter);
  };
  return { repos, calls: () => calls };
}

describe('Cache', () => {
  it('coalesces concurrent misses into one load', async () => {
    const cache = new Cache<string[]>(options);
    let loads = 0;
    const load = async (): Promise<string[]> => {
      loads += 1;
      await sleep(20);
      return ['bear'];
    };

    const results = await Promise.all(
      Array.from({ length: 50 }, async () => await cache.get('k', load))
    );

    expect(loads).toBe(1);
    expect(new Set(results).size).toBe(1);
    expect(cache.stats()).toMatchObject({ misses: 50, loads: 1, size: 1 });
  });

  it('caches nothing when the load fails', async () => {
    const cache = new Cache<string[]>(options);
    const failing = Promise.all([
      cache.get('k', async () => await Promise.reject(new Error('down'))),
      cache.get('k', async () => await Promise.resolve(['never called'])),
    ]);

    await expect(failing).rejects.toThrow('down');
    expect(
      await cache.get('k', async () => await Promise.resolve(['ok']))
    ).toEqual(['ok']);
    expect(cache.stats().loads).toBe(2);
  });

  it('does not serve a load that started before an invalidation', async () => {
    const cache = new Cache<string[]>(options);
    const old = cache.get('k', async () => {
      await sleep(20);
      return ['old'];
    });
    cache.invalidate();

    expect(
      await cache.get('k', async () => await Promise.resolve(['new']))
    ).toEqual(['new']);
    expect(await old).toEqual(['old']);
    expect(
      await cache.get('k', async () => await Promise.resolve(['other']))
    ).toEqual(['new']);
  });
});

describe('GET /api/bears with the server-side cache', () => {
  it('sends 50 parallel cold requests to the repository once', async () => {
    const { repos, calls } = countingRepos();
    const app = await setup(repos);

    const responses = await Promise.all(
      Array.from(
        { length: 50 },
        async () => await app.inject({ method: 'GET', url: '/api/bears' })
      )
    );

    expect(responses.every((res) => res.statusCode === 200)).toBe(true);
    expect(calls()).toBe(1);
    const metrics = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metrics.json()).toMatchObject({
      bearListCache: { hits: 0, misses: 50, loads: 1 },
    });
  });

  it('answers a repeated request from the cache', async () => {
    const { repos, calls } = countingRepos();
    const app = await setup(repos);

    await app.inject({ method: 'GET', url: '/api/bears?q=Brown' });
    const res = await app.inject({ method: 'GET', url: '/api/bears?q=brown' });

    expect(res.json()).toEqual([fixture[1]]);
    expect(calls()).toBe(1);
    expect(app.bearListCache.stats()).toMatchObject({ hits: 1, misses: 1 });
  });

  it('loads again after the bears changed', async () => {
    const { repos, calls } = countingRepos();
    const app = await setup(repos);

    await app.inject({ method: 'GET', url: '/api/bears' });
    onBearsChanged(app.bearListCache);
    await app.inject({ method: 'GET', url: '/api/bears' });

    expect(calls()).toBe(2);
  });

  it('keeps /metrics out of every cache', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'GET', url: '/metrics' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});
