// Additive migration: performance_reviews table -- one row per Performance review recorded on Compare
// Reports (two reports of one pump compared: improved / deteriorated / no change, why, action points, and
// the figures the server worked out). See the comment on performanceReviews in schema.ts.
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
  await client.query(`
    CREATE TABLE IF NOT EXISTS performance_reviews (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      model varchar(100) NOT NULL,
      old_report_id uuid NOT NULL,
      old_report_no varchar(20),
      new_report_id uuid NOT NULL,
      new_report_no varchar(20),
      basis varchar(20) NOT NULL,
      compared_at_head numeric(10, 2),
      figures jsonb,
      outcome varchar(20) NOT NULL,
      reason varchar(100),
      remarks text,
      action_points text,
      recorded_by uuid,
      recorded_by_name varchar(100),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  console.log("OK: performance_reviews table created (or already existed).");

  await client.query(`CREATE INDEX IF NOT EXISTS performance_reviews_created_at_idx ON performance_reviews (created_at DESC)`);
  // Compare Reports and the pump page list a model's reviews, matched the same way as everything else
  // per pump: upper-case, letters and digits only.
  await client.query(
    `CREATE INDEX IF NOT EXISTS performance_reviews_model_key_idx ON performance_reviews (upper(regexp_replace(model, '[^A-Za-z0-9]', '', 'g')))`
  );
  console.log("OK: indexes created (or already existed).");
} finally {
  client.release();
  await pool.end();
}
console.log("Done.");
