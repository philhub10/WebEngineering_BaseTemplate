import { pino } from 'pino';
import { z } from 'zod';
import { createDb, createPool } from './db/client.js';
import { runWorker } from './jobs/worker.js';
import { createDrizzleRepos } from './repositories/drizzle/index.js';
import { loadEnv } from './schemas/env.js';

// Longer than the slowest normal job, or a healthy job runs twice.
const DEFAULT_VISIBILITY_TIMEOUT_MS = 300_000;
const NO_DELAY = 0;

const WorkerEnv = z.object({
  JOB_VISIBILITY_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_VISIBILITY_TIMEOUT_MS),
  // Demo only: waits this long before each job (kill test).
  JOB_DEMO_DELAY_MS: z.coerce.number().int().nonnegative().default(NO_DELAY),
});

const config = loadEnv();
const {
  JOB_VISIBILITY_TIMEOUT_MS: visibilityTimeoutMs,
  JOB_DEMO_DELAY_MS: demoDelayMs,
} = WorkerEnv.parse(process.env);
const log = pino({ name: 'worker' });
const pool = createPool(config);
pool.on('error', (err) => {
  log.warn({ err }, 'idle database client failed');
});

const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, (received) => {
    log.info({ signal: received }, 'stopping after the current job');
    controller.abort();
  });
}

log.info({ visibilityTimeoutMs, demoDelayMs }, 'worker started');
try {
  await runWorker(createDrizzleRepos(createDb(pool)), log, {
    visibilityTimeoutMs,
    demoDelayMs,
    signal: controller.signal,
  });
} finally {
  await pool.end();
}
