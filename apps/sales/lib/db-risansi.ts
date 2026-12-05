import { Pool } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var _risansiPool: Pool | undefined;
}

const risansiPool: Pool =
  global._risansiPool ??
  new Pool({
    host:     process.env.DB_HOST,
    port:     Number(process.env.DB_PORT) || 5432,
    database: process.env.RISANSI_DB_NAME,
    user:     process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    // Verify the server certificate. Azure Postgres chains to a publicly-trusted
    // root, so Node's default trust store validates it with no custom CA — tested
    // live before flipping this. Previously `rejectUnauthorized: false` accepted
    // ANY certificate, leaving the connection open to a man-in-the-middle on the
    // path to the DB. The DB_SSL_INSECURE=1 escape hatch exists only for a local
    // proxy with a self-signed cert; never set it in production.
    ssl:      { rejectUnauthorized: process.env.DB_SSL_INSECURE !== '1' },
    // ── Why these two numbers ───────────────────────────────────
    //
    // Measured 5 Dec 2026, when the server ran out of connections and the
    // assistant's agent was refused one:
    //
    //     max_connections 429, less 10 superuser and 5 reserved
    //       = 414 for ordinary roles
    //     in use by ordinary roles: 414
    //
    // All of it ours. cosmos_admin held 403 of those across the five portals,
    // and this pool is the largest single contributor.
    //
    // They were not leaked. Only 8 had been idle longer than fifteen minutes;
    // 298 were under five. They were live pool connections held warm on
    // purpose by a five-minute idle timeout, across however many serverless
    // instances Vercel had awake. Nothing to cull, so the fix is to hold
    // fewer, for less time.
    //
    // The cost of holding them for less time, measured against this database:
    // a fresh connect is 114ms, a query on an open connection is 12ms. So a
    // reconnect is ~114ms, once, on the first query after an idle gap, and
    // paid in parallel across a page's connections rather than per query. At
    // 45 seconds an active user never meets it — their next page load is well
    // inside the window — while an instance Vercel has left warm releases its
    // connections in under a minute instead of holding them for five.
    //
    // max is a ceiling rather than an allocation, so lowering it from 15 does
    // not by itself free anything — it caps how far one instance can go when a
    // page fires a wave of parallel queries. Eight still runs the dashboard's
    // six in one wave.
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis:       45_000,
    max:                     8,
  });

if (process.env.NODE_ENV !== 'production') {
  global._risansiPool = risansiPool;
}

export default risansiPool;
