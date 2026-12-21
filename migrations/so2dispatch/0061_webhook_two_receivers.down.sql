-- Back to one receiver (0055's switch and functions). The old switch takes
-- the new ones' state: on if either was, All SOs if Live was.
UPDATE webhook.settings
   SET enabled = test_enabled OR live_enabled,
       scope = CASE WHEN live_enabled THEN 'all' ELSE 'test' END
 WHERE id = 1;
-- The trigger: its arguments are the columns that count (WEBHOOK_WATCHED).
CREATE OR REPLACE FUNCTION webhook.mark_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_enabled boolean;
    v_scope   text;
    v_old     jsonb;
    v_new     jsonb;
    v_row     jsonb;
    v_col     text;
    v_changed boolean := false;
    v_order   uuid;
    v_prev    uuid;
BEGIN
    SELECT s.enabled, s.scope INTO v_enabled, v_scope FROM webhook.settings s WHERE s.id = 1;
    IF v_enabled IS NOT TRUE THEN
        RETURN NULL;
    END IF;

    IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
    IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;
    v_row := COALESCE(v_new, v_old);

    -- An edit counts only when a payload column changed.
    IF TG_OP = 'UPDATE' THEN
        FOREACH v_col IN ARRAY TG_ARGV LOOP
            IF (v_old -> v_col) IS DISTINCT FROM (v_new -> v_col) THEN
                v_changed := true;
                EXIT;
            END IF;
        END LOOP;
        IF NOT v_changed THEN
            RETURN NULL;
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'orders' THEN
        IF v_scope = 'test' AND (v_row ->> 'is_test')::boolean IS NOT TRUE THEN
            RETURN NULL;
        END IF;
        PERFORM webhook.enqueue((v_row ->> 'id')::uuid, TG_OP = 'DELETE', v_row ->> 'so_no');
        RETURN NULL;
    END IF;

    -- A line: its SO, and the SO it left if it moved.
    IF TG_TABLE_NAME = 'order_boi_items' THEN
        SELECT it.order_id INTO v_order FROM public.order_items it WHERE it.id = (v_row ->> 'item_id')::uuid;
        IF TG_OP = 'UPDATE' AND (v_old ->> 'item_id') IS DISTINCT FROM (v_new ->> 'item_id') THEN
            SELECT it.order_id INTO v_prev FROM public.order_items it WHERE it.id = (v_old ->> 'item_id')::uuid;
        END IF;
    ELSE
        v_order := (v_row ->> 'order_id')::uuid;
        IF TG_OP = 'UPDATE' AND (v_old ->> 'order_id') IS DISTINCT FROM (v_new ->> 'order_id') THEN
            v_prev := (v_old ->> 'order_id')::uuid;
        END IF;
    END IF;
    PERFORM webhook.enqueue_line(v_order, v_scope);
    IF v_prev IS DISTINCT FROM v_order THEN
        PERFORM webhook.enqueue_line(v_prev, v_scope);
    END IF;
    RETURN NULL;
END;
$fn$;
DROP FUNCTION IF EXISTS webhook.enqueue_for(uuid, boolean, boolean);
DROP INDEX IF EXISTS webhook.webhook_events_target_due_idx;
ALTER TABLE webhook.events DROP CONSTRAINT IF EXISTS webhook_events_target_check;
ALTER TABLE webhook.events DROP COLUMN IF EXISTS target;
ALTER TABLE webhook.order_state DROP CONSTRAINT IF EXISTS webhook_order_state_target_check;
ALTER TABLE webhook.order_state DROP COLUMN IF EXISTS target;
ALTER TABLE webhook.settings DROP COLUMN IF EXISTS test_enabled;
ALTER TABLE webhook.settings DROP COLUMN IF EXISTS live_enabled;
