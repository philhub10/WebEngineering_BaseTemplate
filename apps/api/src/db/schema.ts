import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const MILLISECOND_PRECISION = 3;
const NO_REPORTS = 0;
const NO_EVENTS = 0;
const NO_ATTEMPTS = 0;

export const bears = pgTable('bears', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  binomial: text('binomial').notNull().unique(),
  imageUrl: text('image_url'),
  range: text('range').notNull(),
  position: integer('position').notNull(),
  eventSeq: integer('event_seq').notNull().default(NO_EVENTS),
  fetchedAt: timestamp('fetched_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const comments = pgTable(
  'comments',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    bearId: text('bear_id')
      .notNull()
      .references(() => bears.id, { onDelete: 'cascade' }),
    author: text('author').notNull(),
    // null for comments from before Playground 6: only moderators delete them.
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    })
      .notNull()
      .defaultNow(),
    reportCount: integer('report_count').notNull().default(NO_REPORTS),
    hiddenAt: timestamp('hidden_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    }),
  },
  (table) => [
    index('comments_bear_created_idx').on(
      table.bearId,
      table.createdAt,
      table.id
    ),
    check(
      'comments_author_length',
      sql`char_length(${table.author}) BETWEEN 1 AND 80`
    ),
    check(
      'comments_text_length',
      sql`char_length(${table.text}) BETWEEN 1 AND 2000`
    ),
    check('comments_report_count_non_negative', sql`${table.reportCount} >= 0`),
  ]
);

export const commentEvents = pgTable(
  'comment_events',
  {
    bearId: text('bear_id')
      .notNull()
      .references(() => bears.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type', {
      enum: ['comment.created', 'comment.deleted'],
    }).notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.bearId, table.seq] }),
    check(
      'comment_events_type_valid',
      sql`${table.type} IN ('comment.created', 'comment.deleted')`
    ),
  ]
);

export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ['user', 'moderator'] })
      .notNull()
      .default('user'),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check('users_role_valid', sql`${table.role} IN ('user', 'moderator')`),
    check(
      'users_password_hash_argon2',
      sql`${table.passwordHash} LIKE '$argon2%'`
    ),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    // The store id from the (signed) cookie.
    sid: text('sid').primaryKey(),
    // The whole @fastify/session object: userId, cookie, generation.
    sess: jsonb('sess').notNull(),
    expiresAt: timestamp('expires_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    }).notNull(),
  },
  // For the cleanup of expired rows.
  (table) => [index('sessions_expires_idx').on(table.expiresAt)]
);

// Job queue: a worker claims queued rows with FOR UPDATE SKIP LOCKED.
export const jobs = pgTable(
  'jobs',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status', { enum: ['queued', 'running', 'done', 'dead'] })
      .notNull()
      .default('queued'),
    attempts: integer('attempts').notNull().default(NO_ATTEMPTS),
    runAt: timestamp('run_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    })
      .notNull()
      .defaultNow(),
    lockedAt: timestamp('locked_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    }),
    lastError: text('last_error'),
  },
  (table) => [
    index('jobs_ready_idx')
      .on(table.runAt)
      .where(sql`${table.status} = 'queued'`),
    check(
      'jobs_status_valid',
      sql`${table.status} IN ('queued', 'running', 'done', 'dead')`
    ),
    check('jobs_attempts_non_negative', sql`${table.attempts} >= 0`),
  ]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    statusCode: integer('status_code'),
    response: jsonb('response'),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      precision: MILLISECOND_PRECISION,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    index('idempotency_keys_created_idx').on(table.createdAt),
    check(
      'idempotency_keys_key_length',
      sql`char_length(${table.key}) BETWEEN 8 AND 64`
    ),
  ]
);
