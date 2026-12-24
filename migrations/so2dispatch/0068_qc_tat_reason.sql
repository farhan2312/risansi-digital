-- Quality's 24-hour TAT: a pump lot's documents are all in within 1 working
-- day (Sunday not counted) of the day it was ready (aligned, or assembled
-- where it needed no alignment). In later, Quality says why (Others with
-- remarks), on the lot. Additive.
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS qc_tat_reason TEXT;
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS qc_tat_remarks TEXT;
