import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  containsBlockedWord,
  moderateComment,
} from '../src/jobs/moderate-comment.js';
import { MAX_ATTEMPTS, processNext, runWorker } from '../src/jobs/worker.js';
import { createMemoryRepos } from '../src/repositories/memory/index.js';
import type { Repos } from '../src/repositories/index.js';
import { fixture } from './helpers.js';

const log = pino({ level: 'silent' });
const AUTHOR = '00000000-0000-4000-8000-000000000001';
const SECOND = 1_000;

let now = Date.parse('2026-12-01T10:00:00Z');

function advance(ms: number): void {
  now += ms;
  vi.setSystemTime(now);
}

// A comment plus its moderation job, as createComment would write them.
async function commentWithJob(
  repos: Repos,
  text: string
): Promise<{ commentId: string; jobId: number }> {
  const comment = await repos.comments.create(
    'ursus-arctos',
    { author: 'Lena', text },
    AUTHOR
  );
  const job = await repos.jobs.enqueue({
    type: 'moderate-comment',
    payload: { commentId: comment.id },
  });
  return { commentId: comment.id, jobId: job.id };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('moderation job', () => {
  it('matches whole words only, in any case', () => {
    expect(containsBlockedWord('Total SPAM!')).toBe(true);
    expect(containsBlockedWord('A spammer, not a word on the list')).toBe(
      false
    );
  });

  it('hides a comment with a blocked word and marks the job done', async () => {
    const repos = createMemoryRepos(fixture);
    const { commentId, jobId } = await commentWithJob(repos, 'Cheap casino');

    expect(await processNext(repos, log)).toBe(true);

    expect((await repos.comments.findById(commentId))?.hiddenAt).not.toBeNull();
    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'done',
      attempts: 1,
    });
  });

  it('leaves a clean comment visible', async () => {
    const repos = createMemoryRepos(fixture);
    const { commentId } = await commentWithJob(repos, 'Saw one in Slovenia');

    await processNext(repos, log);

    expect((await repos.comments.findById(commentId))?.hiddenAt).toBeNull();
  });

  it('changes nothing when it runs twice or the comment is gone', async () => {
    const repos = createMemoryRepos(fixture);
    const { commentId } = await commentWithJob(repos, 'spam');
    await moderateComment(repos, { commentId });
    const hidden = await repos.comments.findById(commentId);

    advance(SECOND);
    await moderateComment(repos, { commentId });
    await moderateComment(repos, {
      commentId: '00000000-0000-4000-8000-000000000099',
    });

    expect(await repos.comments.findById(commentId)).toEqual(hidden);
  });
});

describe('worker', () => {
  it('retries with exponential backoff and ends in dead', async () => {
    const repos = createMemoryRepos(fixture);
    const { jobId } = await commentWithJob(repos, 'spam');
    repos.comments.findById = async () =>
      await Promise.reject(new Error('database hiccup'));

    await processNext(repos, log); // attempt 1 fails: back in ~20 s
    const first = await repos.jobs.findById(jobId);
    expect(first).toMatchObject({ status: 'queued', attempts: 1 });
    expect(first?.lastError).toContain('database hiccup');
    const delay = Date.parse(first?.runAt ?? '') - now;
    expect(delay).toBeGreaterThanOrEqual(18 * SECOND);
    expect(delay).toBeLessThanOrEqual(22 * SECOND);
    expect(await processNext(repos, log)).toBe(false); // not ready yet

    advance(25 * SECOND);
    await processNext(repos, log); // attempt 2 fails: back in ~40 s
    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'queued',
      attempts: 2,
    });

    advance(45 * SECOND);
    await processNext(repos, log); // attempt 3 fails: dead
    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'dead',
      attempts: MAX_ATTEMPTS,
    });
    advance(60 * 60 * SECOND);
    expect(await processNext(repos, log)).toBe(false); // never retried
  });

  it('releases a job whose worker died after the visibility timeout', async () => {
    const repos = createMemoryRepos(fixture);
    const { jobId } = await commentWithJob(repos, 'spam');
    await repos.jobs.claim(); // the worker dies here, the job stays running

    expect(await repos.jobs.releaseStale(60 * SECOND, MAX_ATTEMPTS)).toBe(0);
    advance(61 * SECOND);
    expect(await repos.jobs.releaseStale(60 * SECOND, MAX_ATTEMPTS)).toBe(1);

    await processNext(repos, log);
    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'done',
      attempts: 2,
    });
  });

  it('sends a job that keeps killing its worker to dead', async () => {
    const repos = createMemoryRepos(fixture);
    const { jobId } = await commentWithJob(repos, 'spam');

    // Claim, die, lease expires: three times.
    const crash = async (): Promise<void> => {
      await repos.jobs.claim();
      advance(61 * SECOND);
      await repos.jobs.releaseStale(60 * SECOND, MAX_ATTEMPTS);
    };
    await crash();
    await crash();
    await crash();

    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'dead',
      lastError: 'worker lease expired',
    });
  });

  it('changes nothing when a completed job runs again', async () => {
    const repos = createMemoryRepos(fixture);
    const { commentId, jobId } = await commentWithJob(repos, 'spam');
    await processNext(repos, log);
    const afterFirstRun = await repos.comments.findById(commentId);

    // Redelivered, e.g. the worker died between the work and markDone.
    await repos.jobs.markFailed(jobId, 'redelivered', 0);
    advance(SECOND);
    expect(await processNext(repos, log)).toBe(true);

    expect(await repos.comments.findById(commentId)).toEqual(afterFirstRun);
    expect(await repos.jobs.findById(jobId)).toMatchObject({
      status: 'done',
      attempts: 2,
    });
  });

  it('runs jobs until it is stopped', async () => {
    const repos = createMemoryRepos(fixture);
    const { jobId } = await commentWithJob(repos, 'spam');
    const controller = new AbortController();

    const running = runWorker(repos, log, {
      visibilityTimeoutMs: 60 * SECOND,
      signal: controller.signal,
    });
    await vi.waitFor(async () => {
      expect((await repos.jobs.findById(jobId))?.status).toBe('done');
    });
    controller.abort();

    await expect(running).resolves.toBeUndefined();
  });
});
