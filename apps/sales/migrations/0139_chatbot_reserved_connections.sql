-- The assistant gets a connection even when the portals have taken them all.
--
-- Measured 5 Dec 2026, while testing the assistant end to end. The agent
-- authenticated, started a run and answered in 11 seconds - with the answer
-- "the database refused the connection". It was right:
--
--     max_connections                429
--       less superuser_reserved       10
--       less reserved_connections      5
--       available to ordinary roles  414
--
--     cosmos_admin (the five portals) 403
--     Shambhavi                        10
--     chatbot_ro                        1
--                                     ---
--                                     414   exactly at the ceiling
--
-- Not leaked connections. Only 8 of them had been idle longer than fifteen
-- minutes; 298 were under five minutes old. They are live pool connections
-- held warm on purpose (idleTimeoutMillis is five minutes, so a far-region
-- TLS handshake is not paid on every page load). The portals are simply using
-- the whole allowance, and the agent is the first caller to be turned away.
--
-- This is the narrow half of the fix. Postgres 16 added
-- `reserved_connections` and the `pg_use_reserved_connections` role to go with
-- it; this server sets aside 5 slots that nothing currently claims. The agent
-- opens one connection at a time, so five is four more than it will ever need,
-- and it can get in whatever the portals are doing.
--
-- It does NOT give the portals any headroom - that is the pool sizing, and it
-- is a code change, not this. Any traffic spike still turns people away before
-- it turns the agent away.
--
-- Reversible: REVOKE pg_use_reserved_connections FROM chatbot_ro;
--
-- A role grant is cluster-level rather than schema-level, so it is recorded
-- here for the history rather than because it belongs to this database. The
-- guard matters for exactly that reason: a restore of this database somewhere
-- without the agent's login must not fail on a role that was never there.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chatbot_ro') THEN
    GRANT pg_use_reserved_connections TO chatbot_ro;
  ELSE
    RAISE NOTICE 'chatbot_ro does not exist here - nothing granted.';
  END IF;
END $$;
