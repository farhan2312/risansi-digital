import 'server-only';
import { Pool } from 'pg';

/**
 * A third pool, onto `Pump_Selector_and_testing` — the selection portal's
 * database, where quotations are raised.
 *
 * WHY A SECOND DATABASE AND NOT A JOIN
 *
 * Same reasoning as db-ec.ts: a different database on the same server, and
 * Postgres cannot join across databases without postgres_fdw or dblink. So the
 * question is asked in two halves — which client may this reader see (here, in
 * `risansi`), and what quotations exist for that client's code (there). The key
 * holds up: 494 of the 501 quotations that carry a client code match
 * `clients.code`.
 *
 * READ ONLY, AT THE SERVER
 *
 * `default_transaction_read_only` is a startup option, so every connection this
 * app opens to that database refuses to write before any SQL is sent. The sales
 * portal has no business changing a quotation — it reads one and copies what it
 * says. This is the version of that rule that survives somebody adding an
 * INSERT to this file in two years' time without reading the comment.
 *
 * SMALL ON PURPOSE
 *
 * Four portals share this server's connections. `max: 3`, matching db-ec.ts,
 * against the sales pool's 8.
 *
 * BUILT ON FIRST USE, NEVER AT IMPORT
 *
 * `next build` imports every route to collect page data, and a build that needs
 * database credentials cannot run in CI or on a laptop.
 */

declare global {
  var _selectPool: Pool | undefined;
}

/**
 * A missing variable throws rather than defaulting to the sales database.
 *
 * Falling back would be worse here than anywhere: `Pump_Selector_and_testing`
 * and `risansi` both have a `users` table and both have `projects`-shaped
 * ideas of a client, so the queries would return rows rather than erroring —
 * the wrong quotations, confidently.
 */
function create(): Pool {
  const database = process.env.SELECT_DB_NAME;
  if (!database) {
    throw new Error('SELECT_DB_NAME is not set — the selection portal database cannot be reached.');
  }
  const pool = new Pool({
    host:     process.env.DB_HOST,
    port:     Number(process.env.DB_PORT) || 5432,
    database,
    user:     process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl:      { rejectUnauthorized: process.env.DB_SSL_INSECURE !== '1' },
    options:  '-c default_transaction_read_only=on',
    max:                     3,
    // 45 seconds, matching db-risansi.ts and db-ec.ts — see the note there,
    // written on the day this server ran out of connections.
    idleTimeoutMillis:       45_000,
    connectionTimeoutMillis: 10_000,
  });
  // An idle client that dies takes the process with it otherwise.
  pool.on('error', err => {
    console.error('Idle Pump_Selector_and_testing client error (the connection is recycled):', err.message);
  });
  return pool;
}

/** The pool, built the first time somebody asks a question of it. */
export function selectPool(): Pool {
  return (global._selectPool ??= create());
}
