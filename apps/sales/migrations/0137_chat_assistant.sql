-- The Sales Portal assistant: who may use it, and where the transcripts live.
--
-- The agent itself is not here. It runs on HUF (huf.cosmoslabs.tech) as
-- "Sales Portal AI", reads this database through its own read-only role
-- `chatbot_ro`, and consults the data dictionary in `public.data_dictionary`
-- before it writes a query. The portal only calls it over HTTPS and stores
-- what was asked and what came back.
--
-- Additive. Nothing existing is altered, and the feature is off for everybody
-- but sysadmins until somebody turns it on.

-- == 1. Who may use the assistant =====================================
--
-- A setting rather than a role, for the reason every other list in
-- app_settings is one: turning it on for reps must not be a deploy. The value
-- is a comma-separated list of names from users.role, read on every request
-- (lib/risansi-chatbot.ts) so a change takes effect on the next click.
--
-- Seeded with 'sysadmin' and ONLY 'sysadmin'. This was asked for explicitly
-- and it is not a placeholder: an admin who wants it can tick their own box in
-- one click, but nobody can take it back from seventeen people who have
-- already seen it.
INSERT INTO app_settings (key, value, updated_by)
VALUES ('chatbot_enabled_roles', 'sysadmin', 'migration 0137')
ON CONFLICT (key) DO NOTHING;

-- == 2. The transcripts ===============================================
--
-- A new schema, not two more tables in `public`, for three reasons:
--
--   * `chatbot_ro` has USAGE on `public` and the agent is told to explore it.
--     Transcripts of questions about live deal values are not its business.
--   * the data dictionary describes `public`. Tables there either need
--     dictionary entries or become something the agent can stumble into with
--     no description to tell it what it is looking at.
--   * retention and backup of chat history is a separate decision from
--     retention of the business record, and a separate schema keeps it one.
CREATE SCHEMA IF NOT EXISTS chat;

COMMENT ON SCHEMA chat IS
  'Sales Portal assistant transcripts. Deliberately outside public and outside the data dictionary: the agent role chatbot_ro must never read it. See migration 0137.';

CREATE TABLE IF NOT EXISTS chat.conversations (
    id                  BIGSERIAL PRIMARY KEY,
    user_id             INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title               TEXT,
    -- HUF's own conversation id. Sent back on the next question so the agent
    -- has the earlier turns in context, which is what makes "and break that
    -- down by zone" work. Null until the first answer starts.
    huf_conversation_id TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Soft delete. A transcript the user removed from their list, still on
    -- disk, because "delete" in a chat UI means "stop showing me this".
    archived_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS chat_conversations_user_idx
    ON chat.conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat.messages (
    id              BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES chat.conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL,
    -- The HUF run that produced this answer, so a bad reply can be traced back
    -- to one run on the other side. Only ever set on an assistant row.
    huf_run_id      TEXT,
    status          TEXT NOT NULL DEFAULT 'complete'
                        CHECK (status IN ('pending', 'complete', 'failed')),
    error           TEXT,
    -- Nullable and unfilled today. The poll response does not carry them; they
    -- are on HUF's Agent Run record and would need another endpoint. Here
    -- rather than added later because a nullable column costs nothing and
    -- redesigning the table to answer "what is this costing us" costs a
    -- migration.
    model           TEXT,
    input_tokens    INTEGER,
    output_tokens   INTEGER,
    cost_usd        NUMERIC(10, 6),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_messages_conversation_idx
    ON chat.messages (conversation_id, created_at);

-- HUF allows 20 starts per minute per agent per IP, and every question in the
-- portal leaves from one server, so all 51 users share that one budget. The
-- limiter counts recent starts, and an in-process counter would be wrong the
-- moment there are two serverless instances. So it counts rows, and this is
-- the index that makes that cheap.
CREATE INDEX IF NOT EXISTS chat_messages_started_idx
    ON chat.messages (created_at DESC)
    WHERE huf_run_id IS NOT NULL;

-- == 3. The agent must not read any of it =============================
--
-- `chatbot_ro` holds USAGE on `public` and nothing else today, so these are
-- belt and braces for the two tables above. The third statement is the one
-- that matters and is the reason this block is not skipped as redundant:
-- without it, a table added to this schema next month inherits whatever the
-- default privileges say, and nobody is reading this file when they add it.
REVOKE ALL ON SCHEMA chat FROM chatbot_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA chat FROM chatbot_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA chat REVOKE ALL ON TABLES FROM chatbot_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA chat REVOKE ALL ON SEQUENCES FROM chatbot_ro;

-- == 4. The portal must ===============================================
--
-- The app connects as the schema owner today, so these change nothing for it.
-- They are here for the other logins on this database, which reach `public`
-- through the team role and would otherwise find this schema invisible.
GRANT USAGE ON SCHEMA chat TO "Risansi_Market_Intell_team";
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA chat TO "Risansi_Market_Intell_team";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA chat TO "Risansi_Market_Intell_team";
ALTER DEFAULT PRIVILEGES IN SCHEMA chat
  GRANT SELECT, INSERT, UPDATE ON TABLES TO "Risansi_Market_Intell_team";
ALTER DEFAULT PRIVILEGES IN SCHEMA chat
  GRANT USAGE, SELECT ON SEQUENCES TO "Risansi_Market_Intell_team";
