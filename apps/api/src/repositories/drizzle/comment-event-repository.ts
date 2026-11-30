import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Executor } from '../../db/client.js';
import { bears, commentEvents } from '../../db/schema.js';
import { CommentEventBody } from '../../schemas/comment-event.js';
import type { CommentEvent } from '../../schemas/comment-event.js';
import type { CommentEventRepository } from '../comment-event-repository.js';

const STEP = 1;
const NO_EVENTS = 0;

export class DrizzleCommentEventRepository implements CommentEventRepository {
  constructor(private readonly db: Executor) {}

  async append(bearId: string, body: CommentEventBody): Promise<CommentEvent> {
    const [bear] = await this.db
      .update(bears)
      .set({ eventSeq: sql`${bears.eventSeq} + ${STEP}` })
      .where(eq(bears.id, bearId))
      .returning({ seq: bears.eventSeq });
    if (bear === undefined) {
      throw new Error(`No bear with id "${bearId}"`);
    }
    await this.db.insert(commentEvents).values({
      bearId,
      seq: bear.seq,
      type: body.type,
      payload: body.data,
    });
    return { ...body, bearId, seq: bear.seq };
  }

  async listSince(bearId: string, afterSeq: number): Promise<CommentEvent[]> {
    const rows = await this.db
      .select()
      .from(commentEvents)
      .where(
        and(eq(commentEvents.bearId, bearId), gt(commentEvents.seq, afterSeq))
      )
      .orderBy(asc(commentEvents.seq));
    return rows.map((row) => ({
      ...CommentEventBody.parse({ type: row.type, data: row.payload }),
      bearId: row.bearId,
      seq: row.seq,
    }));
  }

  async latestSeq(bearId: string): Promise<number> {
    const [bear] = await this.db
      .select({ seq: bears.eventSeq })
      .from(bears)
      .where(eq(bears.id, bearId));
    return bear?.seq ?? NO_EVENTS;
  }
}
