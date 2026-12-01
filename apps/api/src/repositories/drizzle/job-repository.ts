import { and, asc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import type { Executor } from '../../db/client.js';
import { jobs } from '../../db/schema.js';
import type { Job, NewJob } from '../../schemas/job.js';
import type { JobRepository } from '../job-repository.js';

type JobRow = typeof jobs.$inferSelect;

const ONE = 1;

export function toJob(row: JobRow): Job {
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    runAt: row.runAt.toISOString(),
    lockedAt: row.lockedAt?.toISOString() ?? null,
    lastError: row.lastError,
  };
}

export class DrizzleJobRepository implements JobRepository {
  constructor(private readonly db: Executor) {}

  async enqueue(job: NewJob): Promise<Job> {
    const [row] = await this.db
      .insert(jobs)
      .values({ type: job.type, payload: job.payload })
      .returning();
    if (row === undefined) {
      throw new Error('INSERT ... RETURNING returned no row');
    }
    return toJob(row);
  }

  async claim(): Promise<Job | null> {
    const next = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.status, 'queued'), lte(jobs.runAt, sql`now()`)))
      .orderBy(asc(jobs.runAt))
      .limit(ONE)
      .for('update', { skipLocked: true });
    const [row] = await this.db
      .update(jobs)
      .set({
        status: 'running',
        lockedAt: sql`now()`,
        attempts: sql`${jobs.attempts} + ${ONE}`,
      })
      .where(inArray(jobs.id, next))
      .returning();
    return row === undefined ? null : toJob(row);
  }

  async markDone(id: number): Promise<void> {
    await this.db
      .update(jobs)
      .set({ status: 'done', lockedAt: null })
      .where(eq(jobs.id, id));
  }

  async markFailed(
    id: number,
    error: string,
    retryInMs: number | null
  ): Promise<void> {
    await this.db
      .update(jobs)
      .set(
        retryInMs === null
          ? { status: 'dead', lockedAt: null, lastError: error }
          : {
              status: 'queued',
              runAt: sql`now() + ${retryInMs} * interval '1 millisecond'`,
              lockedAt: null,
              lastError: error,
            }
      )
      .where(eq(jobs.id, id));
  }

  async releaseStale(timeoutMs: number, maxAttempts: number): Promise<number> {
    const released = await this.db
      .update(jobs)
      .set({
        status: sql`CASE WHEN ${jobs.attempts} >= ${maxAttempts} THEN 'dead' ELSE 'queued' END`,
        lockedAt: null,
        lastError: 'worker lease expired',
      })
      .where(
        and(
          eq(jobs.status, 'running'),
          lt(
            jobs.lockedAt,
            sql`now() - ${timeoutMs} * interval '1 millisecond'`
          )
        )
      )
      .returning({ id: jobs.id });
    return released.length;
  }

  async findById(id: number): Promise<Job | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id));
    return row === undefined ? null : toJob(row);
  }
}
