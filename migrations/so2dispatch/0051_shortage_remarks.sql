-- A short part's remarks, Planning's (the Parts picker, beside its qty and
-- MOC): read on the Shortage report. Idempotent and additive.
ALTER TABLE order_part_shortages ADD COLUMN IF NOT EXISTS remarks TEXT;
