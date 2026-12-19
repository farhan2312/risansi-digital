-- A pump EC's packing accessories (Pump Add-On, after the name plate): a list
-- of {item_code, description, qty, remarks}, kept on the EC row. Empty when
-- none. Additive; the down drops the column.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS packing_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_packing_items_array;
ALTER TABLE order_items ADD  CONSTRAINT order_items_packing_items_array
    CHECK (jsonb_typeof(packing_items) = 'array');
