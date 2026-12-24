-- Packing's 24-hour TAT: a pump lot is packed within 1 working day (Sunday
-- not counted) of its alignment. Packed later, Packing says why (Others
-- with remarks), on every EC's row of the lot. Additive.
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS packing_tat_reason TEXT;
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS packing_tat_remarks TEXT;
