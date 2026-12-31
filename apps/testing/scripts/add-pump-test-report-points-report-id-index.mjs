// Additive migration: an index on pump_test_report_points.report_id. Every report detail, report list,
// Report Compilation, VE & ME Performance and dedup check reads a report's test points by report_id
// (WHERE report_id = ... / IN (...) / GROUP BY report_id), and until now each of those scanned the
// whole points table. Only adds the index; no row changes.
//
// Built CONCURRENTLY so saving reports isn't blocked while it builds (which is why there's no
// transaction: Postgres doesn't allow CREATE INDEX CONCURRENTLY inside one). If a concurrent build is
// interrupted it leaves an INVALID index behind; this script drops that and builds again.
import { Pool } from "pg";

const sslmode = process.env.DB_SSLMODE ?? "require";
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: sslmode === "disable" ? false : { rejectUnauthorized: false },
});

const INDEX = "pump_test_report_points_report_id_idx";

const client = await pool.connect();
try {
  const invalid = await client.query(
    `SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1 AND NOT i.indisvalid`,
    [INDEX]
  );
  if (invalid.rowCount) {
    await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX}`);
    console.log("Dropped an unfinished earlier build of", INDEX);
  }
  const sql = `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${INDEX} ON pump_test_report_points (report_id)`;
  await client.query(sql);
  const { rows } = await client.query(
    `SELECT i.indisvalid AS valid, pg_get_indexdef(i.indexrelid) AS def
       FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1`,
    [INDEX]
  );
  if (rows.length !== 1 || !rows[0].valid) throw new Error("Verification failed: " + JSON.stringify(rows));
  console.log("OK:", rows[0].def);
} catch (e) {
  console.error("Failed:", e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
