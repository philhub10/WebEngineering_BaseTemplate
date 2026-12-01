import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { Repos } from '../repositories/index.js';
import { runJob } from './run-job.js';

export const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 10_000;
const BACKOFF_FACTOR = 2;
const MIN_JITTER = 0.9;
const JITTER_RANGE = 0.2;
const POLL_MS = 1_000;
const SWEEP_MS = 15_000;
const NONE = 0;

export function backoffMs(attempts: number): number {
  const jitter = MIN_JITTER + Math.random() * JITTER_RANGE;
  return Math.round(BASE_DELAY_MS * BACKOFF_FACTOR ** attempts * jitter);
}

export async function processNext(
  repos: Repos,
  log: Logger,
  demoDelayMs = NONE
): Promise<boolean> {
  const job = await repos.jobs.claim();
  if (job === null) return false;
  const context = { jobId: job.id, type: job.type, attempt: job.attempts };
  log.info(context, 'job claimed');
  try {
    // Demo only: a slow job, so the worker can be killed in the middle.
    if (demoDelayMs > NONE) await sleep(demoDelayMs);
    await runJob(repos, job);
    await repos.jobs.markDone(job.id);
    log.info(context, 'job done');
  } catch (err) {
    const dead = job.attempts >= MAX_ATTEMPTS;
    await repos.jobs.markFailed(
      job.id,
      String(err),
      dead ? null : backoffMs(job.attempts)
    );
    log.warn({ ...context, err }, dead ? 'job dead' : 'job failed, retrying');
  }
  return true;
}

export interface WorkerOptions {
  visibilityTimeoutMs: number;
  demoDelayMs?: number;
  signal: AbortSignal;
}

export async function runWorker(
  repos: Repos,
  log: Logger,
  { visibilityTimeoutMs, demoDelayMs, signal }: WorkerOptions
): Promise<void> {
  let nextSweep = 0;

  const tick = async (): Promise<void> => {
    try {
      if (Date.now() >= nextSweep) {
        nextSweep = Date.now() + SWEEP_MS;
        const released = await repos.jobs.releaseStale(
          visibilityTimeoutMs,
          MAX_ATTEMPTS
        );
        if (released > NONE) log.warn({ released }, 'released stale jobs');
      }
      if (await processNext(repos, log, demoDelayMs)) return;
    } catch (err) {
      log.error({ err }, 'worker loop failed'); // e.g. database down
    }
    await sleep(POLL_MS, undefined, { signal }).catch(() => undefined);
  };

  while (!signal.aborted) {
    // eslint-disable-next-line no-await-in-loop -- one job after the other is the point of the loop
    await tick();
  }
}
