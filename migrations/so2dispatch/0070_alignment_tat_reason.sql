-- Alignment's TAT: a pump lot is aligned by its SO's To Be Dispatch Date
-- less 1 working day (Sunday not counted). Aligned later, Assembly says why
-- (Others with remarks), on every EC's row of the lot. Additive.
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS alignment_tat_reason TEXT;
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS alignment_tat_remarks TEXT;
