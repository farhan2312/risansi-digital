// How to read one pipeline row from a department's point of view: the status
// it is in, whether that counts as finished, whether the department is
// involved at all, and the date it is working to.
//
// Every dashboard reads these rather than restating them — the central
// pipeline, the department dashboards, and anything counting "how many are
// pending" — so a rule changes in one place.
//
// Plain module (no server imports): the dashboards are client components.

import type { OrderOverviewRow } from "@/lib/orders";
import { isRep } from "@/lib/roles";
import {
  DEPT_FILTER_LABELS,
  NOT_APPLICABLE,
  PENDING,
  isPerEcDept,
  type DeptFilterKey,
} from "@/lib/dept-status";

export type DeptKey = DeptFilterKey;

export type DeptView = {
  key: DeptKey;
  label: string;
  /** Whether the row is an EC's work or the whole SO's. */
  perEc: boolean;
  /** The department's own word for where this row stands. */
  status: (row: OrderOverviewRow) => string;
  /** Finished, in the sense the department would recognise. */
  done: (row: OrderOverviewRow) => boolean;
  /**
   * The department has nothing to record on this order, so its status reads
   * N/A and it is not counted as outstanding.
   */
  na: (row: OrderOverviewRow) => boolean;
  /**
   * The order is none of this department's business at all: off its queue,
   * its dashboard, and its URLs. Stronger than `na` — an order can be N/A
   * and still belong to the department, the way a paid-after-receipt order
   * still gets its dispatch recorded by Dispatch.
   */
  hidden: (row: OrderOverviewRow) => boolean;
  /** The date it is judged against, if it has one. */
  target: (row: OrderOverviewRow) => string | null;
  /**
   * Whether the department works to a deadline at all. Distinct from target()
   * returning null on a given row: Billing and Accounts have no target date in
   * the schema, so a dashboard should drop the whole notion rather than show a
   * column of dashes.
   */
  hasTarget: boolean;
};

const text = (v: string | null | undefined) => (v ?? "").trim();
const same = (a: string | null | undefined, b: string) =>
  text(a).toLowerCase() === b;

/** A revised dispatch date supersedes the original wherever it is quoted. */
export function dispatchTarget(row: OrderOverviewRow): string | null {
  return row.dispatch_target_revised_date ?? row.dispatch_target_date;
}

const never = () => false;

/**
 * An order Central Visibility has closed: cancelled by the client, or diverted.
 * Nothing is deleted, but it is no longer anyone's work.
 */
export const CLOSED_ORDER_STATUSES = ["Cancelled by client", "Diverted"] as const;

/** Whether a status set by Central Visibility closes the order. */
export function isClosedStatus(status: unknown): boolean {
  return (CLOSED_ORDER_STATUSES as readonly string[]).includes(String(status ?? "").trim());
}

/**
 * The order status, in SQL over an orders alias: what Central Visibility set,
 * else what the invoices say (Pending / LOT dispatch / Fully dispatch).
 */
export function orderStatusSql(order = "o"): string {
  return `COALESCE(NULLIF(${order}.status_override, ''), NULLIF(${order}.dispatch_status, ''), 'Pending')`;
}

/** The order is still open — not cancelled, not diverted. */
export function orderOpenSql(order = "o"): string {
  return `COALESCE(${order}.status_override, '') NOT IN ('Cancelled by client', 'Diverted')`;
}

/**
 * A Spare EC needs no drawing: it is a part supplied as it is, not something
 * drawn for the client. Read off the EC's own type, else the SO's — an Add-On
 * Spare under a Pump order is still a spare.
 */
export function isSpareEc(r: {
  item_type?: string | null;
  order_type?: string | null;
}): boolean {
  const own = text(r.item_type);
  return (own || text(r.order_type)).toLowerCase() === "spare";
}

/**
 * The SQL twin of isSpareEc, over an EC alias and its order's alias. An order
 * with no EC row (a LEFT JOIN miss) reads the SO's type.
 */
