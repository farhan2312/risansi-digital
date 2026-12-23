-- Order webhook: a pump EC's assembly, lot by lot, is now in the payload, so
-- its change sends the SO. A lot (order_ready_lots) gives the EC's share of it
-- (qty; its number is its place among the EC's lots, by seq); its assembly
-- entries (order_lot_assembly) give how much of that share is assembled and
-- when (qty, assembled_date). A lot's other columns (readiness, packing,
-- alignment, its summary dates, remarks) and an entry's plan date / shift are
-- not watched (lib/webhook-fields WEBHOOK_WATCHED). Additive;
-- 0063_webhook_assembly_lots.down.sql drops the two triggers and restores
-- 0062's function.

-- The trigger (as 0062): a row keyed by its EC (item_id) - a BOI item, the
-- EC's planning row, a part drawing, a lot, an assembly entry - finds its SO
-- through the EC.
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
    IF TG_TABLE_NAME IN ('order_boi_items', 'order_planning', 'order_part_drawings', 'order_ready_lots', 'order_lot_assembly') THEN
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

DROP TRIGGER IF EXISTS webhook_mark ON public.order_ready_lots;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_ready_lots
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order('item_id', 'seq', 'qty');

DROP TRIGGER IF EXISTS webhook_mark ON public.order_lot_assembly;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_lot_assembly
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order('item_id', 'lot_row_id', 'qty', 'assembled_date');
