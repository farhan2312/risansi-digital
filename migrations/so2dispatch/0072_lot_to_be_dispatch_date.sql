-- Central Visibility's To Be Dispatch Date lot by lot, on the Dispatch Plan:
-- kept on every EC's row of the lot, with who set it. A lot without one reads
-- its SO's (orders.final_dispatch_target_date). Its changes go in the SO's
-- To Be Dispatch Date history, with the lot's number. Additive.
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS final_dispatch_target_date DATE;
ALTER TABLE order_ready_lots ADD COLUMN IF NOT EXISTS final_dispatch_target_by TEXT;
ALTER TABLE order_dispatch_date_history ADD COLUMN IF NOT EXISTS lot_no INT;
