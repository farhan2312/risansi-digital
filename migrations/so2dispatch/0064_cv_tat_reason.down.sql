-- Back to 0063: no Central Visibility TAT reason.
ALTER TABLE orders DROP COLUMN IF EXISTS cv_tat_remarks;
ALTER TABLE orders DROP COLUMN IF EXISTS cv_tat_reason;
