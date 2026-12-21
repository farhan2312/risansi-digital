-- A Spare EC's part details (Spare Add-On, after its own fields): a list of
-- {item_code, description, uom, req_qty, remarks}, kept on the EC row. Empty
-- when none, and always on a pump EC. Additive; the down drops the column.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS part_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_part_items_array;
ALTER TABLE order_items ADD  CONSTRAINT order_items_part_items_array
    CHECK (jsonb_typeof(part_items) = 'array');
