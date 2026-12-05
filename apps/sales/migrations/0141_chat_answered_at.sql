-- When an answer landed.
--
-- `chat.messages.created_at` on an assistant row is the moment the QUESTION
-- went out, not the moment the answer arrived: the row is written before HUF
-- is called, deliberately, so a start that fails has something to be recorded
-- against and a browser closed mid-answer has something to come back to
-- (migration 0137, and lib/risansi-chat-db.ts insertPendingAssistant).
--
-- That is fifteen to sixty seconds before the answer exists. So the thread was
-- stamping every answer with the time it was asked, and after a reload there
-- was nothing left to say how long it had taken.
--
-- One nullable column fixes both. Null on a question, null on an answer still
-- running, null on every answer written before today - the UI omits the
-- duration where it finds nothing rather than inventing one.
--
-- Additive and reversible. Nothing reads it but the assistant page, and
-- dropping it would only take the duration off the screen:
--
--     ALTER TABLE chat.messages DROP COLUMN answered_at;

ALTER TABLE chat.messages
  ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ;

COMMENT ON COLUMN chat.messages.answered_at IS
  'When the answer landed (or failed). Null on questions and on runs still in flight. created_at is when the question was sent, which is 15-60s earlier.';
