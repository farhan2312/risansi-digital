-- Order webhook: a change to a Spare EC's part details (order_items.part_items,
-- migration 0058) sends the SO. The EC trigger of 0057, with part_items added
-- to the columns it watches (lib/webhook-fields WEBHOOK_WATCHED).
DROP TRIGGER IF EXISTS webhook_mark ON public.order_items;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'order_id', 'seq', 'ec_no', 'ec_date', 'ec_link', 'item_type', 'pump_type', 'model_no',
    'internal_model', 'stator_model', 'joint', 'version', 'quantity', 'suction', 'delivery',
    'pump_sno', 'application', 'capacity', 'capacity_unit', 'head', 'head_unit',
    'drive_motor_rating', 'drive_motor_rating_unit', 'drive_motor_speed', 'pump_speed',
    'liquid', 'tag_no', 'base_plate', 'boi', 'packing_items', 'part_items');
