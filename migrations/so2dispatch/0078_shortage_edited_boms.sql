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