export function spareEcSql(item = "it", order = "o"): string {
  return `lower(btrim(COALESCE(NULLIF(btrim(${item}.item_type), ''), ${order}.order_type, ''))) = 'spare'`;
}

/**
 * When Assembly & Packing owes an EC, as SQL over an EC alias: NULL when it
 * owes nothing. An EC with readiness lots is owed lot by lot — the earliest
 * packing date Assembly & Packing set among its lots not packed yet (a lot
 * with no packing date owes nothing yet), so a lot packed on time keeps it
 * on time even while the rest is still with Planning. Otherwise Planning's
 * readiness date, until the EC is packed. Past it, the EC is overdue.
 */
export function assemblyDueSql(item = "it"): string {
  return `(CASE WHEN EXISTS (SELECT 1 FROM order_ready_lots rl WHERE rl.item_id = ${item}.id)
            THEN (SELECT min(rl.packing_plan_date) FROM order_ready_lots rl
                   WHERE rl.item_id = ${item}.id AND rl.packed_date IS NULL
                     AND COALESCE(rl.status, '') NOT IN ('In plan', 'Hold'))
            ELSE (SELECT apl.planning_readiness_date FROM order_planning apl
                   WHERE apl.item_id = ${item}.id
                     AND NOT EXISTS (SELECT 1 FROM order_assembly_dispatch aad
                                      WHERE aad.item_id = ${item}.id
                                        AND aad.actual_packing_date IS NOT NULL))
       END)`;
}

/**
 * The order has drawing work: an EC that is not a Spare, or — before any EC
 * exists — an SO that is not of type Spare.
 */
function drawingInvolvedSql(order: string): string {
  return `(EXISTS (SELECT 1 FROM order_items s
                   WHERE s.order_id = ${order}.id AND NOT (${spareEcSql("s", order)}))
          OR (NOT EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${order}.id)
              AND lower(btrim(COALESCE(${order}.order_type, ''))) <> 'spare'))`;
}

/**
 * Paid after receipt used to make Billing and Accounts N/A. PIs and payments
 * are now recorded on every order, whatever its terms, so nothing is N/A for
 * that reason — this stays the one switch, should that change again.
 */
const paidAfterReceipt: (r: OrderOverviewRow) => boolean = () => false;

