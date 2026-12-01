import type { Repos } from '../repositories/index.js';
import { NewJob } from '../schemas/job.js';
import type { Job } from '../schemas/job.js';
import { moderateComment } from './moderate-comment.js';

export async function runJob(repos: Repos, job: Job): Promise<void> {
  const parsed = NewJob.parse({ type: job.type, payload: job.payload });
  await moderateComment(repos, parsed.payload);
}
