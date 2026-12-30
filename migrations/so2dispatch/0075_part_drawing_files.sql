-- Part drawing PDFs uploaded to the portal by Drawing (up to 2 MB each), in
-- place of a SharePoint link: new parts have files only; a part that already
-- has a link keeps it. A deleted file keeps its row (name, who, when) with its
-- contents cleared. link_updates: Drawing's "Updated in SharePoint" notes on a
-- part that keeps its link. Additive.
CREATE TABLE IF NOT EXISTS order_part_drawing_files (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    part_id          UUID        NOT NULL REFERENCES order_part_drawings(id) ON DELETE CASCADE,
    item_id          UUID        NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
    file_name        TEXT        NOT NULL,
    mime_type        TEXT        NOT NULL DEFAULT 'application/pdf',
    file_size        INTEGER     NOT NULL CHECK (file_size > 0 AND file_size <= 2097152),
    file_data        BYTEA,
    uploaded_by      UUID        REFERENCES users(id) ON DELETE SET NULL,
    uploaded_by_name TEXT,
    uploaded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at       TIMESTAMPTZ,
    deleted_by_name  TEXT,
    CONSTRAINT order_part_drawing_files_data_check CHECK ((deleted_at IS NULL) = (file_data IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS order_part_drawing_files_part_idx ON order_part_drawing_files(part_id, uploaded_at);
CREATE INDEX IF NOT EXISTS order_part_drawing_files_item_idx ON order_part_drawing_files(item_id);
COMMENT ON TABLE order_part_drawing_files IS 'Part drawing PDFs uploaded by Drawing (2 MB each); a deleted one keeps its row with file_data cleared';
ALTER TABLE order_part_drawings ADD COLUMN IF NOT EXISTS link_updates JSONB DEFAULT '[]'::jsonb;
COMMENT ON COLUMN order_part_drawings.link_updates IS 'Drawing''s "Updated in SharePoint" notes on a part that keeps its link: [{at, by, remark}], oldest first';
