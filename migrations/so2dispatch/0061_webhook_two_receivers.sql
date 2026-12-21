-- Order webhook, two receivers: test SOs (orders.is_test) go to the Test
-- receiver (WEBHOOK_TEST_URL), every other SO to the Live receiver
-- (WEBHOOK_URL). Each has its own switch. An SO goes to one receiver only,
-- so its source_revision and fingerprint (webhook.order_state) stay one per SO.
-- The old switch (enabled, scope) is kept, no longer read. Additive;
-- 0061_webhook_two_receivers.down.sql restores 0055's switch and functions.

ALTER TABLE webhook.settings ADD COLUMN IF NOT EXISTS test_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE webhook.settings ADD COLUMN IF NOT EXISTS live_enabled boolean NOT NULL DEFAULT false;
-- From the old switch: on sends test SOs; on with All SOs sends real SOs too.
UPDATE webhook.settings
   SET test_enabled = enabled,
       live_enabled = enabled AND scope = 'all'
 WHERE id = 1 AND NOT test_enabled AND NOT live_enabled;

-- Which receiver an event is for, and which one an SO went to (a deleted
-- SO's order.deleted goes where the SO went).
ALTER TABLE webhook.events ADD COLUMN IF NOT EXISTS target text NOT NULL DEFAULT 'live';
ALTER TABLE webhook.events DROP CONSTRAINT IF EXISTS webhook_events_target_check;
ALTER TABLE webhook.events ADD  CONSTRAINT webhook_events_target_check CHECK (target IN ('test', 'live'));
ALTER TABLE webhook.order_state ADD COLUMN IF NOT EXISTS target text NOT NULL DEFAULT 'live';
ALTER TABLE webhook.order_state DROP CONSTRAINT IF EXISTS webhook_order_state_target_check;
ALTER TABLE webhook.order_state ADD  CONSTRAINT webhook_order_state_target_check CHECK (target IN ('test', 'live'));
-- So far only test SOs were sent (the old switch was on Test SOs only).
UPDATE webhook.events e SET target = 'test'
 WHERE e.target = 'live' AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = e.order_id AND o.is_test);
UPDATE webhook.order_state s SET target = 'test'
 WHERE s.target = 'live' AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = s.order_id AND o.is_test);
CREATE INDEX IF NOT EXISTS webhook_events_target_due_idx ON webhook.events (target, status, next_attempt_at);

-- A line of an SO changed: note its SO, if its receiver is on.
CREATE OR REPLACE FUNCTION webhook.enqueue_for(p_order uuid, p_test_on boolean, p_live_on boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_test boolean;
    v_so   text;
BEGIN
    IF p_order IS NULL THEN
        RETURN;
    END IF;
    SELECT COALESCE((to_jsonb(o) ->> 'is_test')::boolean, false), o.so_no INTO v_test, v_so
      FROM public.orders o WHERE o.id = p_order;
    -- No SO: it is being deleted, and its own trigger notes that.
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF (v_test AND p_test_on IS NOT TRUE) OR (NOT v_test AND p_live_on IS NOT TRUE) THEN
        RETURN;
    END IF;
    PERFORM webhook.enqueue(p_order, false, v_so);
END;
$fn$;

-- The trigger (same arguments as before: the columns that count).
CREATE OR REPLACE FUNCTION webhook.mark_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_test_on boolean;
    v_live_on boolean;
    v_is_test boolean;
    v_old     jsonb;
    v_new     jsonb;
    v_row     jsonb;
    v_col     text;
    v_changed boolean := false;
    v_order   uuid;
    v_prev    uuid;
BEGIN
    SELECT s.test_enabled, s.live_enabled INTO v_test_on, v_live_on FROM webhook.settings s WHERE s.id = 1;
    IF v_test_on IS NOT TRUE AND v_live_on IS NOT TRUE THEN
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
        v_is_test := COALESCE((v_row ->> 'is_test')::boolean, false);
        IF (v_is_test AND v_test_on IS NOT TRUE) OR (NOT v_is_test AND v_live_on IS NOT TRUE) THEN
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
    PERFORM webhook.enqueue_for(v_order, v_test_on, v_live_on);
    IF v_prev IS DISTINCT FROM v_order THEN
        PERFORM webhook.enqueue_for(v_prev, v_test_on, v_live_on);
    END IF;
    RETURN NULL;
END;
$fn$;
