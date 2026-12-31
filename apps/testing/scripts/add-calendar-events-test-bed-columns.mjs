// Additive migration: test_bed and end_date on calendar_events -- which test bed a test runs on
// ("Bed 1" / "Bed 2" / "Bed 3", TEST_BEDS in src/types/testing.ts) and the day it ends, so a test can run
// past midnight or over several days. The API requires both (with start/end times) on every new event;
// in the DB they are nullable with no default, so every existing row stays exactly as it is (an older
// event's null end_date means it ends on its event_date).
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

const STATEMENTS = [
  `ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS test_bed varchar(20)`,
  `ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS end_date date`,
];

const client = await pool.connect();
try {
  await client.query("BEGIN");
  for (const sql of STATEMENTS) await client.query(sql);
  const { rows } = await client.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'calendar_events' AND column_name IN ('test_bed', 'end_date') ORDER BY column_name`
  );
  const byName = Object.fromEntries(rows.map((r) => [r.column_name, r]));
  if (
    byName.test_bed?.data_type !== "character varying" ||
    byName.test_bed?.is_nullable !== "YES" ||
    byName.end_date?.data_type !== "date" ||
    byName.end_date?.is_nullable !== "YES"
  ) {
    throw new Error("Verification failed: " + JSON.stringify(rows));
  }
  await client.query("COMMIT");
  for (const sql of STATEMENTS) console.log("OK:", sql);
} catch (e) {
  await client.query("ROLLBACK");
  console.error("Rolled back:", e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
