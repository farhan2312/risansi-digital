ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_part_items_array;
ALTER TABLE order_items DROP COLUMN IF EXISTS part_items;