export const DEPT_VIEWS: Record<DeptKey, DeptView> = {
  drawing: {
    key: "drawing",
    label: DEPT_FILTER_LABELS.drawing,
    perEc: true,
    // The column carries the raw wording ("Drg approved"); the filter and
    // the popup say "Approved". One vocabulary, so say theirs.
    status: (r) =>
      isSpareEc(r)
        ? NOT_APPLICABLE
        : same(r.drg_status, "drg approved")
        ? "Approved"
        : same(r.drg_status, "drg. issued to client")
          ? "Issued to Client"
          : same(r.drg_status, "drg. issued to operations")
            ? "Issued to Operations"
            : PENDING,
    done: (r) => !isSpareEc(r) && same(r.drg_status, "drg approved"),
    // A Spare is supplied as it is: nothing for Drawing to draw.
    na: isSpareEc,
    hidden: isSpareEc,
    // Due by Drawing's own readiness date (none set, nothing due).
    target: (r) => r.drg_readiness_date ?? null,
    hasTarget: true,
  },
  purchase: {
    key: "purchase",
    label: DEPT_FILTER_LABELS.purchase,
    perEc: true,
    // purchase_done is true when the SO has no BOI at all, so the applies
    // check has to come first or every non-BOI order reads as finished.
    status: (r) =>
      !same(r.boi, "yes")
        ? NOT_APPLICABLE
        : r.purchase_done
          ? "Received"
          : PENDING,
    done: (r) => same(r.boi, "yes") && r.purchase_done,
    // Nothing bought out on this order, so Purchase never acts on it.
    na: (r) => !same(r.boi, "yes"),
    hidden: (r) => !same(r.boi, "yes"),
    target: (r) => r.purchase_target_date,
    hasTarget: true,
  },
  quality: {
    key: "quality",
    label: DEPT_FILTER_LABELS.quality,
    perEc: true,
    // Quality's only where Quality Required is Yes.
    status: (r) =>
      !same(r.qc_required, "yes")
        ? NOT_APPLICABLE
        : r.qc_submitted
          ? "Fully submitted"
          : PENDING,
    done: (r) => same(r.qc_required, "yes") && r.qc_submitted,
    na: (r) => !same(r.qc_required, "yes"),
    hidden: (r) => !same(r.qc_required, "yes"),
    target: (r) => r.qc_doc_target_date,
    hasTarget: true,
  },
  planning: {
    key: "planning",
    label: DEPT_FILTER_LABELS.planning,
    perEc: true,
    // A Spare starts at Date awaited, not "Pending".
    status: (r) => text(r.planning_status) || (isSpareEc(r) ? "Date awaited" : PENDING),
    // Done once the EC is ready — a Spare Fully ready, a Pump Assembled or
    // Packed — so a date still open is late once it passes (the rule
    // Planning's reminders and Overdue filter use).
    done: (r) => ["fully ready", "assembled", "packed"].includes(text(r.planning_status).toLowerCase()),
    na: never,
    hidden: never,
    // Planning works to its own readiness date.
    target: (r) => r.planning_readiness_date,
    hasTarget: true,
  },
  assembly: {
    key: "assembly",
    label: DEPT_FILTER_LABELS.assembly,
    perEc: true,
    // A Spare with no readiness lot is not with Assembly & Packing yet.
    status: (r) =>
      isSpareEc(r) && !r.assembly_done && (!r.assembly_state || r.assembly_state === PENDING)
        ? "Not ready yet"
        : r.assembly_state === "In Progress" ? PENDING : r.assembly_state || (r.assembly_done ? "Fully packed" : PENDING),
    done: (r) => r.assembly_done,
    na: never,
    hidden: never,
    target: (r) => r.dispatch_team_target_date,
    hasTarget: true,
  },
  billing: {
    key: "billing",
    label: DEPT_FILTER_LABELS.billing,
    perEc: false,
    // PIs raised against the payment terms, After Receipt lines not counted.
    status: (r) => r.billing_state ?? (r.has_pi ? "Fully raised" : PENDING),
    done: (r) => r.billing_state === "Fully raised" || r.billing_state === "Challan filed",
    // Every term After Receipt: no PI is due.
    na: (r) => r.billing_state === "N/A" || paidAfterReceipt(r),
    // A Challan order is not Billing's: no PI, and the challan is Dispatch's.
    hidden: (r) => same(r.bill_type, "challan"),
    target: () => null,
    hasTarget: false,
  },
  accounts: {
    key: "accounts",
    label: DEPT_FILTER_LABELS.accounts,
    perEc: false,
    // A Challan order carries no receivable, so Accounts never acts on it.
    status: (r) =>
      same(r.bill_type, "challan")
        ? NOT_APPLICABLE
        : text(r.payment_status) || (r.after_receipt_only ? "After Receipt" : PENDING),
    done: (r) =>
      !same(r.bill_type, "challan") &&
      (same(r.payment_status, "payment rcvd") ||
        same(r.payment_status, "after receipt") ||
        // Every term after receipt: nothing pending until the money arrives.
        (r.after_receipt_only && !text(r.payment_status))),
    // A Challan order carries no receivable; a paid-after-receipt one has
    // nothing to confirm until the money simply arrives.
    na: (r) => same(r.bill_type, "challan") || paidAfterReceipt(r),
    // …but Accounts sees an FR (Challan) SO, to clear or hold it.
    hidden: never,
    target: () => null,
    hasTarget: false,
  },
  dispatch: {
    key: "dispatch",
    label: DEPT_FILTER_LABELS.dispatch,
    perEc: false,
    status: (r) => text(r.dispatch_status) || PENDING,
    done: (r) => same(r.dispatch_status, "fully dispatch"),
    na: never,
    hidden: never,
    target: dispatchTarget,
    hasTarget: true,
  },
};

