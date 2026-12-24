-- Back to 0065: no Dispatch hold history.
DROP TRIGGER IF EXISTS order_dispatch_hold_track ON public.orders;
DROP FUNCTION IF EXISTS public.order_dispatch_hold_track();
DROP TABLE IF EXISTS order_dispatch_holds;
