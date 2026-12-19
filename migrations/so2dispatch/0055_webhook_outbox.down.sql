-- Undo 0055_webhook_outbox.sql: the order webhook's triggers and its whole
-- schema (its settings, queue and delivery log). Nothing else is touched: the
-- webhook never writes to any other table.
DROP TRIGGER IF EXISTS webhook_mark ON public.orders;
DROP TRIGGER IF EXISTS webhook_mark ON public.order_items;
DROP TRIGGER IF EXISTS webhook_mark ON public.order_boi_items;
DROP TRIGGER IF EXISTS webhook_mark ON public.order_payment_terms;
DROP SCHEMA IF EXISTS webhook CASCADE;
