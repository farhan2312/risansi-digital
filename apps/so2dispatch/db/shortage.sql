-- Shortage planning (temporary module): its schema, apart from db/schema.sql.
-- The same as migrations/so2dispatch/0077_shortage_module.sql; removing the
-- module is migrations/so2dispatch/0077_shortage_module.down.sql.

-- Shortage planning: a temporary module, kept apart from SO2Dispatch so it can
-- be taken out whole. Everything is in its own schema, `shortage`:
--   * nothing here refers to a public table (no foreign keys, views or
--     triggers on them), and no public table refers here;
--   * SO and EC details are read live by apps/so2dispatch/lib/shortage/orders.ts,
--     which only SELECTs;
--   * an EC (order_items.id) or a user (users.id) is kept as a plain UUID.
-- Removing it: 0077_shortage_module.down.sql (DROP SCHEMA shortage CASCADE).
-- Additive.
CREATE SCHEMA IF NOT EXISTS shortage;

-- Each daily file from ERP: the BOM master or the current stock. Received in
-- chunks (upload_chunks), then read; the newest ready one of each kind is the
-- one in use. facts: what the file held (models, lines, items, rows skipped).
CREATE TABLE IF NOT EXISTS shortage.uploads (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    kind             TEXT        NOT NULL CHECK (kind IN ('bom', 'stock')),
    file_name        TEXT        NOT NULL,
    file_size        INTEGER     NOT NULL CHECK (file_size > 0 AND file_size <= 31457280),
    chunk_count      INTEGER     NOT NULL CHECK (chunk_count BETWEEN 1 AND 16),
    status           TEXT        NOT NULL DEFAULT 'receiving' CHECK (status IN ('receiving', 'ready')),
    as_on            DATE,
    facts            JSONB       NOT NULL DEFAULT '{}'::jsonb,
    uploaded_by      UUID,
    uploaded_by_name TEXT,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ready_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS uploads_ready_idx ON shortage.uploads (kind, ready_at DESC) WHERE status = 'ready';

-- A file's bytes while it arrives; cleared once it is read.
CREATE TABLE IF NOT EXISTS shortage.upload_chunks (
    upload_id UUID    NOT NULL REFERENCES shortage.uploads(id) ON DELETE CASCADE,
    n         INTEGER NOT NULL CHECK (n >= 0),
    data      BYTEA   NOT NULL,
    PRIMARY KEY (upload_id, n)
);

-- The BOM master: per model (product), its parts and how many per pump.
-- *_key: the code in capitals without spaces, as the codes are matched.
CREATE TABLE IF NOT EXISTS shortage.bom_lines (
    upload_id    UUID    NOT NULL REFERENCES shortage.uploads(id) ON DELETE CASCADE,
    product_key  TEXT    NOT NULL,
    product_code TEXT    NOT NULL,
    part_key     TEXT    NOT NULL,
    part_code    TEXT    NOT NULL,
    part_desc    TEXT    NOT NULL DEFAULT '',
    qty          NUMERIC NOT NULL CHECK (qty > 0),
    PRIMARY KEY (upload_id, product_key, part_key)
);

-- The current stock: per item, what is in store (Semi Finished) and in each
-- process (wip, e.g. {"MACHINING": 4}).
CREATE TABLE IF NOT EXISTS shortage.stock_items (
    upload_id UUID    NOT NULL REFERENCES shortage.uploads(id) ON DELETE CASCADE,
    item_key  TEXT    NOT NULL,
    item_code TEXT    NOT NULL,
    item_desc TEXT    NOT NULL DEFAULT '',
    uom       TEXT    NOT NULL DEFAULT '',
    in_store  NUMERIC NOT NULL DEFAULT 0,
    wip       JSONB   NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (upload_id, item_key)
);

-- Quantities the planner fixed for an EC; the rest of the stock follows FIFO.
CREATE TABLE IF NOT EXISTS shortage.allocations (
    item_key    TEXT        NOT NULL,
    ec_id       UUID        NOT NULL,
    qty         NUMERIC     NOT NULL CHECK (qty >= 0),
    set_by_name TEXT,
    set_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_key, ec_id)
);

-- A model with no BOM of its own, planned with an existing BOM the planner
-- selected. Its own BOM wins once uploaded (the link is then removed).
CREATE TABLE IF NOT EXISTS shortage.bom_links (
    model_key   TEXT        PRIMARY KEY,
    model       TEXT        NOT NULL,
    bom_code    TEXT        NOT NULL,
    set_by_name TEXT,
    set_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON SCHEMA shortage IS 'Shortage planning, a temporary module: drop the schema to remove it. Reads SO2Dispatch, never writes it.';

-- Shortage planning (temporary module): a BOM the planner copied from an
-- existing one and changed, for a model that has no BOM of its own yet.
-- Its parts are only codes of the current BOM master or stock file. The
-- model's own BOM, once uploaded, is used instead and this one is dropped.
-- Only the shortage schema; nothing refers to a public table. Additive.

CREATE TABLE IF NOT EXISTS shortage.edited_boms (
    model_key        TEXT        PRIMARY KEY,
    model            TEXT        NOT NULL,
    from_code        TEXT        NOT NULL,
    set_by_name      TEXT,
    set_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shortage.edited_bom_lines (
    model_key        TEXT        NOT NULL REFERENCES shortage.edited_boms (model_key) ON DELETE CASCADE,
    part_key         TEXT        NOT NULL,
    part_code        TEXT        NOT NULL,
    part_desc        TEXT        NOT NULL DEFAULT '',
    qty              NUMERIC     NOT NULL CHECK (qty > 0),
    PRIMARY KEY (model_key, part_key)
);
