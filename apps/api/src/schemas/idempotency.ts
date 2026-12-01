import { z } from 'zod';

export const IdempotencyKey = z
  .string()
  .regex(/^[\w\-]{8,64}$/v, 'must be 8 to 64 letters, digits, "_" or "-"');

export interface IdempotencyRequest {
  key: string;
  fingerprint: string;
}

export interface StoredResponse {
  statusCode: number;
  body: unknown;
}

export interface IdempotencyRecord {
  fingerprint: string;
  response: StoredResponse | null;
}
