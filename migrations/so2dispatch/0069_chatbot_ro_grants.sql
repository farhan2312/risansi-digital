-- 0069_chatbot_ro_grants
-- The AI assistant's read-only role (chatbot_ro, used by the HUF agent) reads
-- the tables the SO2 data dictionary describes, and nothing private. Portal
-- tables are not granted to it on their own (default privileges cover only
-- tables cosmos_admin creates), so each new dictionary table is granted here.
-- users: no password hash, email or session columns. Chat, bug reports and the
-- other internal tables the dictionary leaves out: no access. Privileges only;
-- no data changes. Skipped where the role or a table does not exist.
-- Undo: 0069_chatbot_ro_grants.down.sql.
DO $$
DECLARE
    t text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chatbot_ro') THEN
        RETURN;
    END IF;
    FOREACH t IN ARRAY ARRAY['order_amendments', 'order_version_deletions', 'order_dispatch_holds'] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('GRANT SELECT ON public.%I TO chatbot_ro', t);
        END IF;
    END LOOP;
    REVOKE SELECT ON public.users FROM chatbot_ro;
    GRANT SELECT (id, full_name, role, status, rep_name, created_at, updated_at) ON public.users TO chatbot_ro;
    FOREACH t IN ARRAY ARRAY['chat_messages', 'bug_reports', 'order_message_reads', 'order_message_mentions',
                             'escalation_seen', 'user_activity_minutes', 'applied_migrations'] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('REVOKE SELECT ON public.%I FROM chatbot_ro', t);
        END IF;
    END LOOP;
END
$$;
