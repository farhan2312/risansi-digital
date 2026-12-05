-- A pump can leave a plant, and the record should say so.
--
-- client_pumps is the itemised install base: 6,438 rows across 910 clients,
-- one physical pump each (every row on file is quantity 1). Until now the only
-- way to take a pump off a client was the Delete button, which ran a bare
-- DELETE with no audit row. A rep who visited a mill, counted four pumps where
-- the portal said five, and deleted the missing one left behind no trace of
-- which pump went, when, or why. The install base silently became four and the
-- Client 360 showed nothing.
--
-- These four columns make the removal a fact on the row instead of an absence.
--
--   removed_at        when the pump stopped being at the plant (NULL = still there)
--   removed_by        the email of whoever recorded it
--   removed_reason    what they said about it, in their words
--   removed_on_visit  the visit it was recorded on, when it was recorded on one
--
-- NULL removed_at is "live", which is what all 6,438 existing rows are. Nothing
-- is rewritten and nothing is dropped.
--
-- A removal is not a deletion. The Delete button still deletes, for the row
-- that was typed in error and describes a pump that never existed; a pump that
-- was there and is not any more is removed, and stays on file so the client's
-- history, its complaints and its order book still have something to point at.
--
-- If the same pump comes back, the serial upsert revives the row by clearing
-- these four columns, which is why uq_client_pumps_serial is left alone rather
-- than being narrowed to live rows: one serial, one row, whatever its state.
--
-- Reversal:
--   DROP INDEX IF EXISTS idx_client_pumps_live;
--   ALTER TABLE client_pumps
--     DROP COLUMN removed_at, DROP COLUMN removed_by,
--     DROP COLUMN removed_reason, DROP COLUMN removed_on_visit;

ALTER TABLE client_pumps
  ADD COLUMN IF NOT EXISTS removed_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS removed_by       TEXT,
  ADD COLUMN IF NOT EXISTS removed_reason   TEXT,
  ADD COLUMN IF NOT EXISTS removed_on_visit INTEGER;

COMMENT ON COLUMN client_pumps.removed_at IS
  'When this pump stopped being at the client''s plant. NULL means it is still installed, which is every row written before 5 Dec 2026. A removed row is kept, not deleted: the Delete button is for a row typed in error.';
COMMENT ON COLUMN client_pumps.removed_by IS
  'Email of whoever recorded the removal.';
COMMENT ON COLUMN client_pumps.removed_reason IS
  'What the person said about the removal, in their own words. Free text.';
COMMENT ON COLUMN client_pumps.removed_on_visit IS
  'visits.id, when the removal was recorded from a visit report rather than from the Client 360. No FK: a deleted visit should not take the pump history with it.';

-- Every count of the install base now reads the live rows: the Client 360
-- panel, the visit form's live count, the executive review, the prints.
CREATE INDEX IF NOT EXISTS idx_client_pumps_live
  ON client_pumps (client_id) WHERE removed_at IS NULL;
