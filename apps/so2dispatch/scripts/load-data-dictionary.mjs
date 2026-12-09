// Loads the SO2 data dictionary (db/data-dictionary.json) into
// so2_data_dictionary_tables and so2_data_dictionary_columns, for the AI
// assistant to read. It creates the tables if they are missing, from
// migrations/so2dispatch/0053_data_dictionary.sql only, so `npm run db:migrate`
// (which re-applies all of schema.sql) is not needed for this.
//
// Usage:  npm run db:dictionary             load the rows and count how full each column is
//         npm run db:dictionary -- --no-counts   load the rows only
//
// It WRITES ONLY to the two dictionary tables. Every other table is only
// read, in a separate READ ONLY transaction, to count its rows and how many
// rows fill each column (row_count, filled_rows, fill_pct). Re-running is
// safe: rows are replaced, and dictionary rows for tables or columns that are
// no longer in the JSON are removed from the dictionary (never from the
// database itself).
//
// db/data-dictionary.json is generated from the schema and the hand-written
// prose by the dictionary generator; edit the prose there, not the JSON.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Load .env.local (then .env) so DATABASE_URL is available, as migrate.mjs does.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(join(root, file), "utf8").split("\n")) {
      const match = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/);
      if (!match || line.trim().startsWith("#")) continue;
      const key = match[1];
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch {
    // file not present — ignore
  }
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env.local and fill in your Azure PostgreSQL credentials.");
  process.exit(1);
}

const COUNTS = !process.argv.includes("--no-counts");
const { tables, columns } = JSON.parse(readFileSync(join(root, "db", "data-dictionary.json"), "utf8"));

// The only two tables this script writes to.
const T_TABLES = "so2_data_dictionary_tables";
const T_COLUMNS = "so2_data_dictionary_columns";

const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: true } });
const q = (name) => client.escapeIdentifier(name);

// Parameter types that are not text, so nothing depends on inference.
const CASTS = {
  typical_questions: "text[]", primary_key: "text[]", parent_tables: "text[]",
  child_tables: "text[]", allowed_values: "text[]",
  row_count: "integer", column_count: "integer", ordinal: "integer", filled_rows: "integer",
  fill_pct: "numeric", documented: "boolean", is_nullable: "boolean",
  is_primary_key: "boolean", is_unique: "boolean", is_indexed: "boolean",
};

// INSERT … VALUES ($1,…),(…) for a batch of rows, in the order of `fields`.
function valuesFor(rows, fields) {
  const params = [];
  const tuples = rows.map((row) => {
    const slots = fields.map((f) => {
      params.push(row[f] ?? null);
      return `$${params.length}::${CASTS[f] ?? "text"}`;
    });
    return `(${slots.join(", ")}, now())`;
  });
  return { sql: tuples.join(",\n"), params };
}

function* batches(rows, size) {
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}

