import type {
  IdempotencyRecord,
  StoredResponse,
} from '../../schemas/idempotency.js';
import type { IdempotencyKeyRepository } from '../idempotency-key-repository.js';

export class MemoryIdempotencyKeyRepository implements IdempotencyKeyRepository {
  private readonly records = new Map<string, IdempotencyRecord>();

  async claim(
    userId: string,
    key: string,
    fingerprint: string
  ): Promise<boolean> {
    const id = `${userId}:${key}`;
    if (this.records.has(id)) return false;
    this.records.set(id, { fingerprint, response: null });
    return await Promise.resolve(true);
  }

  async find(userId: string, key: string): Promise<IdempotencyRecord | null> {
    return await Promise.resolve(this.records.get(`${userId}:${key}`) ?? null);
  }

  async saveResponse(
    userId: string,
    key: string,
    response: StoredResponse
  ): Promise<void> {
    const id = `${userId}:${key}`;
    const record = this.records.get(id);
    if (record !== undefined) this.records.set(id, { ...record, response });
    await Promise.resolve();
  }
}
