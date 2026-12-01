import type { Job, NewJob } from '../../schemas/job.js';
import type { JobRepository } from '../job-repository.js';

const STEP = 1;
const NO_ATTEMPTS = 0;

function inMs(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

export class MemoryJobRepository implements JobRepository {
  private readonly jobs = new Map<number, Job>();

  async enqueue(job: NewJob): Promise<Job> {
    const created: Job = {
      id: this.jobs.size + STEP,
      type: job.type,
      payload: job.payload,
      status: 'queued',
      attempts: NO_ATTEMPTS,
      runAt: new Date().toISOString(),
      lockedAt: null,
      lastError: null,
    };
    this.jobs.set(created.id, created);
    return await Promise.resolve(created);
  }

  async claim(): Promise<Job | null> {
    const now = new Date().toISOString();
    const [next] = [...this.jobs.values()]
      .filter((job) => job.status === 'queued' && job.runAt <= now)
      .sort((a, b) => a.runAt.localeCompare(b.runAt));
    if (next === undefined) return null;
    return await Promise.resolve(
      this.update(next.id, {
        status: 'running',
        lockedAt: now,
        attempts: next.attempts + STEP,
      })
    );
  }

  async markDone(id: number): Promise<void> {
    this.update(id, { status: 'done', lockedAt: null });
    await Promise.resolve();
  }

  async markFailed(
    id: number,
    error: string,
    retryInMs: number | null
  ): Promise<void> {
    this.update(
      id,
      retryInMs === null
        ? { status: 'dead', lockedAt: null, lastError: error }
        : {
            status: 'queued',
            runAt: inMs(retryInMs),
            lockedAt: null,
            lastError: error,
          }
    );
    await Promise.resolve();
  }

  async releaseStale(timeoutMs: number, maxAttempts: number): Promise<number> {
    const cutoff = inMs(-timeoutMs);
    const stale = [...this.jobs.values()].filter(
      (job) =>
        job.status === 'running' &&
        job.lockedAt !== null &&
        job.lockedAt < cutoff
    );
    for (const job of stale) {
      this.update(job.id, {
        status: job.attempts >= maxAttempts ? 'dead' : 'queued',
        lockedAt: null,
        lastError: 'worker lease expired',
      });
    }
    return await Promise.resolve(stale.length);
  }

  async findById(id: number): Promise<Job | null> {
    return await Promise.resolve(this.jobs.get(id) ?? null);
  }

  private update(id: number, changes: Partial<Job>): Job | null {
    const job = this.jobs.get(id);
    if (job === undefined) return null;
    const updated = { ...job, ...changes };
    this.jobs.set(id, updated);
    return updated;
  }
}