/** The department a role works in, if it works in one. */
const VIEW_BY_ROLE: Record<string, DeptKey> = {
  drawing: "drawing",
  purchase: "purchase",
  qc: "quality",
  planning: "planning",
  // Production reads Planning's queue: the same SOs.
  production: "planning",
  assembly: "assembly",
  dispatch: "dispatch",
  operations: "billing",
  accounts: "accounts",
};

export function deptViewForRole(role: string): DeptView | null {
  const key = VIEW_BY_ROLE[role];
  return key ? DEPT_VIEWS[key] : null;
}

export { isPerEcDept };

/**
 * The same rule as each view's `hidden`, written as SQL over an `orders`
 * alias — so the queues and dashboards drop in the database exactly the orders
 * the department has no business seeing.
 *
 * A department that has nothing to do with an order does not see the order:
 * Drawing only orders with an EC that is not a Spare, Purchase only orders
 * with BOI, Quality only those needing QC docs, Accounts only those carrying a
 * receivable. The rest work every order.
 */
/**
 * How much of a bought-out item is in hand, against its qty: RIL stock
 * allocated plus what the vendor has delivered (when an order is placed).
 * Qty 4 with 2 from RIL stock and 2 received from the vendor is in hand.
 * An item with no qty (listed before quantities were kept) goes by its
 * vendor order's status, else by a receipt date. Over an order_boi_items
 * alias; boiInHand is the same rule in the browser.
 */
const inHandQtySql = (b: string) =>
  `(COALESCE(${b}.stock_allocated_qty, 0) + CASE WHEN ${b}.vendor_order = 'Yes' THEN COALESCE(${b}.received_qty, 0) ELSE 0 END)`;

export function boiReceivedSql(b: string): string {
  return `(CASE WHEN COALESCE(${b}.boi_qty, 0) > 0 THEN ${inHandQtySql(b)} >= ${b}.boi_qty
               WHEN ${b}.vendor_order = 'Yes' THEN ${b}.vendor_status = 'Fully received'
               ELSE ${b}.receipt_date IS NOT NULL
          END)`;
}

/** An item partly in hand: some of its qty from RIL stock and / or the vendor, not all. */
export function boiPartSql(b: string): string {
  return `(CASE WHEN COALESCE(${b}.boi_qty, 0) > 0 THEN ${inHandQtySql(b)} > 0
               ELSE ${b}.vendor_order = 'Yes' AND ${b}.vendor_status = 'Partially received'
          END)`;
}

const n = (v: unknown) => Number(v ?? 0) || 0;
/** RIL stock allocated plus what the vendor delivered (when an order is placed). */
const inHandQty = (b: Record<string, unknown>) => n(b.stock_allocated_qty) + (b.vendor_order === "Yes" ? n(b.received_qty) : 0);

/** The same rule as boiReceivedSql, for a row already in the browser. */
export function boiInHand(b: Record<string, unknown>): boolean {
  const qty = n(b.boi_qty);
  if (qty > 0) return inHandQty(b) >= qty;
  if (b.vendor_order === "Yes") return b.vendor_status === "Fully received";
  return !!String(b.receipt_date ?? "").trim();
}

/**
 * Where a bought-out item stands: Fully received once RIL stock and the
 * vendor together cover its qty, Partially received while some of it is in
 * hand, Order placed once the vendor's expected date is in (nothing in hand
 * yet), else Pending.
 */
export function boiStatus(b: Record<string, unknown>): { label: string; tone: "done" | "part" | "pending" } {
  if (boiInHand(b)) return { label: "Fully received", tone: "done" };
  const part = n(b.boi_qty) > 0 ? inHandQty(b) > 0 : b.vendor_order === "Yes" && b.vendor_status === "Partially received";
  if (part) return { label: "Partially received", tone: "part" };
  if (orderPlaced(b)) return { label: "Order placed", tone: "part" };
  return { label: "Pending", tone: "pending" };
}

/** Ordered from the vendor, with the date it is expected. */
const orderPlaced = (b: Record<string, unknown>) =>
  b.vendor_order === "Yes" && !!String(b.expected_receipt_date ?? "").trim();

