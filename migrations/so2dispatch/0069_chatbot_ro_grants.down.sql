-- Undo 0069_chatbot_ro_grants: chatbot_ro's access as it was before.
DO $$
DECLARE
    t text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chatbot_ro') THEN
        RETURN;
    END IF;
    FOREACH t IN ARRAY ARRAY['order_amendments', 'order_version_deletions', 'order_dispatch_holds'] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('REVOKE SELECT ON public.%I FROM chatbot_ro', t);
        END IF;
    END LOOP;
    REVOKE SELECT ON public.users FROM chatbot_ro;
    GRANT SELECT ON public.users TO chatbot_ro;
    FOREACH t IN ARRAY ARRAY['chat_messages', 'bug_reports', 'order_message_reads', 'order_message_mentions',
                             'escalation_seen', 'user_activity_minutes', 'applied_migrations'] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('GRANT SELECT ON public.%I TO chatbot_ro', t);
        END IF;
    END LOOP;
END
$$;
