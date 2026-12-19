ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_packing_items_array;
ALTER TABLE order_items DROP COLUMN IF EXISTS packing_items;
