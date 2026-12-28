-- Back to 0071: the To Be Dispatch Date on the SO only.
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS final_dispatch_target_date;
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS final_dispatch_target_by;
ALTER TABLE order_dispatch_date_history DROP COLUMN IF EXISTS lot_no;
