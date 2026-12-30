-- Order webhook: the SO's secondary rep(s) (orders.secondary_reps, 0074) are in
-- the payload with the SO form, so their change sends the SO. The orders trigger
-- of 0060, with secondary_reps added to the columns it watches
-- (lib/webhook-fields WEBHOOK_WATCHED). Trigger only; no data changes.
DROP TRIGGER IF EXISTS webhook_mark ON public.orders;
CREATE TRIGGER webhook_mark AFTER INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION webhook.mark_order(
    'version_no', 'client_code', 'client_name', 'industry_type', 'client_type', 'market_type',
    'zone', 'reps', 'secondary_reps', 'po_received_date', 'order_type', 'spare_type', 'bill_mode',
    'so_reference', 'only_billing_remarks', 'complaint_no', 'complaint_date',
    'complaint_ec_no', 'quotation_no', 'po_no', 'customer_po_date', 'so_category',
    'project_details', 'order_value', 'order_currency', 'order_value_inr', 'order_fx_rate',
    'so_no', 'so_date', 'total_quantity', 'file_no', 'discount_percent',
    'packing_forwarding_percent', 'gst_percent', 'gross_value_usd', 'taxable_value',
    'so_handover_date', 'boi',
    'packing_details_required', 'qc_required', 'qc_tpi', 'freight_terms',
    'packing_requirement', 'delivery_date_as_per_so', 'payment_terms_remarks', 'ld', 'ld_date',
    'client_scope_boi', 'client_drawing_link', 'performance_curve_required', 'qc_documents');
