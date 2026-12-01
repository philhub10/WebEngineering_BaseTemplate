import { and, eq } from 'drizzle-orm';
import type { Executor } from '../../db/client.js';
import { idempotencyKeys } from '../../db/schema.js';
import type {
  IdempotencyRecord,
  StoredResponse,
} from '../../schemas/idempotency.js';
import type { IdempotencyKeyRepository } from '../idempotency-key-repository.js';

export class DrizzleIdempotencyKeyRepository implements IdempotencyKeyRepository {
  constructor(private readonly db: Executor) {}

  async claim(
    userId: string,
    key: string,
    fingerprint: string
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(idempotencyKeys)
      .values({ userId, key, fingerprint })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    return inserted.length > NONE;
  }

  async find(userId: string, key: string): Promise<IdempotencyRecord | null> {
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(
        and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))
      );
    if (row === undefined) return null;
    return {
      fingerprint: row.fingerprint,
      response:
        row.statusCode === null
          ? null
          : { statusCode: row.statusCode, body: row.response },
    };
  }

  async saveResponse(
    userId: string,
    key: string,
    { statusCode, body }: StoredResponse
  ): Promise<void> {
    await this.db
      .update(idempotencyKeys)
      .set({ statusCode, response: body })
      .where(
        and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))
      );
  }
}

const NONE = 0;
