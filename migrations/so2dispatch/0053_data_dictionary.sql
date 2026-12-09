-- SO2 data dictionary: what each table and column means, for the AI
-- assistant to read before it writes SQL. Shaped like the sales portal's
-- (apps/sales/migrations/0134_data_dictionary.sql), without embeddings, and
-- prefixed so2_ so it is never mistaken for the sales portal's dictionary.
-- The rows are loaded by `npm run db:dictionary`, not here: this file is
-- applied on every migrate. Idempotent and additive.

CREATE TABLE IF NOT EXISTS so2_data_dictionary_tables (
  table_name        text PRIMARY KEY,
  domain            text NOT NULL,                    -- part of the business, e.g. 'Dispatch'
  relevance         text NOT NULL DEFAULT 'supporting'
                      CHECK (relevance IN ('core', 'supporting', 'operational')),
  purpose           text,                             -- what the table is for
  grain             text,                             -- what one row is
  join_hints        text,                             -- how to join it
  gotchas           text,                             -- the traps
  typical_questions text[],                           -- questions it answers, as users ask them
  row_count         integer,                          -- filled by db:dictionary
  column_count      integer,
  primary_key       text[],
  parent_tables     text[],
  child_tables      text[],
  documented        boolean NOT NULL DEFAULT false,   -- true once a person has written the prose
  refreshed_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS so2_data_dictionary_columns (
  table_name        text NOT NULL
                      REFERENCES so2_data_dictionary_tables(table_name) ON DELETE CASCADE,
  column_name       text NOT NULL,
  ordinal           integer NOT NULL,
  data_type         text NOT NULL,
  is_nullable       boolean NOT NULL,
  column_default    text,
  description       text,
  description_source text
    CHECK (description_source IN ('authored', 'pattern', 'convention', 'pg_comment', 'schema_comment', 'ui_label')),
  unit              text,                             -- 'INR, without GST', 'date (IST)', 'percent' …
  scale_warning     text,                             -- loud warning where a mix-up is costly
  allowed_values    text[],
  values_source     text CHECK (values_source IN ('check', 'observed', 'reference', 'app')),
  is_primary_key    boolean NOT NULL DEFAULT false,
  is_unique         boolean NOT NULL DEFAULT false,
  is_indexed        boolean NOT NULL DEFAULT false,
  references_table  text,
  references_column text,
  on_delete         text,
  sensitivity       text NOT NULL DEFAULT 'none'
                      CHECK (sensitivity IN ('none', 'internal', 'pii', 'secret')),
  filled_rows       integer,                          -- filled by db:dictionary
  fill_pct          numeric(5,2),                     -- filled by db:dictionary
  notes             text,
  documented        boolean NOT NULL DEFAULT false,
  refreshed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, column_name)
);

CREATE INDEX IF NOT EXISTS idx_so2_dd_columns_name     ON so2_data_dictionary_columns(column_name);
CREATE INDEX IF NOT EXISTS idx_so2_dd_columns_refs     ON so2_data_dictionary_columns(references_table)
  WHERE references_table IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_so2_dd_tables_relevance ON so2_data_dictionary_tables(relevance);
CREATE INDEX IF NOT EXISTS idx_so2_dd_tables_domain    ON so2_data_dictionary_tables(domain);

-- One row per column with its table's context: what the assistant reads.
CREATE OR REPLACE VIEW so2_data_dictionary AS
SELECT t.domain, t.relevance, c.table_name,
       t.purpose AS table_purpose, t.grain AS table_grain,
       t.join_hints AS table_join_hints, t.gotchas AS table_gotchas, t.row_count AS table_rows,
       c.column_name, c.ordinal, c.data_type, c.is_nullable,
       c.description, c.description_source, c.unit, c.scale_warning,
       c.allowed_values, c.values_source, c.is_primary_key,
       (c.references_table IS NOT NULL) AS is_foreign_key, c.references_table, c.references_column,
       c.sensitivity, c.fill_pct, c.notes,
       c.documented AS column_documented, t.documented AS table_documented
  FROM so2_data_dictionary_columns c
  JOIN so2_data_dictionary_tables  t USING (table_name);
