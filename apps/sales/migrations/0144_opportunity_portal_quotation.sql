-- The link from an opportunity back to the quotation it was quoted from.
--
-- WHY A UUID AND NOT THE NUMBER
--
-- quote_ref already holds the printed number, so storing the portal's id looks
-- redundant until you try to match on the number. 383 opportunities match a
-- selection-portal quotation on year + product + ERP serial, and in 328 of them
-- the region segment disagrees: sales wrote NI / WI / VA where the portal wrote
-- the TSM's initials. It is not consistent per person either — Sudhir Vichare
-- appears as SV 38 times and then as VA, NI, AS, SI, WI and NI-HK. The number
-- is what a human reads; the uuid is what a join can trust.
--
-- The number is not unique on the portal's side either: an enquiry revision
-- reuses the serial, so 59 (year, product, ERP serial) groups have more than
-- one quotation row. The uuid separates them; the number cannot.
--
-- portal_quote_version records WHICH client-track version was pulled, so a
-- revision saved in the portal afterwards can be noticed rather than silently
-- leaving the opportunity quoting a superseded price.
--
-- NO UNIQUE INDEX ON quote_ref
--
-- Tempting, and not possible: 45 quote numbers are already shared across more
-- than one opportunity, one of them across six (RIL/QT/VA/2627/PCP/1242 on
-- 5694, 5695, 5696, 5705, 5711 and 5712). The picker warns when a quotation is
-- already on another opportunity instead of refusing it.
--
-- Additive only. No column dropped, no existing row touched, nothing
-- backfilled: an opportunity quoted before this feature keeps a NULL here and
-- every reader treats that as "typed by hand", which it was.

ALTER TABLE opportunities
  ADD COLUMN IF NOT EXISTS portal_quotation_id  UUID,
  ADD COLUMN IF NOT EXISTS portal_quote_version INTEGER,
  ADD COLUMN IF NOT EXISTS portal_pulled_at     TIMESTAMPTZ;

COMMENT ON COLUMN opportunities.portal_quotation_id IS
  'Pump_Selector_and_testing.quotation.id — the quotation this was quoted from. NULL for a number typed by hand.';
COMMENT ON COLUMN opportunities.portal_quote_version IS
  'The client-track version number that was pulled, so a later revision in the selection portal can be detected.';

-- Partial: the overwhelming majority of the 2,695 rows have no portal
-- quotation and never will, and the only question asked of this column is
-- "which opportunity holds quotation X".
CREATE INDEX IF NOT EXISTS idx_opportunities_portal_quotation
  ON opportunities (portal_quotation_id) WHERE portal_quotation_id IS NOT NULL;
