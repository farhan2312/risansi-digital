-- Back to 0066: no Packing TAT reason.
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS packing_tat_reason;
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS packing_tat_remarks;
