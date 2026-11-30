import { z } from 'zod';
import { Comment } from './comment.js';

const CommentCreated = z.object({
  type: z.literal('comment.created'),
  data: Comment,
});

const CommentDeleted = z.object({
  type: z.literal('comment.deleted'),
  data: z.object({ id: z.uuid() }),
});

export const CommentEventBody = z.discriminatedUnion('type', [
  CommentCreated,
  CommentDeleted,
]);

export type CommentEventBody = z.infer<typeof CommentEventBody>;

export type CommentEvent = CommentEventBody & { bearId: string; seq: number };
