/**
 * Postgres connection, ported from azure-functions/shared/database.py — same
 * pattern as sales-portal-next/src/lib/db/index.ts, on the same DB_* env vars.
 *
 * The pool and Drizzle instance are created lazily on first query (via a Proxy)
 * rather than at module load, so `next build` importing every route module
 * doesn't fail when DB creds aren't present in the build environment.
 */
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "./schema";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const globalForDb = globalThis as unknown as {
  __testingPool?: Pool;
  __testingDb?: NodePgDatabase<typeof schema>;
};

function createPool(): Pool {
  const sslmode = process.env.DB_SSLMODE ?? "require";
  const pool = new Pool({
    host: required("DB_HOST"),
    port: Number(process.env.DB_PORT ?? 5432),
    database: required("DB_NAME"),
    user: required("DB_USER"),
    password: required("DB_PASSWORD"),
    ssl: sslmode === "disable" ? false : { rejectUnauthorized: false },
    // Each new connection to Azure costs a TLS handshake (most of a second on a cold start), so idle
    // ones are kept for a minute rather than pg's default 10 s -- long enough to outlive the layout's
    // 30-second notification polls instead of reconnecting for every one.
    idleTimeoutMillis: 60_000,
    // Wait at most 10 s for a free connection or a new one, then fail with an error, instead of pg's
    // default of waiting forever.
    connectionTimeoutMillis: 10_000,
    // TCP keepalive, so a connection silently dropped by the network while the function sat frozen
    // is noticed rather than hung on.
    keepAlive: true,
    // pg's default of 10 is kept: the Dashboard and Audit overview fire 15-17 queries at once.
    max: 10,
  });
  // An idle connection that the server or network closes emits 'error' on the pool; without a listener
  // that error would crash the whole server instance. The pool already drops the broken connection.
  pool.on("error", (err) => {
    console.error("Postgres pool: idle connection error", err.message);
  });
  return pool;
}

function initDb(): NodePgDatabase<typeof schema> {
  if (globalForDb.__testingDb) return globalForDb.__testingDb;
  const pool = globalForDb.__testingPool ?? createPool();
  const instance = drizzle(pool, { schema });
  globalForDb.__testingPool = pool;
  globalForDb.__testingDb = instance;
  return instance;
}

export const db: NodePgDatabase<typeof schema> = new Proxy(
  {} as NodePgDatabase<typeof schema>,
  {
    get(_target, prop, receiver) {
      const real = initDb() as unknown as Record<string | symbol, unknown>;
      const value = Reflect.get(real, prop, receiver);
      return typeof value === "function" ? value.bind(real) : value;
    },
  },
);

export { schema };
