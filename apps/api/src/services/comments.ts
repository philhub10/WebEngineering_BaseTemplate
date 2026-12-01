import { decodeCursor, encodeCursor } from '../cursor.js';
import { NotFoundError } from '../errors.js';
import type { CommentBus } from '../events/comment-bus.js';
import type { Actor, CommentSubject } from '../auth/policy.js';
import type { CommentReports } from '../repositories/comment-repository.js';
import type { Repos } from '../repositories/index.js';
import type {
  Comment,
  CommentPage,
  CommentsQuery,
  NewComment,
} from '../schemas/comment.js';
import { loadBear } from './bears.js';

export async function listComments(
  repos: Repos,
  bearId: string,
  query: CommentsQuery
): Promise<CommentPage> {
  const cursor = query.cursor === undefined ? null : decodeCursor(query.cursor);
  await loadBear(repos.bears, bearId);
  const eventSeq = await repos.commentEvents.latestSeq(bearId);
  const page = await repos.comments.listByBear(bearId, {
    limit: query.limit,
    cursor,
  });
  return {
    items: page.items,
    nextCursor: page.nextCursor === null ? null : encodeCursor(page.nextCursor),
    eventSeq,
  };
}

export interface CommentWriteDeps {
  repos: Repos;
  bus: CommentBus;
}

// Comment and event in one transaction
export async function createComment(
  { repos, bus }: CommentWriteDeps,
  bearId: string,
  input: NewComment,
  author: Actor
): Promise<Comment> {
  await loadBear(repos.bears, bearId);
  const { comment, event } = await repos.transaction(async (tx) => {
    const created = await tx.comments.create(bearId, input, author.id);
    const appended = await tx.commentEvents.append(bearId, {
      type: 'comment.created',
      data: created,
    });
    // Moderation runs later in the worker; same transaction: no lost job,
    // no job for a rolled-back comment.
    await tx.jobs.enqueue({
      type: 'moderate-comment',
      payload: { commentId: created.id },
    });
    return { comment: created, event: appended };
  });
  bus.publish(event);
  return comment;
}

export async function loadCommentSubject(
  repos: Repos,
  id: string
): Promise<CommentSubject> {
  const comment = await repos.comments.findById(id);
  if (comment === null) {
    throw new NotFoundError(`No comment with id "${id}"`);
  }
  return comment;
}

export async function deleteComment(
  { repos, bus }: CommentWriteDeps,
  id: string,
  actor: Actor
): Promise<void> {
  const event = await repos.transaction(async (tx) => {
    const deleted = await tx.comments.delete(id, actor);
    if (deleted === null) {
      throw new NotFoundError(`No comment with id "${id}"`);
    }
    return await tx.commentEvents.append(deleted.bearId, {
      type: 'comment.deleted',
      data: { id },
    });
  });
  bus.publish(event);
}

const HIDE_AT_REPORTS = 3;
const ONE_REPORT = 1;

// The next report state: one more report, hidden from the third report on.
function nextReports(comment: Comment): CommentReports {
  const reportCount = comment.reportCount + ONE_REPORT;
  const hiddenAt =
    comment.hiddenAt ??
    (reportCount >= HIDE_AT_REPORTS ? new Date().toISOString() : null);
  return { reportCount, hiddenAt };
}

// NAIVE: read, +1 in TypeScript, write. Two
// separate statements without a transaction or lock, so concurrent reports
// read the same old count and overwrite each other (lost update).
export async function reportCommentNaive(
  repos: Repos,
  id: string
): Promise<Comment> {
  const comment = await repos.comments.findById(id);
  if (comment === null) {
    throw new NotFoundError(`No comment with id "${id}"`);
  }
  const updated = await repos.comments.updateReports(id, nextReports(comment));
  if (updated === null) {
    throw new NotFoundError(`No comment with id "${id}"`);
  }
  return updated;
}

// FIXED: the same steps inside one transaction. SELECT ... FOR UPDATE locks
// the row, so a concurrent report waits until this one has committed
export async function reportComment(
  repos: Repos,
  id: string
): Promise<Comment> {
  return await repos.transaction(async (tx) => {
    const comment = await tx.comments.findById(id, { lock: true });
    if (comment === null) {
      throw new NotFoundError(`No comment with id "${id}"`);
    }
    const updated = await tx.comments.updateReports(id, nextReports(comment));
    if (updated === null) {
      throw new NotFoundError(`No comment with id "${id}"`);
    }
    return updated;
  });
}
