-- An EC's shortage remarks: one for the EC, Planning's (the Parts picker),
-- read on the Shortage report — not one per part (order_part_shortages.remarks,
-- added just before, is no longer written). Idempotent and additive.
ALTER TABLE order_planning ADD COLUMN IF NOT EXISTS shortage_remarks TEXT;