/**
 * A drawing version as it reads: the first is V0, then V1, V2… — from its
 * number (1 = the first) or a stored revision no. (blank = the first).
 */
export function versionLabel(n: unknown): string {
  const x = Number(String(n ?? "").trim() || 1);
  return Number.isFinite(x) && x >= 1 ? `V${x - 1}` : `V${String(n)}`;
}

/** One document's versions on an EC, oldest first (a row's doc_type, GAD when blank). */
export function drawingVersions(rows: Record<string, unknown>[], docType: string): Record<string, unknown>[] {
  return rows
    .filter((r) => String(r.doc_type ?? "GAD") === docType)
    .sort((x, y) => Number(x.seq ?? 0) - Number(y.seq ?? 0));
}

export type DrawingStatusTone = "done" | "part" | "pending" | "rework" | "awaited";

/**
 * Where a drawing document stands, from its latest version: pending until a
 * version goes to the client; then awaiting approval; sent back to resubmit;
 * approved; and a GAD, finally, issued to Planning.
 */
export function drawingDocStatus(
  rows: Record<string, unknown>[],
  docType: string,
  /** The EC's gad_required: 'No' — Drawing says it needs no GAD. */
  gadRequired?: unknown,
  /** The EC's ec_link — no longer read: nothing sent is Pending, attached or not. */
  _ecLink?: unknown
): { label: string; tone: DrawingStatusTone; version: number } {
  const versions = drawingVersions(rows, docType);
  // No GAD wanted on this EC: nothing for Drawing to send, done.
  if (docType === "GAD" && String(gadRequired ?? "").trim() === "No") return { label: "Not required", tone: "done", version: versions.length };
  const last = versions[versions.length - 1];
  const gad = docType === "GAD";
  const yes = (v: unknown) => String(v ?? "").trim().toLowerCase() === "yes";
  const no = (v: unknown) => String(v ?? "").trim().toLowerCase() === "no";
  const version = versions.length;
  // Nothing sent yet: Pending, EC attached or not.
  if (!last || !yes(last.issued_to_client)) return { label: "Pending", tone: "pending", version };
  if (gad && yes(last.approved) && yes(last.issued_to_production)) {
    return { label: "Issued to planning", tone: "done", version };
  }
  if (yes(last.approved)) return { label: "Approved by client", tone: gad ? "part" : "done", version };
  if (no(last.approved)) return { label: "Resubmit", tone: "rework", version };
  return { label: gad ? "Sent to client – approval pending" : "Sent to client for approval", tone: "part", version };
}

/** Order Making has not held the SO. Held there, it goes to no department at all. */
export function omClearSql(order = "o"): string {
  return `COALESCE(NULLIF(${order}.om_status, ''), 'Clear') <> 'Hold'`;
}

/** Central Visibility has cleared the SO (and Order Making has not held it): departments work on it. */
export function clearedSql(order = "o"): string {
  return `COALESCE(NULLIF(${order}.clearance_status, ''), 'Clear') = 'Clear' AND ${omClearSql(order)}`;
}

/**
 * The SO has been released to the departments: Order Making has filled its
 * SO No. (until then it is Order Making's alone) and not held it (a hold there
 * keeps it from every department), and Central Visibility has decided on it —
 * Clear, or Hold. Departments see and work on an SO Central holds, marked
 * with its reason. A test order (lib/test-orders) is released to no one —
 * except a department page's Test SOs switch (`withTest`), for Admin and
 * 360° View to work it.
 */
export function releasedSql(order = "o", withTest = false): string {
  return `NULLIF(btrim(${order}.so_no), '') IS NOT NULL AND ${withTest ? "TRUE" : `NOT ${order}.is_test`}
          AND COALESCE(NULLIF(${order}.clearance_status, ''), 'Clear') IN ('Clear', 'Hold') AND ${omClearSql(order)}`;
}

/**
 * What a department sees in its queue and dashboard: an order it has work on
 * that Central Visibility has cleared or put on hold. (Involvement alone still
 * decides who an order's targets are for, whatever its clearance.)
 */
