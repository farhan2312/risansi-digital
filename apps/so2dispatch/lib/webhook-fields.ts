// The order webhook's fields (docs/so2dispatch-order-payload.md): the ERP
// API's (lib/erp-fields) without the portal's workflow fields — clearance and
// Order Making holds, the handover dates and the target dates. Plain module:
// the sender and the Admin Webhooks page both read it.

import { ERP_BOI_FIELDS, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS, type ErpField } from "@/lib/erp-fields";
import { PACKING_ITEM_FIELDS, PART_ITEM_FIELDS } from "@/lib/order-schema";

/** The Order details pop-up's groups that are the portal's own workflow, never sent. */
const WORKFLOW_GROUPS = new Set(["Clearance", "Order Making Hold", "Handover", "Target Dates"]);

/** Of the workflow groups' fields, the ones sent anyway: SO Sent to PPC Date. */
const SENT_WORKFLOW_FIELDS = new Set(["so_handover_date"]);

/** The SO's own fields. `payment_terms` is the array of rows, sent after them. */
export const WEBHOOK_SO_FIELDS: ErpField[] = ERP_SO_FIELDS.filter(
  (f) => (!(f.group && WORKFLOW_GROUPS.has(f.group)) || SENT_WORKFLOW_FIELDS.has(f.name)) && f.name !== "payment_terms"
);
export const WEBHOOK_TERM_FIELDS = ERP_TERM_FIELDS;
export const WEBHOOK_EC_FIELDS = ERP_EC_FIELDS;
export const WEBHOOK_BOI_FIELDS = ERP_BOI_FIELDS;
/**
 * A pump EC's packing accessories (order_items.packing_items), sent on each EC
 * after tag_no as packing_items, in the order entered; none on a Spare EC.
 * Not in the ERP API (yet).
 */
export const WEBHOOK_PACKING_FIELDS: ErpField[] = PACKING_ITEM_FIELDS.map((f) => ({
  name: f.column,
  label: f.label,
  type: f.type === "number" ? "number" : "text",
}));

/**
 * A Spare EC's part details (order_items.part_items), sent on each EC after
 * packing_items as part_items, in the order entered; none on a pump EC.
 * Not in the ERP API (yet).
 */
export const WEBHOOK_PART_FIELDS: ErpField[] = PART_ITEM_FIELDS.map((f) => ({
  name: f.column,
  label: f.label,
  type: f.type === "number" ? "number" : "text",
}));

/**
 * A pump EC's part drawings: the parts Drawing picks (order_part_drawings) when
 * it calls the EC's GAD Non Standard, sent on each EC after drawing_standard as
 * part_drawings, in the order picked; empty when Standard, not set, or Spare.
 * Their progress (completed, remarks, links) is not sent.
 */
export const WEBHOOK_PART_DRAWING_FIELDS: ErpField[] = [
  { name: "section", label: "Section", type: "text" },
  { name: "part_no", label: "Part No.", type: "text" },
  { name: "part_name", label: "Part Name", type: "text" },
];

/**
 * A pump EC's assembly lots, sent on each EC after part_drawings inside
 * assembly.lots: the EC's share of each readiness lot (order_ready_lots.qty;
 * lot_no is the lot's place among the EC's lots) and how much of it is
 * assembled (its order_lot_assembly entries ticked Assembled), with the
 * latest day assembled. Plan dates and shifts are not sent.
 */
export const WEBHOOK_ASSEMBLY_LOT_FIELDS: ErpField[] = [
  { name: "lot_no", label: "Lot No.", type: "number" },
  { name: "qty", label: "Lot Qty", type: "number" },
  { name: "assembled_qty", label: "Assembled Qty", type: "number" },
  { name: "status", label: "Status", type: "text" },
  { name: "assembled_date", label: "Assembled Date", type: "text" },
];

const names = (fields: ErpField[], skip: string[]) => fields.map((f) => f.name).filter((n) => !skip.includes(n));

/**
 * The columns whose change sends an event, per table: the database triggers
 * (migration 0055, `webhook_mark`) are made with these as their arguments.
 * A row added or removed always counts. Other columns — department and
 * workflow data — never do. `seq` is the line order on the SO (an EC's BOI
 * items are ordered by when they were added, which never changes). Sl. No.
 * is not watched: deleting an SO renumbers every later SO, which would send
 * them all; a renumbered SO's next real change carries its new Sl. No.
 * If a payload field is added, the trigger needs it too: the Webhooks page
 * says so when the two differ.
 */
export const WEBHOOK_WATCHED: Record<
  | "orders"
  | "order_items"
  | "order_boi_items"
  | "order_payment_terms"
  | "order_planning"
  | "order_part_drawings"
  | "order_ready_lots"
  | "order_lot_assembly",
  string[]
> = {
  orders: names(WEBHOOK_SO_FIELDS, ["id", "sl_no", "created_at", "updated_at"]),
  order_items: ["order_id", ...names(WEBHOOK_EC_FIELDS, ["id"]), "packing_items", "part_items"],
  order_boi_items: ["item_id", ...names(WEBHOOK_BOI_FIELDS, ["id", "seq"])],
  order_payment_terms: ["order_id", ...names(WEBHOOK_TERM_FIELDS, [])],
  // Drawing's GAD call (migration 0062): only part_drawing of the EC's planning row.
  order_planning: ["item_id", "part_drawing"],
  order_part_drawings: ["item_id", "seq", ...names(WEBHOOK_PART_DRAWING_FIELDS, [])],
  // A pump EC's assembly (migration 0063): each lot's share of the EC, and
  // its assembly entries' quantity and day assembled.
  order_ready_lots: ["item_id", "seq", "qty"],
  order_lot_assembly: ["item_id", "lot_row_id", "qty", "assembled_date"],
};

/**
 * The two receivers (migration 0061): test SOs (orders.is_test, made by 360°
 * View) go to the Test receiver only, every other SO to the Live receiver
 * only. Each has its own address, secret, Authorization and switch.
 */
export type WebhookTarget = "test" | "live";
export const WEBHOOK_TARGETS: WebhookTarget[] = ["live", "test"];
export const WEBHOOK_TARGET_LABELS: Record<WebhookTarget, string> = {
  test: "Test receiver",
  live: "Live receiver",
};
/** Each receiver's environment variables (server-only, never NEXT_PUBLIC). */
export const WEBHOOK_ENV: Record<WebhookTarget, { url: string; secret: string; authorization: string }> = {
  live: { url: "WEBHOOK_URL", secret: "WEBHOOK_SECRET", authorization: "WEBHOOK_AUTHORIZATION" },
  test: { url: "WEBHOOK_TEST_URL", secret: "WEBHOOK_TEST_SECRET", authorization: "WEBHOOK_TEST_AUTHORIZATION" },
};
