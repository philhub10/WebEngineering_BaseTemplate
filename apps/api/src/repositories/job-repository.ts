import type { Job, NewJob } from '../schemas/job.js';

export interface JobRepository {
  enqueue: (job: NewJob) => Promise<Job>;
  claim: () => Promise<Job | null>;
  markDone: (id: number) => Promise<void>;
  markFailed: (
    id: number,
    error: string,
    retryInMs: number | null
  ) => Promise<void>;
  releaseStale: (timeoutMs: number, maxAttempts: number) => Promise<number>;
  findById: (id: number) => Promise<Job | null>;
}
