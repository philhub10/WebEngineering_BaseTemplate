import type { Executor } from '../../db/client.js';
import type { Repos } from '../index.js';
import { DrizzleBearRepository } from './bear-repository.js';
import { DrizzleCommentEventRepository } from './comment-event-repository.js';
import { DrizzleCommentRepository } from './comment-repository.js';
import { DrizzleIdempotencyKeyRepository } from './idempotency-key-repository.js';
import { DrizzleJobRepository } from './job-repository.js';
import { DrizzleSessionRepository } from './session-repository.js';
import { DrizzleUserRepository } from './user-repository.js';

export function createDrizzleRepos(db: Executor): Repos {
  return {
    bears: new DrizzleBearRepository(db),
    comments: new DrizzleCommentRepository(db),
    commentEvents: new DrizzleCommentEventRepository(db),
    jobs: new DrizzleJobRepository(db),
    idempotencyKeys: new DrizzleIdempotencyKeyRepository(db),
    users: new DrizzleUserRepository(db),
    sessions: new DrizzleSessionRepository(db),
    transaction: async (work) =>
      await db.transaction(async (tx) => await work(createDrizzleRepos(tx))),
  };
}
