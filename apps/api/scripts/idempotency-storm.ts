import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createPool } from '../src/db/client.js';
import { loadEnv } from '../src/schemas/env.js';

// Sends the same POST 20 times concurrently with one Idempotency-Key and
// checks: all 201, all bodies identical, exactly one comment in the database.
//   npm run idempotency:storm      (API running, e.g. npm run dev)

const REQUESTS = 20;
const CREATED = 201;
const ONE = 1;
const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const BEAR_ID = 'ursus-arctos';

const apiUrl = z
  .url()
  .default('http://localhost:3000')
  .parse(process.env.API_URL);

// A fresh user per run, so every comment of this user is from this run.
const credentials = {
  email: `idempotency-storm-${randomUUID()}@example.org`,
  password: randomUUID(),
};
await fetch(`${apiUrl}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(credentials),
});
const login = await fetch(`${apiUrl}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(credentials),
});
if (!login.ok) {
  throw new Error(`login failed: ${login.status}`);
}
const { id: userId } = z.object({ id: z.uuid() }).parse(await login.json());
// "sid=...; Path=/; ..." -> "sid=..."
const [setCookie] = login.headers.getSetCookie();
const [cookie] = setCookie?.split(';') ?? [];
if (cookie === undefined) {
  throw new Error('login returned no session cookie');
}

const key = randomUUID();
console.log(`${REQUESTS} concurrent POSTs with Idempotency-Key ${key}`);

// All requests start before the first one is answered.
const responses = await Promise.all(
  Array.from({ length: REQUESTS }, async () => {
    const res = await fetch(`${apiUrl}/api/bears/${BEAR_ID}/comments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': key,
        cookie,
      },
      body: JSON.stringify({ author: 'Storm', text: 'Posted twenty times' }),
    });
    return { status: res.status, body: await res.text() };
  })
);
for (const [status, list] of Map.groupBy(responses, (res) => res.status)) {
  console.log(`  HTTP ${status}: ${list.length} responses`);
}
const unexpected = responses.find((res) => res.status !== CREATED);
if (unexpected !== undefined) {
  console.log(`  first non-201 body: ${unexpected.body}`);
}
const bodies = new Set(responses.map((res) => res.body));
console.log(`  distinct bodies:    ${bodies.size} (expected 1)`);

const pool = createPool(loadEnv());
try {
  const {
    rows: [row],
  } = await pool.query<{ count: string }>(
    'SELECT count(*) FROM comments WHERE author_id = $1',
    [userId]
  );
  const count = Number(row?.count);
  console.log(`  comments in the db: ${count} (expected 1)`);
  const ok =
    responses.every((res) => res.status === CREATED) &&
    bodies.size === ONE &&
    count === ONE;
  console.log(ok ? 'OK' : 'FAILED');
  process.exitCode = ok ? EXIT_OK : EXIT_FAILURE;
} finally {
  await pool.end();
}
