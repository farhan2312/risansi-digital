-- To Be Dispatch Date lot by lot only (2026-12-28): each SO's date from
-- before (orders.final_dispatch_target_date, set SO-wide on the Dispatch Plan)
-- copied onto its lots that have none, with who set it. From here the portal
-- sets and reads the lots' dates only; the SO's stays as it was, unused.
-- Data only.
UPDATE order_ready_lots rl
   SET final_dispatch_target_date = o.final_dispatch_target_date,
       final_dispatch_target_by = o.final_dispatch_target_by
  FROM order_items it
  JOIN orders o ON o.id = it.order_id
 WHERE rl.item_id = it.id
   AND o.final_dispatch_target_date IS NOT NULL
   AND rl.final_dispatch_target_date IS NULL;
