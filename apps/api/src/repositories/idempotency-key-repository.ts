import type {
  IdempotencyRecord,
  StoredResponse,
} from '../schemas/idempotency.js';

export interface IdempotencyKeyRepository {
  claim: (userId: string, key: string, fingerprint: string) => Promise<boolean>;
  find: (userId: string, key: string) => Promise<IdempotencyRecord | null>;
  saveResponse: (
    userId: string,
    key: string,
    response: StoredResponse
  ) => Promise<void>;
}
