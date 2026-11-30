import fp from 'fastify-plugin';
import type { FastifyPluginCallback } from 'fastify';
import { Client } from 'pg';
import { BEARS_CHANGED_CHANNEL } from '../db/bears-changed.js';
import { onBearsChanged } from '../services/bears.js';

export interface BearsChangedOptions {
  enabled: boolean; // false with in-memory repositories (tests)
}

// Seed, refresh and jobs run in other processes: they reach this cache via
// NOTIFY. One own connection, so the pool keeps all of its slots.
// No reconnect: if it drops, the 60 s TTL still bounds the staleness.
const bearsChanged: FastifyPluginCallback<BearsChangedOptions> = (
  app,
  options,
  done
) => {
  if (!options.enabled) {
    done();
    return;
  }

  const client = new Client({
    connectionString: app.config.DATABASE_URL,
    connectionTimeoutMillis: app.config.DB_CONNECTION_TIMEOUT_MS,
  });
  client.on('notification', () => {
    onBearsChanged(app.bearListCache);
    app.log.info('bears changed, list cache invalidated');
  });
  client.on('error', (err) => {
    app.log.warn({ err }, 'bears_changed listener failed');
  });

  // Not awaited: the API also starts while the database is down.
  void (async () => {
    try {
      await client.connect();
      await client.query(`LISTEN ${BEARS_CHANGED_CHANNEL}`);
    } catch (err) {
      app.log.warn({ err }, 'bears_changed listener could not connect');
    }
  })();

  app.addHook('onClose', async () => {
    await client.end();
  });
  done();
};

export const bearsChangedPlugin = fp(bearsChanged, {
  name: 'bears-changed',
  fastify: '5.x',
  dependencies: ['config', 'bear-cache'],
});
