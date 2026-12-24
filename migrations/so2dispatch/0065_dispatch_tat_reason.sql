-- Dispatch's 24-hour TAT: a dispatch goes out within 1 working day (Sunday not
-- counted) of the earliest packed date of the lots it carries (its slips'
-- lots; else the slip date). Sent past it, Dispatch says why: a reason, and
-- remarks when the reason is Others (lib/order-schema.ts DISPATCH_TAT_REASONS).
-- Additive; old rows stay blank.
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS dispatch_tat_reason  TEXT;
ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS dispatch_tat_remarks TEXT;