try {
  await client.connect();

  // ── 1. Read only: what exists, and how full it is ──────────────────────────
  const live = new Map(); // table -> Set(columns) in the database
  const counts = new Map(); // table -> { rows, filled: Map(column -> n) }
  await client.query("BEGIN READ ONLY");
  await client.query("SET LOCAL statement_timeout = '120s'");
  const { rows: liveCols } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [tables.map((t) => t.table_name)]
  );
  for (const r of liveCols) {
    if (!live.has(r.table_name)) live.set(r.table_name, new Set());
    live.get(r.table_name).add(r.column_name);
  }
  if (COUNTS) {
    for (const t of tables) {
      const cols = [...(live.get(t.table_name) ?? [])];
      if (!cols.length) continue;
      const select = ["count(*)::int AS __rows", ...cols.map((c, i) => `count(${q(c)})::int AS c${i}`)];
      const { rows } = await client.query(`SELECT ${select.join(", ")} FROM public.${q(t.table_name)}`);
      const filled = new Map(cols.map((c, i) => [c, rows[0][`c${i}`]]));
      counts.set(t.table_name, { rows: rows[0].__rows, filled });
    }
  }
  await client.query("ROLLBACK");

  const missingTables = tables.filter((t) => !live.has(t.table_name)).map((t) => t.table_name);
  const missingColumns = columns
    .filter((c) => live.has(c.table_name) && !live.get(c.table_name).has(c.column_name))
    .map((c) => `${c.table_name}.${c.column_name}`);

  // ── 2. Write: the two dictionary tables, nothing else ──────────────────────
  await client.query("BEGIN");
  // Create them if missing, from migration 0053 alone (not the whole
  // schema.sql, which also backfills live tables). Refuse it if any
  // statement is anything but a CREATE of a so2_ dictionary object.
  const ddl = readFileSync(join(root, "..", "..", "migrations", "so2dispatch", "0053_data_dictionary.sql"), "utf8");
  const statements = ddl.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
  const onlyCreates = statements.every((s) =>
    /^CREATE\s+(TABLE\s+IF\s+NOT\s+EXISTS\s+so2_|INDEX\s+IF\s+NOT\s+EXISTS\s+idx_so2_\w+\s+ON\s+so2_|OR\s+REPLACE\s+VIEW\s+so2_)/i.test(s)
  );
  if (!onlyCreates) {
    throw new Error("0053_data_dictionary.sql holds more than CREATE statements for so2_ objects; not running it.");
  }
  await client.query(ddl);

  const tableRows = tables.map((t) => ({ ...t, row_count: counts.get(t.table_name)?.rows ?? null }));
  const tableFields = [
    "table_name", "domain", "relevance", "purpose", "grain", "join_hints", "gotchas",
    "typical_questions", "row_count", "column_count", "primary_key", "parent_tables",
    "child_tables", "documented",
  ];
  const keepCount = (col) => (COUNTS ? `EXCLUDED.${col}` : `${T_TABLES}.${col}`);
  for (const batch of batches(tableRows, 100)) {
    const { sql, params } = valuesFor(batch, tableFields);
    await client.query(
      `INSERT INTO ${T_TABLES} (${tableFields.join(", ")}, refreshed_at)
       VALUES ${sql}
       ON CONFLICT (table_name) DO UPDATE SET
         ${tableFields.filter((f) => f !== "table_name" && f !== "row_count").map((f) => `${f} = EXCLUDED.${f}`).join(",\n         ")},
         row_count = ${keepCount("row_count")},
         refreshed_at = now()`,
      params
    );
  }

  const columnRows = columns.map((c) => {
    const n = counts.get(c.table_name);
    const filled = n?.filled.get(c.column_name);
    return {
      ...c,
      filled_rows: filled ?? null,
      fill_pct: filled == null || !n.rows ? null : Math.round((filled * 10000) / n.rows) / 100,
    };
  });
  const columnFields = [
    "table_name", "column_name", "ordinal", "data_type", "is_nullable", "column_default",
    "description", "description_source", "unit", "scale_warning", "allowed_values",
    "values_source", "is_primary_key", "is_unique", "is_indexed", "references_table",
    "references_column", "on_delete", "sensitivity", "filled_rows", "fill_pct", "notes",
    "documented",
  ];
  const keepCol = (col) => (COUNTS ? `EXCLUDED.${col}` : `${T_COLUMNS}.${col}`);
  for (const batch of batches(columnRows, 200)) {
    const { sql, params } = valuesFor(batch, columnFields);
    await client.query(
      `INSERT INTO ${T_COLUMNS} (${columnFields.join(", ")}, refreshed_at)
       VALUES ${sql}
       ON CONFLICT (table_name, column_name) DO UPDATE SET
         ${columnFields
           .filter((f) => !["table_name", "column_name", "filled_rows", "fill_pct"].includes(f))
           .map((f) => `${f} = EXCLUDED.${f}`)
           .join(",\n         ")},
         filled_rows = ${keepCol("filled_rows")},
         fill_pct = ${keepCol("fill_pct")},
         refreshed_at = now()`,
      params
    );
  }

  // Dictionary rows for tables and columns no longer documented. Only the
  // dictionary's own rows: the real tables are not touched.
  const { rowCount: goneColumns } = await client.query(
    `DELETE FROM ${T_COLUMNS} d
      WHERE NOT EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[]) AS k(t, c)
                         WHERE k.t = d.table_name AND k.c = d.column_name)`,
    [columns.map((c) => c.table_name), columns.map((c) => c.column_name)]
  );
  const { rowCount: goneTables } = await client.query(
    `DELETE FROM ${T_TABLES} d WHERE NOT (d.table_name = ANY($1::text[]))`,
    [tables.map((t) => t.table_name)]
  );
  await client.query("COMMIT");

  console.log(`✔ Dictionary loaded: ${tables.length} tables, ${columns.length} columns.`);
  console.log(COUNTS ? `  Row counts and fill rates read for ${counts.size} tables.` : "  Row counts and fill rates left as they were (--no-counts).");
  if (goneTables || goneColumns) console.log(`  Removed from the dictionary: ${goneTables} tables, ${goneColumns} columns no longer documented.`);
  if (missingTables.length) console.log(`  ! Documented but not in this database: ${missingTables.join(", ")}`);
  if (missingColumns.length) console.log(`  ! Documented columns not in this database: ${missingColumns.join(", ")}`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("✖ Loading the dictionary failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
