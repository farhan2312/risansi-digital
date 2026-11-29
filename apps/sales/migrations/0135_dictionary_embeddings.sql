-- Semantic search over the data dictionary.
--
-- Retrieval by name only works when the bot already knows roughly where to
-- look. Asked "what do we call money owed to us", a name search for "owed"
-- finds nothing: the column is clients.total_outstanding. An embedding of each
-- dictionary entry fixes that — the question and the entry land near each other
-- in vector space whether or not they share a word.
--
-- REQUIRES pgvector. This server is Azure Database for PostgreSQL Flexible
-- Server, where an extension has to be allow-listed before it can be created,
-- so CREATE EXTENSION fails on a fresh server with a message that does not say
-- what to do about it. The DO block below replaces it with one that does.
--
--   Azure portal → the flexible server → Settings → Server parameters →
--   azure.extensions → tick `vector` → Save.
--
-- or:
--
--   az postgres flexible-server parameter set -g <rg> -s <server> \
--      --name azure.extensions --value vector
--
-- azure.extensions is a sighup parameter, so no restart is needed, and on this
-- server its value is empty — nothing to preserve when setting it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    BEGIN
      CREATE EXTENSION vector;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION
        'pgvector is not installed and could not be created (%). Allow-list it first: Azure portal → the flexible server → Settings → Server parameters → azure.extensions → tick "vector" → Save. No restart is needed. Then run this migration again.',
        SQLERRM;
    END;
  END IF;
END $$;

-- Why 1024.
--
-- pgvector fixes the width at the column, so the number has to outlive the
-- choice of embedding model. 1024 is the native output of Voyage's current
-- models, and OpenAI's text-embedding-3-* and Google's embedding models all
-- accept an output-dimension parameter and can be asked for 1024. So this is
-- not a commitment to one vendor — scripts/embed-dictionary.mjs checks the
-- width of what comes back and refuses to write a vector of the wrong size
-- rather than letting a model mismatch in quietly.
--
-- Changing it later means ALTER TABLE ... ALTER COLUMN embedding TYPE
-- vector(N), which discards every stored vector, so re-embed afterwards.

ALTER TABLE data_dictionary_tables
  -- The exact text that was embedded. Kept for three reasons: the bot can show
  -- what matched, the embedding script re-embeds only rows whose text has
  -- actually changed, and a vector with no record of its input cannot be
  -- debugged at all.
  ADD COLUMN IF NOT EXISTS embed_text      text,
  ADD COLUMN IF NOT EXISTS embedding       vector(1024),
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS embedded_at     timestamptz;

ALTER TABLE data_dictionary_columns
  ADD COLUMN IF NOT EXISTS embed_text      text,
  ADD COLUMN IF NOT EXISTS embedding       vector(1024),
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS embedded_at     timestamptz;

-- One place to search, so the bot does not have to know whether its answer is
-- a table fact or a column fact before it looks.
--
--   SELECT kind, table_name, column_name, content
--     FROM data_dictionary_search
--    WHERE embedding IS NOT NULL
--    ORDER BY embedding <=> $1          -- cosine distance to the question
--    LIMIT 10;
--
-- Deliberately NO vector index. There are about 1,100 rows here; a sequential
-- scan over 1,100 vectors is a few milliseconds, while an HNSW index would add
-- a build on every refresh and could return approximate neighbours for a
-- lookup that should be exact. If the dictionary ever passes ~50,000 rows:
--
--   CREATE INDEX ON data_dictionary_columns
--     USING hnsw (embedding vector_cosine_ops);
CREATE OR REPLACE VIEW data_dictionary_search AS
SELECT 'table'::text AS kind,
       t.table_name,
       NULL::text    AS column_name,
       t.domain,
       t.relevance,
       NULL::text    AS sensitivity,
       t.embed_text  AS content,
       t.embedding,
       t.embedding_model,
       t.embedded_at
  FROM data_dictionary_tables t
UNION ALL
SELECT 'column'::text AS kind,
       c.table_name,
       c.column_name,
       t.domain,
       t.relevance,
       c.sensitivity,
       c.embed_text   AS content,
       c.embedding,
       c.embedding_model,
       c.embedded_at
  FROM data_dictionary_columns c
  JOIN data_dictionary_tables  t USING (table_name);

COMMENT ON VIEW data_dictionary_search IS
  'Table and column dictionary entries in one searchable relation. ORDER BY embedding <=> :question_vector to find the entries nearest a question.';
COMMENT ON COLUMN data_dictionary_columns.embed_text IS
  'The exact text embedded into embedding. Changing it is what marks a row for re-embedding.';
COMMENT ON COLUMN data_dictionary_columns.embedding IS
  '1024-dimension embedding of embed_text. Compare with the cosine operator <=>.';
