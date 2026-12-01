import { describe, expect, it } from 'vitest';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import type { Repos } from '../src/repositories/index.js';
import type { NewJob } from '../src/schemas/job.js';
import { fixture, setup, signIn } from './helpers.js';

// Memory repos that record every enqueued job.
function recordingRepos(): { repos: Repos; enqueued: NewJob[] } {
  const repos = createMemoryRepos(fixture);
  const enqueue = repos.jobs.enqueue.bind(repos.jobs);
  const enqueued: NewJob[] = [];
  repos.jobs.enqueue = async (job) => {
    enqueued.push(job);
    return await enqueue(job);
  };
  return { repos, enqueued };
}

describe('enqueueing jobs', () => {
  it('enqueues a moderation job for a new comment', async () => {
    const { repos, enqueued } = recordingRepos();
    const app = await setup(repos);

    const res = await app.inject({
      method: 'POST',
      url: '/api/bears/ursus-arctos/comments',
      cookies: await signIn(app, 'lena@example.com'),
      payload: { author: 'Lena', text: 'Saw one in Slovenia' },
    });

    expect(res.statusCode).toBe(201);
    expect(enqueued).toEqual([
      {
        type: 'moderate-comment',
        payload: { commentId: res.json<{ id: string }>().id },
      },
    ]);
  });

  it('enqueues nothing for a rejected comment', async () => {
    const { repos, enqueued } = recordingRepos();
    const app = await setup(repos);

    const res = await app.inject({
      method: 'POST',
      url: '/api/bears/ursus-arctos/comments',
      cookies: await signIn(app, 'lena@example.com'),
      payload: { author: 'Lena', text: '   ' },
    });

    expect(res.statusCode).toBe(400);
    expect(enqueued).toEqual([]);
  });

  it('fails the request when the job cannot be stored', async () => {
    const repos = createMemoryRepos(fixture);
    repos.jobs.enqueue = async () =>
      await Promise.reject(new Error('jobs table unavailable'));
    const app = await setup(repos);
    let published = 0;
    app.commentBus.subscribe('ursus-arctos', () => {
      published += 1;
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/bears/ursus-arctos/comments',
      cookies: await signIn(app, 'lena@example.com'),
      payload: { author: 'Lena', text: 'Never moderated' },
    });

    expect(res.statusCode).toBe(500);
    expect(published).toBe(0);
  });
});
