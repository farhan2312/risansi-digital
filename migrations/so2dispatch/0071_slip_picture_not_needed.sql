-- A packing slip whose order pictures are not needed: Assembly & Packing marks
-- it so, and it no longer counts in Packing's "Slip without picture". Additive.
ALTER TABLE order_packing_slips ADD COLUMN IF NOT EXISTS picture_not_needed BOOLEAN NOT NULL DEFAULT false;
