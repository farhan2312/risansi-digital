// A vendor order can come in over several deliveries: 1 on one date, 2 on
// another, until the total matches the order qty. Each receipt is kept in
// order_boi_items.receipts ([{date, qty}], oldest first); received_qty is
// their total and receipt_date the latest, set on every save so status and
// reports read as before.

/** The form field the receipts travel in, as JSON. */
export const BOI_RECEIPTS_FIELD = "receipts";

export type BoiReceipt = { date: string; qty: number };

const day = (v: unknown) => String(v ?? "").slice(0, 10);

/** An item's receipts: its list, else the single receipt kept before lists. */
export function receiptsOf(row: Record<string, unknown>): BoiReceipt[] {
  let raw = row.receipts;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (Array.isArray(raw)) {
    return raw
      .map((r) => ({ date: day((r as BoiReceipt)?.date), qty: Number((r as BoiReceipt)?.qty) || 0 }))
      .filter((r) => r.date || r.qty);
  }
  const qty = Number(row.received_qty) || 0;
  const date = day(row.receipt_date);
  return qty || date ? [{ date, qty }] : [];
}

/** Their total qty and latest date. */
export function receiptTotals(list: BoiReceipt[]): { qty: number; date: string } {
  return {
    qty: list.reduce((s, r) => s + (r.qty || 0), 0),
    date: list.reduce((d, r) => (r.date > d ? r.date : d), ""),
  };
}

/**
 * Receipts as sent from the form: each needs a date and a whole qty above 0,
 * and together they may not pass the order qty. Sorted oldest first.
 */
export function parseReceipts(raw: string, orderQty: number | null): { receipts: BoiReceipt[] } | { error: string } {
  let rows: unknown;
  try {
    rows = JSON.parse(raw || "[]");
  } catch {
    return { error: "Received quantities could not be read." };
  }
  if (!Array.isArray(rows)) return { error: "Received quantities could not be read." };
  const out: BoiReceipt[] = [];
  for (const [i, r] of rows.entries()) {
    const date = day((r as BoiReceipt)?.date).trim();
    const qtyText = String((r as BoiReceipt)?.qty ?? "").trim();
    if (!date && !qtyText) continue; // a blank line
    const n = i + 1;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: `Receipt ${n}: enter the received date.` };
    const qty = Number(qtyText);
    if (!Number.isInteger(qty) || qty <= 0) return { error: `Receipt ${n}: received qty must be a whole number above 0.` };
    out.push({ date, qty });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  const total = receiptTotals(out).qty;
  if (orderQty != null && orderQty > 0 && total > orderQty) {
    return { error: `Received ${total} is more than the ${orderQty} ordered.` };
  }
  return { receipts: out };
}
