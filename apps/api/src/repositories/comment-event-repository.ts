import type {
  CommentEvent,
  CommentEventBody,
} from '../schemas/comment-event.js';

export interface CommentEventRepository {
  append: (bearId: string, body: CommentEventBody) => Promise<CommentEvent>;
  listSince: (bearId: string, afterSeq: number) => Promise<CommentEvent[]>;
  latestSeq: (bearId: string) => Promise<number>;
}
