-- A client name holds three facts; two of them had nowhere to live.
--
--   ACME CHINI MILLS LTD.  >  NORTHTOWN  >  Sugar
--   parent_name               unit_location  industry
--
-- The third level is the `industry` column this table already carries, so
-- only the first two are new here. 105 companies in the master have more than
-- one unit, covering 302 clients; until now a report grouped on the full legal
-- name showed each of those units as an unrelated customer.
--
-- Both nullable and both empty on arrival. The split is proposed by
-- scripts/client-unit-split.mjs and reviewed before any of it is written, so
-- the backfill is a separate, deliberate step and not part of this migration.
--
-- Additive only: no column dropped, no existing value touched.

ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS parent_name   VARCHAR(255),
  ADD COLUMN IF NOT EXISTS unit_location VARCHAR(255);

COMMENT ON COLUMN clients.parent_name IS
  'Level 1 of the client hierarchy: the company, without the unit. Several clients of one company share this.';
COMMENT ON COLUMN clients.unit_location IS
  'Level 2: the site, as the name gives it, or the city when the name does not say. Level 3 is the industry column.';

-- Rolling a company''s units up is the whole point, so the parent is the
-- column that gets grouped and filtered on.
CREATE INDEX IF NOT EXISTS idx_clients_parent_name
  ON clients (parent_name) WHERE parent_name IS NOT NULL;
