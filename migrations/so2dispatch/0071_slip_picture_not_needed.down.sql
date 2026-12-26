-- Back to 0070: no "picture not needed" on packing slips.
ALTER TABLE order_packing_slips DROP COLUMN IF EXISTS picture_not_needed;
