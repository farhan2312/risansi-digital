-- A pump lot's alignment, Assembly's, once the lot is assembled: needed or not
-- (final_alignment, Yes / No), the day it is planned and the day it was done.
-- Idempotent and additive.
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS alignment_plan_date DATE;
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS alignment_date DATE;
