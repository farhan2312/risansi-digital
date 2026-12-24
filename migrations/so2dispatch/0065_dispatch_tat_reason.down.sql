-- Back to 0064: no Dispatch TAT reason.
ALTER TABLE order_invoices DROP COLUMN IF EXISTS dispatch_tat_remarks;
ALTER TABLE order_invoices DROP COLUMN IF EXISTS dispatch_tat_reason;
