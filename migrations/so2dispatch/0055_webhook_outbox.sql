-- Order webhook (docs/so2dispatch-order-payload.md; lib/webhook.ts).
-- Its own schema: no existing table, column or row is changed. Off until an
-- admin switches it on (Admin > Webhooks); while off, the triggers read one
-- setting and stop. Undo: 0055_webhook_outbox.down.sql. Idempotent.
--
-- Flow: a trigger on an SO table notes "this SO changed" in webhook.pending
-- when a payload field changes (the columns are each trigger's arguments,
-- lib/webhook-fields.ts WEBHOOK_WATCHED). The app then builds the SO's
-- payload, and when it differs from the last one sent queues an event in
-- webhook.events and POSTs it, signed, to WEBHOOK_URL, retrying for 24 hours.

CREATE SCHEMA IF NOT EXISTS webhook;

-- One row: on/off, and which SOs (test SOs only, or all).
CREATE TABLE IF NOT EXISTS webhook.settings (
    id          smallint    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    enabled     boolean     NOT NULL DEFAULT false,
    scope       text        NOT NULL DEFAULT 'test' CHECK (scope IN ('test', 'all')),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  text
);
INSERT INTO webhook.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- "This SO changed": one row per change, append-only (no row is ever
-- updated, so two saves never wait on each other here). Cleared as the app
-- processes them.
CREATE TABLE IF NOT EXISTS webhook.pending (
    id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id    uuid        NOT NULL,
    is_deleted  boolean     NOT NULL DEFAULT false,
    so_no       text,
    marked_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS webhook_pending_order_idx ON webhook.pending (order_id, id);

-- Per SO: its last source_revision and a fingerprint of the last payload sent.
CREATE TABLE IF NOT EXISTS webhook.order_state (
    order_id            uuid        PRIMARY KEY,
    so_no               text,
    revision            integer     NOT NULL,
    payload_hash        text,
    is_deleted          boolean     NOT NULL DEFAULT false,
    delivered_revision  integer,
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- The outbox: each event, its exact body (a retry sends the same bytes) and delivery state.
CREATE TABLE IF NOT EXISTS webhook.events (
    event_id         text        PRIMARY KEY,
    event_type       text        NOT NULL CHECK (event_type IN ('order.created', 'order.updated', 'order.deleted')),
    order_id         uuid        NOT NULL,
    so_no            text,
    revision         integer     NOT NULL,
    body             text        NOT NULL,
    status           text        NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'sending', 'delivered', 'failed', 'superseded')),
    attempts         integer     NOT NULL DEFAULT 0,
    next_attempt_at  timestamptz NOT NULL DEFAULT now(),
    give_up_at       timestamptz NOT NULL DEFAULT now() + interval '24 hours',
    locked_until     timestamptz,
    last_status      integer,
    last_error       text,
    resent_by        text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    delivered_at     timestamptz
);
CREATE INDEX IF NOT EXISTS webhook_events_due_idx     ON webhook.events (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS webhook_events_order_idx   ON webhook.events (order_id, revision);
CREATE INDEX IF NOT EXISTS webhook_events_created_idx ON webhook.events (created_at DESC);

-- Each delivery try.
CREATE TABLE IF NOT EXISTS webhook.attempts (
    id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id      text        NOT NULL REFERENCES webhook.events (event_id) ON DELETE CASCADE,
    attempted_at  timestamptz NOT NULL DEFAULT now(),
    http_status   integer,
    error         text,
    duration_ms   integer
);
CREATE INDEX IF NOT EXISTS webhook_attempts_event_idx ON webhook.attempts (event_id, attempted_at);

-- Notes one SO as changed. Never lets the webhook stop a save.
CREATE OR REPLACE FUNCTION webhook.enqueue(p_order uuid, p_deleted boolean, p_so_no text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
BEGIN
    IF p_order IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO webhook.pending (order_id, is_deleted, so_no) VALUES (p_order, p_deleted, p_so_no);
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'webhook.enqueue(%) failed: %', p_order, SQLERRM;
END;
$fn$;

-- A line of an SO (EC, BOI item, payment term) changed: note its SO, if in scope.
CREATE OR REPLACE FUNCTION webhook.enqueue_line(p_order uuid, p_scope text)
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
    SELECT o.is_test, o.so_no INTO v_test, v_so FROM public.orders o WHERE o.id = p_order;
    -- No SO: it is being deleted, and its own trigger notes that.
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF p_scope = 'test' AND v_test IS NOT TRUE THEN
        RETURN;
    END IF;
    PERFORM webhook.enqueue(p_order, false, v_so);
END;
$fn$;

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

DROP TRIGGER IF EXISTS webhook_mark ON public.orders;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'version_no', 'client_code', 'client_name', 'industry_type', 'client_type', 'market_type',
    'zone', 'reps', 'po_received_date', 'order_type', 'spare_type', 'bill_mode',
    'so_reference', 'only_billing_remarks', 'complaint_no', 'complaint_date',
    'complaint_ec_no', 'quotation_no', 'po_no', 'customer_po_date', 'so_category',
    'project_details', 'order_value', 'order_currency', 'order_value_inr', 'order_fx_rate',
    'so_no', 'so_date', 'total_quantity', 'file_no', 'discount_percent',
    'packing_forwarding_percent', 'gst_percent', 'gross_value_usd', 'taxable_value', 'boi',
    'packing_details_required', 'qc_required', 'qc_tpi', 'freight_terms',
    'packing_requirement', 'delivery_date_as_per_so', 'payment_terms_remarks', 'ld', 'ld_date',
    'client_scope_boi', 'client_drawing_link', 'performance_curve_required', 'qc_documents');

DROP TRIGGER IF EXISTS webhook_mark ON public.order_items;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'order_id', 'seq', 'ec_no', 'ec_date', 'ec_link', 'item_type', 'pump_type', 'model_no',
    'internal_model', 'stator_model', 'joint', 'version', 'quantity', 'suction', 'delivery',
    'pump_sno', 'application', 'capacity', 'capacity_unit', 'head', 'head_unit',
    'drive_motor_rating', 'drive_motor_rating_unit', 'drive_motor_speed', 'pump_speed',
    'liquid', 'tag_no', 'base_plate', 'boi');

DROP TRIGGER IF EXISTS webhook_mark ON public.order_boi_items;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_boi_items
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'item_id', 'boi_item', 'boi_item_other', 'boi_make', 'boi_qty', 'boi_description');

DROP TRIGGER IF EXISTS webhook_mark ON public.order_payment_terms;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_payment_terms
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'order_id', 'seq', 'term', 'percent', 'days', 'documents');
