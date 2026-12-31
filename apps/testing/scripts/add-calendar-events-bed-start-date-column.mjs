// Additive migration: bed_start_date on calendar_events -- the day a test's bed booking starts, kept
// separate from the event's own Date (event_date, the day it sits on in the calendar). Nullable, no
// default. Any event that already has a test bed booking (saved while event_date doubled as the booking's
// start date) gets bed_start_date = event_date, so its booking stays exactly where it was. No other row
// changes.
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
  await client.query("BEGIN");
  const alter = `ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS bed_start_date date`;
  await client.query(alter);
  const { rows } = await client.query(
    `SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'calendar_events' AND column_name = 'bed_start_date'`
  );
  if (rows.length !== 1 || rows[0].data_type !== "date" || rows[0].is_nullable !== "YES") {
    throw new Error("Verification failed: " + JSON.stringify(rows));
  }
  const backfill = await client.query(
    `UPDATE calendar_events SET bed_start_date = event_date WHERE test_bed IS NOT NULL AND bed_start_date IS NULL`
  );
  await client.query("COMMIT");
  console.log("OK:", alter);
  console.log(`Bookings given their start date: ${backfill.rowCount}`);
} catch (e) {
  await client.query("ROLLBACK");
  console.error("Rolled back:", e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
