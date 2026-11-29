-- A data dictionary the chatbot can read: what every table and column means.
--
-- The chatbot answers questions in English by writing SQL against this
-- database. It cannot do that from the schema alone. The schema says
-- opportunities.value_cr is numeric(14,7); it does not say the unit is Crores,
-- that offer_value_inr beside it is in rupees, and that confusing the two is an
-- error of ten million. It says clients.status is text; it does not say the six
-- values it may hold or that PROSPECTIVE_LEAD is not a customer yet. It names
-- opportunities.rep_id; it does not say that the rep a deal is credited to is
-- the client's owner, not that column.
--
-- Two grains, because the two kinds of fact do not fit on one row:
--
--   data_dictionary_tables   one row per table  — what it is for, what one row
--                            means, how to join it, what to watch out for
--   data_dictionary_columns  one row per column — meaning, unit, allowed
--                            values, key/reference, how full it is, whether it
--                            is sensitive
--
-- and a data_dictionary view that joins them, so the bot can pull a column
-- with its table's context in one query.
--
-- Structure (types, keys, defaults, fill rates, observed value lists) is
-- generated from the live schema by scripts/build-dictionary.mjs and is
-- refreshed by re-running it. Prose (purpose, grain, descriptions, gotchas)
-- is hand-written and lives in scripts/dictionary-prose.mjs, in the repo,
-- under review — not typed into the database where the next refresh would
-- overwrite it and git would never see it.

CREATE TABLE IF NOT EXISTS data_dictionary_tables (
  table_name        text PRIMARY KEY,

  -- Which part of the business this belongs to, e.g. 'Sales pipeline'.
  domain            text NOT NULL,

  -- How much attention the bot should give it.
  --   core        — the tables questions are actually about
  --   supporting  — child/detail and reference tables, read through a core one
  --   operational — audit, notifications, settings: the system's own paperwork
  relevance         text NOT NULL DEFAULT 'supporting'
                      CHECK (relevance IN ('core', 'supporting', 'operational')),

  purpose           text,          -- what the table is for, in a sentence or two
  grain             text,          -- what exactly one row represents
  join_hints        text,          -- how to join it, including the non-obvious rules
  gotchas           text,          -- the traps: wrong columns, dead columns, double counting
  typical_questions text[],        -- questions this table can answer, as a user would ask them

  row_count         integer,
  column_count      integer,
  primary_key       text[],
  parent_tables     text[],        -- tables this one points at
  child_tables      text[],        -- tables that point at this one

  -- True once somebody has written the prose. The bot can say "I have no
  -- description for that" instead of inventing one.
  documented        boolean NOT NULL DEFAULT false,
  refreshed_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS data_dictionary_columns (
  table_name        text NOT NULL
                      REFERENCES data_dictionary_tables(table_name) ON DELETE CASCADE,
  column_name       text NOT NULL,
  ordinal           integer NOT NULL,

  data_type         text NOT NULL, -- as a reader needs it: varchar(50), numeric(14,7), timestamptz
  is_nullable       boolean NOT NULL,
  column_default    text,

  description       text,
  -- Where the description came from, so the bot knows how much weight it
  -- carries.
  --   authored    — written for this column by hand
  --   pattern     — written by hand for a family of columns in one table, such
  --                 as the 50 <competitor>_pcp counts. As precise as authored.
  --   convention  — inherited from the naming convention (id, created_at,
  --                 client_id and the like). Correct, but generic.
  --   pg_comment  — an older COMMENT ON already in the database
  description_source text
    CHECK (description_source IN ('authored', 'pattern', 'convention', 'pg_comment')),

  -- The unit, spelled out. 'Crore INR (1 = 10,000,000 INR)', 'INR', 'count of
  -- pumps', 'date (IST)'. Null means the column carries no unit.
  unit              text,
  -- A louder warning for the columns where getting the unit wrong is an error
  -- of orders of magnitude, or where two columns on the same row disagree.
  scale_warning     text,

  allowed_values    text[],
  -- Where that list came from, which tells the bot how much to trust it:
  --   check     — a CHECK constraint; the database enforces it
  --   observed  — the distinct values present today; new ones may appear
  --   reference — the list lives in another table (see references_table)
  values_source     text CHECK (values_source IN ('check', 'observed', 'reference')),

  is_primary_key    boolean NOT NULL DEFAULT false,
  is_unique         boolean NOT NULL DEFAULT false,
  is_indexed        boolean NOT NULL DEFAULT false,
  references_table  text,
  references_column text,
  on_delete         text,

  -- What the bot may do with the value.
  --   none      — safe to show
  --   internal  — real but not for a general answer: money owed, targets, IPs,
  --               file bytes. Use it to filter and aggregate, do not print it.
  --   pii       — a named person's phone, email or address. Never in an answer.
  --   secret    — password hashes and the like. Never read at all.
  sensitivity       text NOT NULL DEFAULT 'none'
                      CHECK (sensitivity IN ('none', 'internal', 'pii', 'secret')),

  -- How populated the column actually is. A column at 0% is a trap: it exists,
  -- so SQL against it succeeds, and the answer is silently empty.
  filled_rows       integer,
  fill_pct          numeric(5,2),

  notes             text,          -- anything else worth knowing

  documented        boolean NOT NULL DEFAULT false,
  refreshed_at      timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (table_name, column_name)
);

CREATE INDEX IF NOT EXISTS idx_dd_columns_table      ON data_dictionary_columns(table_name);
CREATE INDEX IF NOT EXISTS idx_dd_columns_name       ON data_dictionary_columns(column_name);
CREATE INDEX IF NOT EXISTS idx_dd_columns_refs       ON data_dictionary_columns(references_table)
  WHERE references_table IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dd_tables_relevance   ON data_dictionary_tables(relevance);
CREATE INDEX IF NOT EXISTS idx_dd_tables_domain      ON data_dictionary_tables(domain);

-- One row per column, carrying its table's context. What the bot should read
-- when it has a column name and needs to know whether it may use it.
CREATE OR REPLACE VIEW data_dictionary AS
SELECT t.domain,
       t.relevance,
       c.table_name,
       t.purpose      AS table_purpose,
       t.grain        AS table_grain,
       t.join_hints   AS table_join_hints,
       t.gotchas      AS table_gotchas,
       t.row_count    AS table_rows,
       c.column_name,
       c.ordinal,
       c.data_type,
       c.is_nullable,
       c.description,
       c.description_source,
       c.unit,
       c.scale_warning,
       c.allowed_values,
       c.values_source,
       c.is_primary_key,
       (c.references_table IS NOT NULL) AS is_foreign_key,
       c.references_table,
       c.references_column,
       c.sensitivity,
       c.fill_pct,
       c.notes,
       c.documented   AS column_documented,
       t.documented   AS table_documented
  FROM data_dictionary_columns c
  JOIN data_dictionary_tables  t USING (table_name);

COMMENT ON TABLE data_dictionary_tables IS
  'Chatbot data dictionary, table grain: what each table is for and how to join it. Generated by scripts/build-dictionary.mjs from scripts/dictionary-prose.mjs plus the live schema.';
COMMENT ON TABLE data_dictionary_columns IS
  'Chatbot data dictionary, column grain: meaning, unit, allowed values, references and sensitivity of every column.';
COMMENT ON VIEW data_dictionary IS
  'Every documented column with its table context. The one relation a chatbot needs to read.';
