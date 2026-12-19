// Additive migration: which pump of a requisition a test report is for.
//
// A requisition with Test Qty 3 gets three reports per format -- Pump 1,
// Pump 2, Pump 3 -- each filled from its own tab on the report form. Every
// report that already exists was the one and only report for its requisition,
// so it is backfilled to pump 1. Reports with no requisition stay null.
//
// Run before deploying the code that reads the column:
//   npx dotenv -e .env.local -- node scripts/add-pump-test-reports-pump-no-column.mjs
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

const client = await pool.connect();
try {
  await client.query(`ALTER TABLE pump_test_reports ADD COLUMN IF NOT EXISTS pump_no integer`);
  console.log("OK: added pump_no column");

  const result = await client.query(
    `UPDATE pump_test_reports SET pump_no = 1 WHERE pump_no IS NULL AND requisition_id IS NOT NULL`
  );
  console.log(`OK: backfilled ${result.rowCount} existing report(s) to pump 1`);
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
