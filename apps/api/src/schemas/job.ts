import { z } from 'zod';

export const ModerateCommentPayload = z.object({ commentId: z.uuid() });

// Every job type with its payload; the worker validates the jsonb with it.
export const NewJob = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('moderate-comment'),
    payload: ModerateCommentPayload,
  }),
]);

export type NewJob = z.infer<typeof NewJob>;

export type JobStatus = 'queued' | 'running' | 'done' | 'dead';

export interface Job {
  id: number;
  type: string;
  payload: unknown; // validated by the worker, not on read
  status: JobStatus;
  attempts: number;
  runAt: string;
  lockedAt: string | null;
  lastError: string | null;
}
