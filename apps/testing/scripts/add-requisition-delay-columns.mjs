// Additive migration: Reason for Delay on test_requisitions, set in the All Requisitions table -- the
// reason (one of DELAY_REASONS in src/types/testing.ts), remarks, and who set them (a name) and when.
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
  for (const sql of [
    `ALTER TABLE test_requisitions ADD COLUMN IF NOT EXISTS delay_reason varchar(100)`,
    `ALTER TABLE test_requisitions ADD COLUMN IF NOT EXISTS delay_remarks text`,
    `ALTER TABLE test_requisitions ADD COLUMN IF NOT EXISTS delay_by varchar(100)`,
    `ALTER TABLE test_requisitions ADD COLUMN IF NOT EXISTS delay_at timestamptz`,
  ]) {
    await client.query(sql);
    console.log("OK:", sql);
  }
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
