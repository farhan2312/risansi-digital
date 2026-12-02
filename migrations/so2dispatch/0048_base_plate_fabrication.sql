-- A base plate is Pending, Fabrication or Manufactured (Marking, Drilling and
-- Painting are no more). Fabrication has its planned day and the day it was
-- done; Manufactured keeps its own day (base_plate_date). A lot that was at
-- Marking (or after it, short of Manufactured) is at Fabrication, its
-- fabrication done on the day it reached that step. The steps kept in the
-- history stay as they were.
ALTER TABLE order_alignment_lots ADD COLUMN IF NOT EXISTS fabrication_plan_date DATE;
ALTER TABLE order_alignment_lots ADD COLUMN IF NOT EXISTS fabrication_done_date DATE;
UPDATE order_alignment_lots
   SET fabrication_done_date = COALESCE(fabrication_done_date, base_plate_date), base_plate_status = 'Fabrication'
 WHERE base_plate_status IN ('Marking', 'Drilling', 'Painting');
UPDATE orders SET base_plate_status = 'Fabrication' WHERE base_plate_status IN ('Marking', 'Drilling', 'Painting');
ALTER TABLE order_alignment_lots DROP CONSTRAINT IF EXISTS order_alignment_lots_base_plate_status_check;
ALTER TABLE order_alignment_lots ADD CONSTRAINT order_alignment_lots_base_plate_status_check
    CHECK (base_plate_status IS NULL OR base_plate_status IN ('Pending', 'Fabrication', 'Manufactured'));