export function deptQueueSql(dept: DeptKey, alias = "o", withTest = false): string {
  return `${deptInvolvementSql(dept, alias)} AND ${releasedSql(alias, withTest)}`;
}

/**
 * Quality's page, Quality No: the pump SOs whose Quality is not required —
 * Quality gives only a PDI for each EC. A Spare SO has no PDI: not here.
 * (Quality's own queue, deptQueueSql, is Quality Yes; nowhere else counts
 * these as Quality's.)
 */
export function qualityNoQueueSql(alias = "o", withTest = false): string {
  return `lower(coalesce(${alias}.qc_required, '')) <> 'yes' AND lower(btrim(coalesce(${alias}.order_type, ''))) <> 'spare'
          AND ${orderOpenSql(alias)} AND NOT ${onlyBillingSql(alias)} AND ${releasedSql(alias, withTest)}`;
}

export function deptInvolvementSql(dept: DeptKey, alias = "o"): string {
  // A cancelled or diverted order is nobody's work; nor an Only Billing one,
  // which stays on Order Making and the Orders list.
  return `(${deptOwnInvolvementSql(dept, alias)}) AND ${orderOpenSql(alias)} AND NOT ${onlyBillingSql(alias)}`;
}

/** Only Billing: the SO stays on Order Making and the Orders list — no department has work on it. */
export function onlyBillingSql(alias = "o"): string {
  return `COALESCE(${alias}.only_billing, '') = 'Yes'`;
}

function deptOwnInvolvementSql(dept: DeptKey, alias: string): string {
  switch (dept) {
    case "drawing":
      return drawingInvolvedSql(alias);
    case "purchase":
      return `lower(coalesce(${alias}.boi, '')) = 'yes'`;
    case "quality":
      return `lower(coalesce(${alias}.qc_required, '')) = 'yes'`;
    // A Challan order has no PI and no A/R: its challan is filed by Dispatch.
    // Nor is an SO theirs before it has payment terms and an EC.
    case "billing":
      return `lower(coalesce(${alias}.bill_type, '')) <> 'challan'
              AND EXISTS (SELECT 1 FROM order_payment_terms dpt WHERE dpt.order_id = ${alias}.id)
              AND EXISTS (SELECT 1 FROM order_items dit WHERE dit.order_id = ${alias}.id)`;
    // Accounts sees an FR (Challan) SO too, once it has an EC: no receivable,
    // but Accounts can still clear or hold it.
    case "accounts":
      return `EXISTS (SELECT 1 FROM order_items dit WHERE dit.order_id = ${alias}.id)
              AND (lower(coalesce(${alias}.bill_type, '')) = 'challan'
                   OR EXISTS (SELECT 1 FROM order_payment_terms dpt WHERE dpt.order_id = ${alias}.id))`;
    default:
      return "TRUE";
  }
}

/**
 * Whether this role's department has anything to do with this order at all.
 * Roles without a department of their own (Central Visibility, Admin) see
 * every order. Used to keep an order that is none of a department's business
 * off its screens entirely, URL included.
 */
/** An SO that has gone out in full: its row is green in every list. */
export function isFullyDispatched(row: Record<string, unknown>): boolean {
  return String(row.so_dispatch_status ?? row.dispatch_status ?? "").trim().toLowerCase() === "fully dispatch";
}
/**
 * A row's colour from the SO's dispatch status: green once it has gone out
 * in full, blue while it has gone out in lots; nothing otherwise.
 */
export function dispatchRowTone(row: Record<string, unknown>): string | null {
  const s = String(row.so_dispatch_status ?? row.dispatch_status ?? "").trim().toLowerCase();
  return s === "fully dispatch"
    ? FULLY_DISPATCHED_ROW
    : s.startsWith("lot dispatch")
      ? LOT_DISPATCHED_ROW
      : s === "hold"
        ? DISPATCH_HOLD_ROW
        : null;
}
/** Held by Dispatch: the whole row in orange. */
// Each also sets --row-tint, the colour the fixed SO No. cell (.sticky-so) wears.
export const DISPATCH_HOLD_ROW =
  "bg-orange-50 hover:bg-orange-100/70 dark:bg-orange-500/10 dark:hover:bg-orange-500/15 [--row-tint:var(--color-orange-50)] dark:[--row-tint:color-mix(in_oklab,var(--color-orange-500)_10%,transparent)]";
