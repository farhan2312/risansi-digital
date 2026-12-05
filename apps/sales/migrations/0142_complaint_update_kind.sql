-- What a complaint_updates row IS.
--
-- The table has always held one thing: a note somebody typed on a complaint.
-- It also, quietly, holds entries the portal writes itself ("Opened for
-- correction while closed..."), and from today it holds page 4's internal
-- discussion each time that field is saved, so the analysis has an author and
-- a time instead of being one box that the next person overwrites.
--
-- Three kinds in one chain, which is the point: the trail on the complaint is
-- one list in one order. The column says which is which so the trail can draw
-- them apart, and so a reader can tell "Quality wrote this" from "the portal
-- recorded this".
--
--   note      somebody wrote it on the record
--   analysis  page 4's internal discussion / analysis, as it was saved
--   system    the portal recorded it
--
-- Every row written before 5 Dec 2026 is a note, which is what the default
-- backfills them as. Nothing is rewritten.
--
-- Reversal: ALTER TABLE complaint_updates DROP COLUMN kind;

ALTER TABLE complaint_updates
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'note';

COMMENT ON COLUMN complaint_updates.kind IS
  'note (somebody wrote it), analysis (page 4 internal discussion as saved), or system (the portal recorded it). Default note, which is what every row written before 5 Dec 2026 is.';

-- The trail reads one complaint at a time, newest first.
CREATE INDEX IF NOT EXISTS idx_complaint_updates_complaint_at
  ON complaint_updates (complaint_id, created_at DESC);
