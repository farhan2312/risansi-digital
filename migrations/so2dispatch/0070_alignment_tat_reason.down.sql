-- Back to 0069: no Alignment TAT reason.
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS alignment_tat_reason;
ALTER TABLE order_ready_lots DROP COLUMN IF EXISTS alignment_tat_remarks;
