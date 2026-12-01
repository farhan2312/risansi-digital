-- Purchase documents per EC, not per SO: each pump EC says whether it needs
-- any (purchase_docs_required Yes / No) and which (purchase_docs, comma
-- separated). Central Visibility sets them; Drawing can too. Drawing keeps each
-- document in its own versions (order_drawing_revisions.doc_type = the
-- document's name). The SO's own columns are no longer read; an SO that asked
-- for them hands its choice to its pump ECs. Idempotent and additive.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS purchase_docs_required TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS purchase_docs TEXT;
UPDATE order_items it
   SET purchase_docs_required = o.purchase_docs_required, purchase_docs = o.purchase_docs
  FROM orders o
 WHERE o.id = it.order_id AND it.item_type IN ('Pump', 'ROLB')
   AND lower(COALESCE(o.purchase_docs_required, '')) = 'yes'
   AND it.purchase_docs_required IS NULL;
