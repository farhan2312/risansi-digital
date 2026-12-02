-- A pump EC's flange standard, Planning's to give (Planning's Pump view, on the
-- EC's row). Idempotent and additive.
ALTER TABLE order_planning ADD COLUMN IF NOT EXISTS flange_std TEXT;
