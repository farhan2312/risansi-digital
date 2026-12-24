-- Dispatch holds, day by day: a Dispatch hold (orders.status_override =
-- 'Hold') pauses Dispatch's 24-hour TAT, so the portal keeps when each hold
-- began and ended (IST days). A trigger on orders writes it from now on,
-- whoever sets the status. Additive.
CREATE TABLE IF NOT EXISTS order_dispatch_holds (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    held_from  DATE NOT NULL,
    held_to    DATE,            -- null while the SO is still held
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_dispatch_holds_order_idx ON order_dispatch_holds (order_id, held_from);

CREATE OR REPLACE FUNCTION public.order_dispatch_hold_track()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_day date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_was boolean := TG_OP = 'UPDATE' AND COALESCE(OLD.status_override, '') = 'Hold';
    v_now boolean := COALESCE(NEW.status_override, '') = 'Hold';
BEGIN
    IF v_now AND NOT v_was THEN
        INSERT INTO public.order_dispatch_holds (order_id, held_from) VALUES (NEW.id, v_day);
    ELSIF v_was AND NOT v_now THEN
        UPDATE public.order_dispatch_holds SET held_to = v_day WHERE order_id = NEW.id AND held_to IS NULL;
    END IF;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS order_dispatch_hold_track ON public.orders;
CREATE TRIGGER order_dispatch_hold_track
    AFTER INSERT OR UPDATE OF status_override ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.order_dispatch_hold_track();

-- The holds so far (only while the table is empty): each change to Hold in
-- the audit log (from 3 Oct 2026) up to the next change off it; an SO held
-- now with no such change starts from when its status was set.
INSERT INTO order_dispatch_holds (order_id, held_from, held_to)
SELECT e.order_id, e.d,
       (SELECT min(x.d) FROM (
          SELECT a2.order_id, (a2.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, a2.created_at
            FROM audit_log a2
           WHERE a2.action = 'order.update' AND a2.details LIKE 'Order status: Hold → %'
             AND a2.details NOT LIKE 'Order status: Hold → Hold%') x
         WHERE x.order_id = e.order_id AND x.created_at > e.created_at)
  FROM (SELECT a.order_id, (a.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, a.created_at
          FROM audit_log a JOIN orders o ON o.id = a.order_id
         WHERE a.action = 'order.update' AND a.details LIKE 'Order status: % → Hold%'
           AND a.details NOT LIKE 'Order status: Hold → %') e
 WHERE NOT EXISTS (SELECT 1 FROM order_dispatch_holds);
INSERT INTO order_dispatch_holds (order_id, held_from)
SELECT o.id, (COALESCE(o.status_set_at, o.updated_at) AT TIME ZONE 'Asia/Kolkata')::date
  FROM orders o
 WHERE o.status_override = 'Hold'
   AND NOT EXISTS (SELECT 1 FROM order_dispatch_holds h WHERE h.order_id = o.id AND h.held_to IS NULL);
-- A hold the audit log opens but never closes, on an SO not held now (its
-- status cleared another way): it ends the day the status was last set.
UPDATE order_dispatch_holds h
   SET held_to = GREATEST(h.held_from, (COALESCE(o.status_set_at, now()) AT TIME ZONE 'Asia/Kolkata')::date)
  FROM orders o
 WHERE o.id = h.order_id AND h.held_to IS NULL AND COALESCE(o.status_override, '') <> 'Hold';
