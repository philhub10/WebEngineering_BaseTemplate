import type {
  CommentEvent,
  CommentEventBody,
} from '../../schemas/comment-event.js';
import type { CommentEventRepository } from '../comment-event-repository.js';

const STEP = 1;
const NO_EVENTS = 0;

export class MemoryCommentEventRepository implements CommentEventRepository {
  private readonly events = new Map<string, CommentEvent[]>();

  async append(bearId: string, body: CommentEventBody): Promise<CommentEvent> {
    const events = this.events.get(bearId) ?? [];
    const event = { ...body, bearId, seq: events.length + STEP };
    this.events.set(bearId, [...events, event]);
    return await Promise.resolve(event);
  }

  async listSince(bearId: string, afterSeq: number): Promise<CommentEvent[]> {
    const events = this.events.get(bearId) ?? [];
    return await Promise.resolve(events.filter((e) => e.seq > afterSeq));
  }

  async latestSeq(bearId: string): Promise<number> {
    return await Promise.resolve(this.events.get(bearId)?.length ?? NO_EVENTS);
  }
}
