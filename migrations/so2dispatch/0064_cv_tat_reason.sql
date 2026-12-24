-- Central Visibility's 24-hour TAT: SO Sent to Operation Date to SO Sent to
-- PPC Date within 1 working day (Sunday not counted). Sent to PPC past it,
-- Central says why: a reason, and remarks when the reason is Others
-- (lib/order-schema.ts CV_TAT_REASONS). Additive; old rows stay blank.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cv_tat_reason  TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cv_tat_remarks TEXT;