export const LOT_DISPATCHED_ROW =
  "bg-sky-50 hover:bg-sky-100/70 dark:bg-sky-500/10 dark:hover:bg-sky-500/15 [--row-tint:var(--color-sky-50)] dark:[--row-tint:color-mix(in_oklab,var(--color-sky-500)_10%,transparent)]";
export const FULLY_DISPATCHED_ROW =
  "bg-emerald-50 hover:bg-emerald-100/70 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/15 [--row-tint:var(--color-emerald-50)] dark:[--row-tint:color-mix(in_oklab,var(--color-emerald-500)_10%,transparent)]";

/**
 * Whether one of an SO's reps is one of this Rep's names (trimmed,
 * case-insensitive): their own, or for a Rep Manager anyone in their team
 * (User.rep_names). `orderRep` is the SO's rep names, comma-separated — its
 * primary and its secondary reps (getOrderRep). No names sees nothing.
 */
export function repMatches(orderRep: unknown, repNames: readonly string[] | null | undefined): boolean {
  const theirs = String(orderRep ?? "")
    .split(",")
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  return theirs.some((t) => (repNames ?? []).some((n) => n.trim().toLowerCase() === t));
}

export function roleSeesOrder(
  role: string,
  order: {
    /** The SO's rep — a Rep sees only their own SOs. */
    reps?: unknown;
    /** Its secondary reps, comma-separated: they see it as the primary does. */
    secondary_reps?: unknown;
    boi?: unknown;
    qc_required?: unknown;
    bill_type?: unknown;
    order_type?: unknown;
    /** Until Central Visibility clears it, no department sees the SO. */
    clearance_status?: unknown;
    /** Held by Order Making: no department sees the SO. */
    om_status?: unknown;
    /** Only Billing: no department sees the SO. */
    only_billing?: unknown;
    /** No SO No. yet: Order Making's alone, no department sees it. */
    so_no?: unknown;
    /**
     * The types of the ECs in view — every EC on an SO page, the one EC on an
     * EC page. Drawing reaches the page while any of them is not a Spare.
     */
    ec_types?: unknown[];
  },
  // A Rep's names: their own, and a Rep Manager's team (User.rep_names).
  repNames?: readonly string[] | null
): boolean {
  // Order Making fills Client and PO details from its own page; the SO's
  // pages carry everything else.
  if (role === "order_making" || role === "order_making_so") return false;
  // A Rep: their own SOs only; a Rep Manager, their team's too.
  if (isRep(role)) return repMatches([order.reps, order.secondary_reps].filter(Boolean).join(","), repNames);
  const view = deptViewForRole(role);
  if (!view) return true;
  // Not yet cleared or held by Central Visibility: not theirs to see. A
  // Central hold they see, with its reason; Order Making's keeps it from them.
  if (!["Clear", "Hold"].includes(String(order.clearance_status || "Clear"))) return false;
  if (String(order.om_status || "") === "Hold") return false;
  if (String(order.only_billing || "") === "Yes") return false;
  if (!String(order.so_no ?? "").trim()) return false;
  if (view.key === "drawing") {
    const orderType = order.order_type == null ? null : String(order.order_type);
    const types = order.ec_types ?? [];
    if (types.length === 0) return !isSpareEc({ order_type: orderType });
    return types.some(
      (t) => !isSpareEc({ item_type: t == null ? null : String(t), order_type: orderType })
    );
  }
  return !view.hidden({
    boi: order.boi == null ? null : String(order.boi),
    qc_required: order.qc_required == null ? null : String(order.qc_required),
    bill_type: order.bill_type == null ? null : String(order.bill_type),
  } as OrderOverviewRow);
}
