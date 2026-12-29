// The orders-list filter: the same set the central dashboard offers, carried
// in the URL so it narrows the whole table in SQL rather than the page on
// screen, and so the Export button can send exactly the SOs being looked at.
//
// Plain module (no server imports): the filter bar, the page, the export
// route and the SQL builder all read one definition.

import { DEPT_VIEWS } from "@/lib/dept-view";
import { pickedCard } from "@/lib/kpis";
import { isRep } from "@/lib/roles";
import { parseRepAs, type RepAsChoice } from "@/lib/rep-sql";
import { DISPATCH_STAGES } from "@/lib/dispatch-steps";
import { pickAlignment } from "@/lib/assembly";
import {
  BILL_MODE_OPTIONS,
  ONLY_BILLING,
  CLEARANCE_HOLD_REASONS,
  DISPATCH_HOLD_REASONS,
  CLEARANCE_OPTIONS,
  PAYMENT_STATUS_OPTIONS,
  PAYMENT_TERM_OPTIONS,
  SECTION_BY_TABLE,
  type OrderField,
} from "@/lib/order-schema";
import {
  DEPT_FILTER_KEYS,
  DEPT_FILTER_LABELS,
  LIST_DEPT_KEYS,
  LIST_DEPT_LABELS,
  listStatusesFor,
  type ListDeptKey,
  statusesFor,
  PLANNING_PACKING_OPTIONS,
  PLANNING_PUMP_ASSEMBLY_OPTIONS,
  PLANNING_PUMP_PACKING_OPTIONS,
  type DeptFilterKey,
  HOLD_BY,
  HOLD_BY_LABEL,
  NOT_AT_DISPATCH,
  type HoldBy,
} from "@/lib/dept-status";

export const ORDER_DATE_FIELDS = [
  // Inside a department's own queue this is the date that matters: the one it
  // is judged against. Which column that is depends on the department — see
  // DEPT_TARGET_COLUMN — so it is chosen by meaning, not by column name.
  { value: "dept_target", label: "Target date" },
  // Planning's own date: when it says an EC will be ready.
  { value: "readiness", label: "Readiness date" },
  // Drawing's own: when it says the SO's drawings will be ready.
  { value: "drg_readiness", label: "Expected DRG readiness" },
  // Drawing's: when the SO was sent to Operation (its target counts from it).
  { value: "sent_ops", label: "SO sent to Operation" },
  // Drawing also finds an SO by its client's Purchase Order date.
  { value: "po_date", label: "PO date" },
  // The Orders list: an FR's complaint date.
  { value: "complaint_date", label: "Complaint date" },
  // Purchase's own: when a bought-out item is expected from its vendor.
  { value: "boi_expected", label: "Expected date" },
  // Assembly & Packing's own: when it plans to assemble a pump lot (and the
  // day it was assembled), and to pack a lot (and the day it was packed).
  { value: "assembly_plan", label: "Assembly plan date" },
  { value: "assembly_actual", label: "Assembly actual date" },
  { value: "packing", label: "Packing plan date" },
  { value: "packing_actual", label: "Packing actual date" },
  // A pump lot's alignment: the day planned, and the day it was aligned.
  { value: "alignment_plan", label: "Alignment plan date" },
  { value: "alignment_actual", label: "Alignment actual date" },
  // Accounts', Dispatch's and Proforma Invoice's: when a payment was confirmed (a PI, a term line or the SO).
  { value: "payment_confirmed", label: "Payment confirmed date" },
  { value: "dispatch_target", label: "Dispatch target" },
  // The day a dispatch went out (its Dispatch Date): Dispatch's and the Orders list's.
  { value: "dispatch_date", label: "Dispatch date" },
  // An invoice's Invoice Date: Dispatch's.
  { value: "invoice_date", label: "Invoice date" },
  // Central Visibility's To Be Dispatch Date (set on the Dispatch Plan): Planning's, Assembly's and Packing's.
  { value: "to_be_dispatch", label: "To be dispatch date" },
  { value: "so_date", label: "SO date" },
  { value: "ec_date", label: "EC date" },
  // The day a new version of the SO was made: everyone's.
  { value: "versioned", label: "Amended date" },
  { value: "completed_on", label: "Completed on" },
] as const;

export type OrderDateField = (typeof ORDER_DATE_FIELDS)[number]["value"];

/**
 * Assembly's page and Packing's share a department but not their dates: each
 * offers its own (Assembly's lots and alignment; Packing's target and packing
 * plan), the first its default.
 */
export const STAGE_DATE_FIELDS: Record<"assembly" | "packing", readonly OrderDateField[]> = {
  assembly: ["assembly_plan", "assembly_actual", "readiness", "alignment_plan", "alignment_actual", "to_be_dispatch", "so_date", "ec_date", "versioned", "completed_on"],
  packing: ["packing", "packing_actual", "dept_target", "readiness", "to_be_dispatch", "so_date", "ec_date", "versioned", "completed_on"],
};

/** Central Visibility's 24-hour TAT filter (SO Sent to Operation + 1 working day to SO Sent to PPC). URL `cvtat`. */
export const CV_TAT_FILTERS = [
  { value: "met", label: "Met (sent within 24h)" },
  { value: "running", label: "Within 24h, not sent yet" },
  { value: "pending_late", label: "Past 24h, not sent" },
  { value: "sent_late", label: "Sent after 24h" },
  { value: "reason_pending", label: "Sent after 24h, reason pending" },
] as const;
export type CvTatFilter = (typeof CV_TAT_FILTERS)[number]["value"];

/** Dispatch's 24-hour TAT filter (packed + 1 working day to Dispatch Date). URL `dtat`. */
export const DISPATCH_TAT_FILTERS = [
  { value: "met", label: "Dispatched within 24h" },
  { value: "running", label: "Packed, within 24h, not dispatched" },
  { value: "pending_late", label: "Packed, past 24h, not dispatched" },
  { value: "sent_late", label: "Dispatched after 24h" },
  { value: "reason_pending", label: "Dispatched after 24h, reason pending" },
] as const;
export type DispatchTatFilter = (typeof DISPATCH_TAT_FILTERS)[number]["value"];

/** Packing's 24-hour TAT filter (a pump lot aligned + 1 working day to packed). URL `ptat`. */
export const PACKING_TAT_FILTERS = [
  { value: "met", label: "Packed within 24h" },
  { value: "running", label: "Aligned, within 24h, not packed" },
  { value: "pending_late", label: "Aligned, past 24h, not packed" },
  { value: "sent_late", label: "Packed after 24h" },
  { value: "reason_pending", label: "Packed after 24h, reason pending" },
] as const;
export type PackingTatFilter = (typeof PACKING_TAT_FILTERS)[number]["value"];
/** Alignment's TAT filter (a pump lot aligned by its SO's To Be Dispatch Date − 1 working day). URL `atat`. */
export const ALIGNMENT_TAT_FILTERS = [
  { value: "met", label: "Aligned on time" },
  { value: "running", label: "Not aligned, before due" },
  { value: "pending_late", label: "Not aligned, past due" },
  { value: "sent_late", label: "Aligned late" },
  { value: "reason_pending", label: "Aligned late, reason pending" },
] as const;
export type AlignmentTatFilter = (typeof ALIGNMENT_TAT_FILTERS)[number]["value"];
/** A Packing TAT filter's label: a Spare lot's clock starts at ready, not alignment. */
export function packingTatLabel(label: string, spare: boolean): string {
  return spare ? label.replace(/^Aligned/, "Ready") : label;
}
/** The list shows Spare SOs only (Packing's Spare view). */
export const spareOnly = (types: string[]) => types.length > 0 && types.every((t) => t.toLowerCase() === "spare");

export const SIGN_OFF_OPTIONS = [
  { value: "completed", label: "Completed" },
  { value: "not_completed", label: "Not completed" },
] as const;

export type SignOff = (typeof SIGN_OFF_OPTIONS)[number]["value"];

/**
 * The SO's own fields the list can be narrowed by — "filled" or "pending" —
 * the Order details form's fields, in its order. A computed value is derived,
 * never typed, so it is nobody's to fill.
 */
export const FIELD_FILTER_FIELDS: OrderField[] = (SECTION_BY_TABLE.get("orders")?.fields ?? []).filter(
  (f) => !f.computed
);

export const FIELD_STATES = [
  { value: "pending", label: "Pending" },
  { value: "filled", label: "Filled" },
] as const;

export type FieldState = (typeof FIELD_STATES)[number]["value"];

/** Billing and Accounts narrow their queues by how the SO is paid and billed. */
export const NOT_SET = "Not set";
/** The payment-terms filter's FR / Stock SOs: a replacement, no payment terms. */
export const REPLACEMENT = "Replacement";
export const PAYMENT_TERM_FILTER_OPTIONS = [...PAYMENT_TERM_OPTIONS.map((o) => o.value), REPLACEMENT, NOT_SET];
export const BILL_MODE_FILTER_OPTIONS = [...BILL_MODE_OPTIONS.map((o) => o.value), NOT_SET];
/** A department page: Billing or FR alone — an Only Billing SO reaches no department. */
export const DEPT_BILL_MODE_FILTER_OPTIONS = BILL_MODE_OPTIONS.map((o) => o.value).filter((v) => v !== ONLY_BILLING);
/** Accounts' payment status on the SO (the roll-up of its PIs), for the Orders list. */
export const PAYMENT_STATUS_FILTER_OPTIONS = [...PAYMENT_STATUS_OPTIONS.map((o) => o.value), NOT_SET];
/** SO Category (as order-schema's SO_CATEGORY_OPTIONS), or not chosen yet. */
export const SO_CATEGORY_FILTER_OPTIONS = ["Project", "Regular order", NOT_SET];
/** The SO's own Order Status, worked out (lib/order-row-view's orderStatusOf). */
export const ORDER_STATUS_OPTIONS = ["Active", "Active-Hold", "Canceled", "Diverted", "Closed"];
/** Clearance: Clear or Hold; and why an SO is held. */
export const CLEARANCE_FILTER_OPTIONS = CLEARANCE_OPTIONS.map((o) => o.value);
export const HOLD_REASON_FILTER_OPTIONS = CLEARANCE_HOLD_REASONS.map((o) => o.value);

/** The departments that see those two filters. */
export const PAYMENT_FILTER_DEPTS: readonly string[] = ["billing", "accounts", "dispatch"];
/** The departments that filter by Bill Mode: those two, Planning, Assembly & Packing and Dispatch. */
export const BILL_MODE_FILTER_DEPTS: readonly string[] = ["billing", "accounts", "planning", "assembly", "dispatch"];
/** The queues that filter by the SO's dispatch status beside their own status. */
export const DISPATCH_STATUS_FILTER_DEPTS: readonly string[] = ["billing", "purchase", "quality", "planning", "assembly", "accounts"];
/**
 * The queues that filter by why Dispatch holds the SO: Dispatch's own, and
 * those showing the SO's Dispatch Status with its reason under it.
 */
export const DISPATCH_HOLD_REASON_FILTER_DEPTS: readonly string[] = ["dispatch", "purchase", "quality", "planning", "assembly", "accounts"];

export type OrderListFilter = {
  search: string;
  /** Test orders (lib/test-orders) on the list too: Admin and 360° View. Off unless a page sets it. */
  showTest?: boolean;
  /**
   * A department page's Test SOs switch (Admin and 360° View): the queue
   * lists test orders only, and its cards count them. Off unless a page sets it.
   */
  testOnly?: boolean;
  /** The Orders list's second search: PO No. or Quotation No. (Admin, Rep, Rep Manager). URL `pq`. */
  refSearch?: string;
  zones: string[];
  reps: string[];
  /**
   * The second Rep filter: of the Rep Manager picked, who exactly — themself,
   * any of the reps under them. Nothing picked is all of them.
   */
  repTeam?: string[];
  /** Set for a Rep or Rep Manager: the only reps they may see (their own, and a manager's team). */
  repScope?: string[];
  /**
   * Which of an SO's reps the Rep filter reads: unset, the primary only (the
   * default); both, either; secondary, the secondary only. URL `repas`.
   */
  repAs?: RepAsChoice;
  markets: string[];
  /** Client names (any of them). */
  clients?: string[];
  /** Order type on the SO, or the item type on any of its ECs. */
  types: string[];
  dept: DeptFilterKey | null;
  /** Only with a department — its own words; any of them matches. */
  deptStatuses: string[];
  /**
   * The Orders list: statuses in several departments at once — any of a
   * department's ticked statuses, and every department ticked. URL `dsm`.
   */
  /** The Orders list's Departments filter: Assembly and Packing apart. */
  deptStatusMulti: Partial<Record<ListDeptKey, string[]>>;
  /** Only with a department — whose sign-off it is. */
  signOff: SignOff | null;
  dateField: OrderDateField;
  from: string | null;
  to: string | null;
  /**
   * Only with a department: its target date has passed and its work on the
   * order is not finished. The one question a department asks its own queue
   * that no status answers.
   */
  overdue: boolean;
  /** Planning (Spare): SOs whose readiness date is past 5 days of the SO Sent to PPC Date (lib/spare-planning-rules). */
  over5?: boolean;
  /** Planning (Spare): SOs still Date awaited past 24 hours of the SO Sent to PPC Date. */
  await24?: boolean;
  /** Planning (Pump): SOs still Date awaited past 3 days of the SO Sent to PPC Date (lib/pump-planning-rules). */
  pumpAwait3?: boolean;
  /** Planning (Pump): SOs whose readiness date is past 3 weeks (6 Non Standard) of the SO Sent to PPC Date. */
  pumpOver?: boolean;
  /** Planning (Spare): SOs Fully ready and fully packed, not fully dispatched yet. */
  packedUndispatched?: boolean;
  /** Packing: SOs with a packing slip made from 24 Dec 2026 that has no picture link yet. URL `nopic`. */
  slipNoPicture?: boolean;
  /** Dispatch: Stock SOs — marked For stock by Dispatch, or of Bill Mode Stock. URL `dstock`. */
  stockSo?: boolean;
  /**
   * Dispatch only: Assembly & Packing has packed something on this order, so
   * it can go out. Dispatch comes after them, and this is how their queue
   * says so without hiding anything.
   */
  ready: boolean;
  /** A Spare lot packed but on no packing slip yet (Planning, Assembly & Packing, the Orders list). */
  noSlip: boolean;
  /**
   * What the summary cards count over: this filter less the card clicked
   * (cardBaseGet). Unset, the cards leave out every status a card sets.
   */
  kpiFilter?: OrderListFilter;
  /**
   * The card clicked (its params as the URL's kc names them), while they still
   * stand: the list is then exactly what that card counted.
   */
  kpiPicked?: string | null;
  /** Only SOs on hold — by Central Visibility, by Accounts or by Dispatch. */
  onHold: boolean;
  /** …and only that kind of hold, when one is picked (a hold card). */
  holdBy?: HoldBy | null;
  /** The Orders list: only the SOs Central sent to Billing alone. */
  onlyBilling: boolean;
  /** The Orders list: SO Sent to PPC — its date entered (yes) or blank (no). URL `ppc`. */
  sentPpc?: "yes" | "no" | null;
  /** The Orders list: Central Visibility's 24-hour TAT (Sent to Operation → Sent to PPC). URL `cvtat`. */
  cvTat?: CvTatFilter[];
  /** The Orders list and Dispatch: Dispatch's 24-hour TAT (packed → dispatched). URL `dtat`. */
  dispatchTat?: DispatchTatFilter[];
  /** The Orders list and Packing: Packing's 24-hour TAT (aligned → packed, pump lots). URL `ptat`. */
  packingTat?: PackingTatFilter[];
  /** Assembly: Alignment's TAT (To Be Dispatch Date − 1 working day, pump lots). URL `atat`. */
  alignmentTat?: AlignmentTatFilter[];
  /**
   * One of the SO's own fields, filled or still pending. Pending only counts
   * where the field applies — PO No. on an FR order is not owed.
   */
  field: { column: string; state: FieldState } | null;
  /** Billing / Accounts: any of these payment terms on the SO ("Not set": none). */
  paymentTerms: string[];
  /** Billing / Accounts: the SO's Bill Mode ("Not set": blank). */
  billModes: string[];
  /** The Orders list: the SO's own Order Status (Active, Active-Hold, Canceled, Diverted, Closed). URL `ost`. */
  orderStatuses: string[];
  /** Payment status (the Orders list). */
  paymentStatuses: string[];
  /** Every page: the SO Category ("Not set": none chosen). URL `socat`. */
  categories: string[];
  /** Billing's queue: the SO's dispatch status. */
  dispatchStatuses: string[];
  /** Dispatch's queue: the SO's stage in Invoice → Dispatch → Docket & LR. */
  dispatchStages: string[];
  /** The Orders list (Pump): the SO's base plate and wooden box stage, its pump ECs' alignment (URL `bp`, `wb`, `aln`). */
  basePlate?: string[];
  woodenBox?: string[];
  alignment?: string[];
  /** Dispatch's queue: Proforma Invoice's status on the SO (URL `pist`). */
  piStatuses?: string[];
  /** Dispatch's queue: Accounts' status on the SO (URL `acst`, "|"-separated). */
  accountsStatuses?: string[];
  /** Planning: Assembly & Packing's status on the same EC. */
  packingStatuses: string[];
  /** Planning's Pump view: a pump EC's Pump Type, Model No. and Internal Model (URL ptype, model, imodel; "|"-separated). */
  pumpTypes: string[];
  models: string[];
  internalModels: string[];
  /** Every page: SOs with a new version made (v1 on), or still on v0. URL `ver`. */
  versioned?: "yes" | "no" | null;
  /** The orders list: Clear or Hold. */
  clearance: string[];
  /** The orders list: why the held SOs are held. */
  holdReasons: string[];
  /** Accounts: its own Hold or Clear on the SO (blank counts as Clear). */
  accountsHold: string[];
  /** Accounts: why the SOs it holds are held. */
  accountsHoldReasons: string[];
  /** Dispatch: why the SOs it holds (status Hold) are held — DISPATCH_HOLD_REASONS. */
  dispatchHoldReasons?: string[];
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A "|"-separated list — for values that may carry a comma (a model no.). */
const pipeList = (v: string | undefined) => [...new Set((v ?? "").split("|").map((x) => x.trim()).filter(Boolean))];

function list(value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    ),
  ];
}

function date(value: string | undefined): string | null {
  if (!value || !ISO_DATE.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

/** A hold the filter takes: the three every page has, and Order Making's on the Orders list (no department). */
const listHold = (v: string | undefined, dept: unknown) => HOLD_BY.includes(v as HoldBy) || (v === "om" && !dept);

/**
 * Read the filter out of the URL. Anything unrecognised is dropped rather than
 * trusted — the values end up in SQL, and a status only counts when it is one
 * the chosen department actually has.
 */
export function parseOrderListFilter(
  get: (key: string) => string | undefined,
  /**
   * The orders list dates by SO date, not by dispatch target: there the
   * dispatch target is not offered, and the default is the SO date.
   */
  opts: { noDispatchTarget?: boolean; pinnedDept?: boolean } = {}
): OrderListFilter {
  const fallbackDate: OrderDateField = opts.noDispatchTarget ? "so_date" : "dispatch_target";
  const deptRaw = get("dept");
  const dept = (DEPT_FILTER_KEYS as readonly string[]).includes(deptRaw ?? "")
    ? (deptRaw as DeptFilterKey)
    : null;
  const statuses = dept ? list(get("dstatus")).filter((s) => statusesFor(dept).includes(s)) : [];
  // The department whose own queue this is; null on the Orders list.
  const queue = opts.pinnedDept ? dept : null;
  const signOffRaw = get("signoff");
  const signOff =
    dept && SIGN_OFF_OPTIONS.some((o) => o.value === signOffRaw)
      ? (signOffRaw as SignOff)
      : null;
  const fieldRaw = get("datefield");
  const dateFieldRaw =
    ORDER_DATE_FIELDS.some((f) => f.value === fieldRaw) &&
    !(opts.noDispatchTarget && fieldRaw === "dispatch_target")
      ? (fieldRaw as OrderDateField)
      : fallbackDate;
  // "Their target" needs a department to belong to; without one it names no
  // column, so it falls back rather than matching nothing. Dispatch's own
  // target is the dispatch target, which its queue no longer dates by.
  const dateField: OrderDateField =
    dateFieldRaw === "dept_target" && (!dept || dept === "dispatch")
      ? (dept ? "so_date" : fallbackDate)
      : dateFieldRaw === "readiness" && dept && !["planning", "assembly", "billing", "dispatch"].includes(dept)
        ? (dept ? "so_date" : fallbackDate)
        : (dateFieldRaw === "packing" || dateFieldRaw === "packing_actual") && dept && !["planning", "assembly", "dispatch"].includes(dept)
          ? (dept ? "so_date" : fallbackDate)
        : dateFieldRaw === "dispatch_date" && queue && queue !== "dispatch"
          ? "so_date"
        : dateFieldRaw === "invoice_date" && queue !== "dispatch"
          ? (dept ? "so_date" : fallbackDate)
        : dateFieldRaw === "to_be_dispatch" && dept && !["planning", "assembly"].includes(dept)
          ? "so_date"
        : (dateFieldRaw === "assembly_plan" || dateFieldRaw === "assembly_actual") && dept && !["planning", "assembly"].includes(dept)
          ? "so_date"
        : (dateFieldRaw === "alignment_plan" || dateFieldRaw === "alignment_actual") && dept && !["assembly", "quality"].includes(dept)
          ? "so_date"
        : (dateFieldRaw === "drg_readiness" || dateFieldRaw === "sent_ops") && dept && dept !== "drawing"
          ? "so_date"
        : dateFieldRaw === "boi_expected" && dept && dept !== "purchase"
          ? "so_date"
        : dateFieldRaw === "payment_confirmed" && dept && !["accounts", "dispatch", "billing"].includes(dept)
          ? "so_date"
        : dateFieldRaw;

  // Picked backwards, the two dates still mean the span between them.
  let from = date(get("from"));
  let to = date(get("to"));
  if (from && to && from > to) [from, to] = [to, from];

  const fieldRaw2 = get("field");
  const field = FIELD_FILTER_FIELDS.some((f) => f.column === fieldRaw2)
    ? { column: fieldRaw2 as string, state: (get("fstate") === "filled" ? "filled" : "pending") as FieldState }
    : null;

  return {
    search: (get("q") ?? "").trim(),
    refSearch: (get("pq") ?? "").trim(),
    zones: list(get("zone")),
    reps: list(get("rep")),
    repTeam: list(get("repteam")),
    repAs: parseRepAs(get("repas")),
    markets: list(get("market")),
    // Client names can hold commas, so they are kept apart by "|".
    clients: [...new Set((get("client") ?? "").split("|").map((v) => v.trim()).filter(Boolean))],
    types: list(get("type")),
    dept,
    // Dispatch's own queue holds only SOs that reached it: "Not at Dispatch yet" finds none there.
    deptStatuses: queue === "dispatch" ? statuses.filter((s) => s !== NOT_AT_DISPATCH) : statuses,
    deptStatusMulti: opts.noDispatchTarget ? parseDeptStatusMulti(get("dsm")) : {},
    signOff,
    dateField,
    from,
    to,
    // Dispatch is not chased against its dispatch target any more.
    overdue: get("overdue") === "1" && dept !== "dispatch",
    over5: get("over5") === "1" && dept === "planning",
    await24: get("await24") === "1" && dept === "planning",
    pumpAwait3: get("pawait") === "1" && dept === "planning",
    pumpOver: get("pover") === "1" && dept === "planning",
    packedUndispatched: get("pkd") === "1" && (dept === "planning" || dept === "assembly"),
    slipNoPicture: get("nopic") === "1" && dept === "assembly",
    stockSo: get("dstock") === "1" && dept === "dispatch",
    ready: get("ready") === "1",
    noSlip: get("noslip") === "1" && (!dept || dept === "planning" || dept === "assembly"),
    onHold: get("hold") === "1" || listHold(get("hold"), dept),
    holdBy: listHold(get("hold"), dept) ? (get("hold") as HoldBy) : null,
    onlyBilling: get("ob") === "1" && !dept,
    sentPpc: opts.noDispatchTarget && (get("ppc") === "yes" || get("ppc") === "no") ? (get("ppc") as "yes" | "no") : null,
    cvTat: opts.noDispatchTarget ? CV_TAT_FILTERS.map((t) => t.value).filter((v) => list(get("cvtat")).includes(v)) : [],
    dispatchTat: !opts.noDispatchTarget && dept === "dispatch" ? DISPATCH_TAT_FILTERS.map((t) => t.value).filter((v) => list(get("dtat")).includes(v)) : [],
    packingTat: !opts.noDispatchTarget && dept === "assembly" ? PACKING_TAT_FILTERS.map((t) => t.value).filter((v) => list(get("ptat")).includes(v)) : [],
    alignmentTat: !opts.noDispatchTarget && dept === "assembly" ? ALIGNMENT_TAT_FILTERS.map((t) => t.value).filter((v) => list(get("atat")).includes(v)) : [],
    // A card clicked, as long as every filter it set still stands (else it is no longer on).
    kpiPicked: pickedCard(get),
    field,
    // Only where the controls are shown — a hidden filter would narrow
    // without saying so.
    // The Orders list (no department) offers them too.
    // A department picked on the Orders list doesn't take them away — only a
    // department's own queue decides.
    paymentTerms:
      !queue || PAYMENT_FILTER_DEPTS.includes(queue)
        ? list(get("pterm")).filter((v) => PAYMENT_TERM_FILTER_OPTIONS.includes(v))
        : [],
    billModes:
      !queue || BILL_MODE_FILTER_DEPTS.includes(queue)
        ? list(get("bmode")).filter((v) => (queue ? DEPT_BILL_MODE_FILTER_OPTIONS : BILL_MODE_FILTER_OPTIONS).includes(v))
        : [],
    paymentStatuses: !queue ? list(get("pstat")).filter((v) => PAYMENT_STATUS_FILTER_OPTIONS.includes(v)) : [],
    // Every page: Project or Regular order.
    categories: list(get("socat")).filter((v) => SO_CATEGORY_FILTER_OPTIONS.includes(v)),
    // The Orders list, and Accounts' queue.
    orderStatuses: opts.noDispatchTarget || queue === "accounts" ? list(get("ost")).filter((v) => ORDER_STATUS_OPTIONS.includes(v)) : [],
    dispatchStatuses:
      queue && DISPATCH_STATUS_FILTER_DEPTS.includes(queue)
        ? list(get("dispst")).filter((v) => statusesFor("dispatch").includes(v))
        : [],
    dispatchStages: queue === "dispatch" ? list(get("dstage")).filter((v) => DISPATCH_STAGES.includes(v)) : [],
    ...(!queue ? pickAlignment(get) : { basePlate: [], woodenBox: [], alignment: [] }),
    piStatuses: queue === "dispatch" ? list(get("pist")).filter((v) => statusesFor("billing").includes(v)) : [],
    // "|": an Accounts status can hold a comma.
    accountsStatuses:
      queue === "dispatch"
        ? (get("acst") ?? "").split("|").map((v) => v.trim()).filter((v) => statusesFor("accounts").includes(v))
        : [],
    packingStatuses:
      dept === "planning"
        ? list(get("pack")).filter((v) => PLANNING_PACKING_OPTIONS.includes(v) || PLANNING_PUMP_ASSEMBLY_OPTIONS.includes(v) || PLANNING_PUMP_PACKING_OPTIONS.includes(v))
        : [],
    pumpTypes: dept === "planning" ? pipeList(get("ptype")) : [],
    models: dept === "planning" ? pipeList(get("model")) : [],
    internalModels: dept === "planning" ? pipeList(get("imodel")) : [],
    versioned: get("ver") === "yes" || get("ver") === "no" ? (get("ver") as "yes" | "no") : null,
    clearance: list(get("clear")).filter((v) => CLEARANCE_FILTER_OPTIONS.includes(v)),
    holdReasons: list(get("hreason")).filter((v) => HOLD_REASON_FILTER_OPTIONS.includes(v)),
    // Accounts' Hold / Clear: every department and the Orders list. Its reasons
    // (Accounts' queue only) are a list Accounts adds to, so any is taken (it
    // reaches SQL as a parameter).
    accountsHold: list(get("ahold")).filter((v) => v === "Hold" || v === "Clear" || v === NOT_SET),
    accountsHoldReasons:
      queue === "accounts" ? [...new Set((get("areason") ?? "").split("|").map((v) => v.trim()).filter(Boolean))] : [],
    // Kept apart by "|": a reason can hold a comma.
    // Dispatch, and the queues with a Dispatch Status column (DISPATCH_HOLD_REASON_FILTER_DEPTS).
    dispatchHoldReasons:
      queue && DISPATCH_HOLD_REASON_FILTER_DEPTS.includes(queue)
        ? [...new Set((get("dhreason") ?? "").split("|").map((v) => v.trim()))].filter((v) => DISPATCH_HOLD_REASONS.includes(v))
        : [],
  };
}

/**
 * A Rep sees only their own SOs, a Rep Manager also their team's
 * (User.rep_names). The Rep filters the URL asks for are kept to those names —
 * a manager may narrow to themself or some of their reps, never reach past
 * them — and with nothing (or nothing of theirs) chosen it is all of them. No
 * names sees nothing. Anyone else, as is.
 */
export function scopeToRep<F extends { reps: string[] }>(
  filter: F,
  user: { role: string; rep_names?: string[] }
): F {
  if (!isRep(user.role)) return filter;
  const scope = user.rep_names?.length ? user.rep_names : ["(no rep linked)"];
  const allowed = new Map(scope.map((n) => [n.trim().toLowerCase(), n]));
  const asked = (filter as { repTeam?: string[] }).repTeam?.length ? (filter as { repTeam?: string[] }).repTeam! : filter.reps;
  const picked = asked.map((r) => allowed.get(r.trim().toLowerCase())).filter((r): r is string => !!r);
  return { ...filter, reps: picked.length ? picked : scope, repScope: scope };
}

/**
 * `dsm`: "planning~Fully ready,In plan;billing~Pending". A status only counts
 * when that department has it; anything else is dropped.
 */
export function parseDeptStatusMulti(raw: string | undefined): Partial<Record<ListDeptKey, string[]>> {
  const out: Partial<Record<ListDeptKey, string[]>> = {};
  for (const part of (raw ?? "").split(";")) {
    const [key, list] = part.split("~");
    if (!(LIST_DEPT_KEYS as readonly string[]).includes(key ?? "")) continue;
    const dept = key as ListDeptKey;
    const allowed = listStatusesFor(dept);
    const picked = [...new Set((list ?? "").split(",").map((s) => s.trim()).filter((s) => allowed.includes(s)))];
    if (picked.length) out[dept] = picked;
  }
  return out;
}

/** The URL form of the above, or null when nothing is ticked. */
export function serializeDeptStatusMulti(m: Partial<Record<ListDeptKey, string[]>>): string | null {
  const parts = Object.entries(m)
    .filter(([, v]) => v && v.length)
    .map(([k, v]) => `${k}~${(v as string[]).join(",")}`);
  return parts.length ? parts.join(";") : null;
}

/** Whether anything narrows the list at all. */
export function isOrderListFiltered(f: OrderListFilter): boolean {
  return !!(
    f.versioned ||
    f.clearance.length ||
    f.holdReasons.length ||
    f.accountsHold.length ||
    f.accountsHoldReasons.length ||
    f.dispatchHoldReasons?.length ||
    f.paymentTerms.length ||
    f.billModes.length ||
    f.orderStatuses.length ||
    f.paymentStatuses.length ||
    f.categories.length ||
    f.dispatchStatuses.length ||
    f.dispatchStages.length ||
    f.piStatuses?.length ||
    f.basePlate?.length ||
    f.woodenBox?.length ||
    f.alignment?.length ||
    f.accountsStatuses?.length ||
    Object.keys(f.deptStatusMulti).length ||
    f.packingStatuses.length ||
    f.pumpTypes.length ||
    f.models.length ||
    f.internalModels.length ||
    f.field ||
    f.ready ||
    f.noSlip ||
    f.onHold ||
    f.onlyBilling ||
    f.sentPpc ||
    !!f.cvTat?.length ||
    !!f.dispatchTat?.length ||
    !!f.packingTat?.length ||
    !!f.alignmentTat?.length ||
    f.overdue ||
    !!f.over5 ||
    !!f.await24 ||
    !!f.pumpAwait3 ||
    !!f.pumpOver ||
    !!f.packedUndispatched ||
    !!f.slipNoPicture ||
    !!f.stockSo ||
    f.search ||
    f.refSearch ||
    f.zones.length ||
    f.reps.length ||
    !!f.repAs ||
    f.markets.length ||
    (f.clients?.length ?? 0) > 0 ||
    f.types.length ||
    f.dept ||
    f.from ||
    f.to
  );
}

/** The filter as URL parameters — for the export link. */
export function orderListFilterParams(f: OrderListFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.search) p.set("q", f.search);
  if (f.refSearch) p.set("pq", f.refSearch);
  if (f.zones.length) p.set("zone", f.zones.join(","));
  if (f.reps.length) p.set("rep", f.reps.join(","));
  if (f.repTeam?.length) p.set("repteam", f.repTeam.join(","));
  if (f.repAs) p.set("repas", f.repAs);
  if (f.markets.length) p.set("market", f.markets.join(","));
  if (f.clients?.length) p.set("client", f.clients.join("|"));
  if (f.types.length) p.set("type", f.types.join(","));
  if (f.dept) p.set("dept", f.dept);
  if (f.overdue) p.set("overdue", "1");
  if (f.over5) p.set("over5", "1");
  if (f.await24) p.set("await24", "1");
  if (f.pumpAwait3) p.set("pawait", "1");
  if (f.pumpOver) p.set("pover", "1");
  if (f.packedUndispatched) p.set("pkd", "1");
  if (f.slipNoPicture) p.set("nopic", "1");
  if (f.stockSo) p.set("dstock", "1");
  if (f.ready) p.set("ready", "1");
  if (f.noSlip) p.set("noslip", "1");
  if (f.onHold) p.set("hold", f.holdBy ?? "1");
  if (f.onlyBilling) p.set("ob", "1");
  if (f.sentPpc) p.set("ppc", f.sentPpc);
  if (f.cvTat?.length) p.set("cvtat", f.cvTat.join(","));
  if (f.dispatchTat?.length) p.set("dtat", f.dispatchTat.join(","));
  if (f.packingTat?.length) p.set("ptat", f.packingTat.join(","));
  if (f.alignmentTat?.length) p.set("atat", f.alignmentTat.join(","));
  if (f.versioned) p.set("ver", f.versioned);
  if (f.clearance.length) p.set("clear", f.clearance.join(","));
  if (f.holdReasons.length) p.set("hreason", f.holdReasons.join(","));
  if (f.accountsHold.length) p.set("ahold", f.accountsHold.join(","));
  if (f.accountsHoldReasons.length) p.set("areason", f.accountsHoldReasons.join("|"));
  if (f.dispatchHoldReasons?.length) p.set("dhreason", f.dispatchHoldReasons.join("|"));
  if (f.paymentTerms.length) p.set("pterm", f.paymentTerms.join(","));
  if (f.billModes.length) p.set("bmode", f.billModes.join(","));
  if (f.orderStatuses.length) p.set("ost", f.orderStatuses.join(","));
  if (f.paymentStatuses.length) p.set("pstat", f.paymentStatuses.join(","));
  if (f.categories.length) p.set("socat", f.categories.join(","));
  if (f.dispatchStatuses.length) p.set("dispst", f.dispatchStatuses.join(","));
  if (f.dispatchStages.length) p.set("dstage", f.dispatchStages.join(","));
  if (f.piStatuses?.length) p.set("pist", f.piStatuses.join(","));
  if (f.basePlate?.length) p.set("bp", f.basePlate.join(","));
  if (f.woodenBox?.length) p.set("wb", f.woodenBox.join(","));
  if (f.alignment?.length) p.set("aln", f.alignment.join(","));
  if (f.accountsStatuses?.length) p.set("acst", f.accountsStatuses.join("|"));
  if (f.packingStatuses.length) p.set("pack", f.packingStatuses.join(","));
  if (f.pumpTypes.length) p.set("ptype", f.pumpTypes.join("|"));
  if (f.models.length) p.set("model", f.models.join("|"));
  if (f.internalModels.length) p.set("imodel", f.internalModels.join("|"));
  if (f.field) {
    p.set("field", f.field.column);
    p.set("fstate", f.field.state);
  }
  if (f.deptStatuses.length) p.set("dstatus", f.deptStatuses.join(","));
  const dsm = serializeDeptStatusMulti(f.deptStatusMulti);
  if (dsm) p.set("dsm", dsm);
  if (f.signOff) p.set("signoff", f.signOff);
  if (f.from || f.to) {
    p.set("datefield", f.dateField);
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
  }
  return p;
}

/** One line saying what the list is narrowed to — the export's cover sheet. */
export function describeOrderListFilter(f: OrderListFilter): string {
  const parts: string[] = [];
  if (f.search) parts.push(`Search: ${f.search}`);
  if (f.refSearch) parts.push(`PO / Quotation: ${f.refSearch}`);
  if (f.overdue) parts.push("Overdue only");
  if (f.over5) parts.push("Readiness over 5 days");
  if (f.await24) parts.push("Date awaited over 24 hours");
  if (f.pumpAwait3) parts.push("Date awaited over 3 days");
  if (f.pumpOver) parts.push("Readiness past 3 weeks (6 Non Standard)");
  if (f.packedUndispatched) parts.push(f.dept === "assembly" ? "Fully packed, not dispatched" : "Fully ready, packed, not dispatched");
  if (f.ready) parts.push("Ready to dispatch");
  if (f.stockSo) parts.push("Stock SO");
  if (f.noSlip) parts.push("Packed, no slip");
  if (f.slipNoPicture) parts.push("Packing slip without picture");
  if (f.onHold) parts.push(f.holdBy ? HOLD_BY_LABEL[f.holdBy] : "On hold");
  if (f.onlyBilling) parts.push("Only billing");
  if (f.sentPpc) parts.push(`Sent to PPC: ${f.sentPpc === "yes" ? "Yes" : "No"}`);
  if (f.packingTat?.length) parts.push(`Packing TAT: ${f.packingTat.map((v) => packingTatLabel(PACKING_TAT_FILTERS.find((t) => t.value === v)?.label ?? v, spareOnly(f.types))).join(", ")}`);
  if (f.alignmentTat?.length) parts.push(`Alignment TAT: ${f.alignmentTat.map((v) => ALIGNMENT_TAT_FILTERS.find((t) => t.value === v)?.label ?? v).join(", ")}`);
  if (f.dispatchTat?.length) parts.push(`Dispatch TAT: ${f.dispatchTat.map((v) => DISPATCH_TAT_FILTERS.find((t) => t.value === v)?.label ?? v).join(", ")}`);
  if (f.cvTat?.length) parts.push(`Central TAT: ${f.cvTat.map((v) => CV_TAT_FILTERS.find((t) => t.value === v)?.label ?? v).join(", ")}`);
  if (f.field) {
    const label = FIELD_FILTER_FIELDS.find((x) => x.column === f.field!.column)?.label ?? f.field.column;
    parts.push(`${label}: ${f.field.state === "filled" ? "filled" : "pending"}`);
  }
  if (f.versioned) parts.push(f.versioned === "yes" ? "Amended" : "Not amended");
  if (f.clearance.length) parts.push(`Clearance: ${f.clearance.join(", ")}`);
  if (f.holdReasons.length) parts.push(`Hold reason: ${f.holdReasons.join(", ")}`);
  if (f.accountsHold.length) parts.push(`Accounts hold: ${f.accountsHold.join(", ")}`);
  if (f.accountsHoldReasons.length) parts.push(`Accounts hold reason: ${f.accountsHoldReasons.join(", ")}`);
  if (f.dispatchHoldReasons?.length) parts.push(`Dispatch hold reason: ${f.dispatchHoldReasons.join(", ")}`);
  if (f.paymentTerms.length) parts.push(`Payment terms: ${f.paymentTerms.join(", ")}`);
  if (f.billModes.length) parts.push(`Bill mode: ${f.billModes.join(", ")}`);
  if (f.orderStatuses.length) parts.push(`Order status: ${f.orderStatuses.join(", ")}`);
  if (f.paymentStatuses.length) parts.push(`Payment status: ${f.paymentStatuses.join(", ")}`);
  if (f.categories.length) parts.push(`SO category: ${f.categories.join(", ")}`);
  if (f.dispatchStatuses.length) parts.push(`Dispatch status: ${f.dispatchStatuses.join(", ")}`);
  if (f.dispatchStages.length) parts.push(`Stage: ${f.dispatchStages.join(", ")}`);
  if (f.piStatuses?.length) parts.push(`PI status: ${f.piStatuses.join(", ")}`);
  if (f.basePlate?.length) parts.push(`Base plate: ${f.basePlate.join(", ")}`);
  if (f.woodenBox?.length) parts.push(`Wooden box: ${f.woodenBox.join(", ")}`);
  if (f.alignment?.length) parts.push(`Alignment: ${f.alignment.join(", ")}`);
  if (f.accountsStatuses?.length) parts.push(`Accounts status: ${f.accountsStatuses.join(", ")}`);
  if (f.packingStatuses.length) parts.push(`Packing: ${f.packingStatuses.join(", ")}`);
  if (f.pumpTypes.length) parts.push(`Pump type: ${f.pumpTypes.join(", ")}`);
  if (f.models.length) parts.push(`Model: ${f.models.join(", ")}`);
  if (f.internalModels.length) parts.push(`Internal model: ${f.internalModels.join(", ")}`);
  if (f.zones.length) parts.push(`Zone: ${f.zones.join(", ")}`);
  if (f.reps.length) parts.push(`Rep: ${f.reps.join(", ")}`);
  if (f.repAs) parts.push(f.repAs === "both" ? "As primary or secondary rep" : "As secondary rep");
  // A Rep Manager's own login: Rep above already says who.
  if (f.repTeam?.length && !f.repScope) parts.push(`Under Rep Manager: ${f.repTeam.join(", ")}`);
  if (f.markets.length) parts.push(`Market: ${f.markets.join(", ")}`);
  if (f.clients?.length) parts.push(`Client: ${f.clients.join(", ")}`);
  if (f.types.length) parts.push(`Type: ${f.types.join(", ")}`);
  if (f.dept) {
    const signed = SIGN_OFF_OPTIONS.find((o) => o.value === f.signOff)?.label;
    parts.push(
      [DEPT_FILTER_LABELS[f.dept], f.deptStatuses.join(" / "), signed?.toLowerCase()]
        .filter(Boolean)
        .join(" · ")
    );
  }
  for (const [k, v] of Object.entries(f.deptStatusMulti)) {
    if (v?.length) parts.push(`${LIST_DEPT_LABELS[k as ListDeptKey]}: ${v.join(" / ")}`);
  }
  if (f.from || f.to) {
    const field = ORDER_DATE_FIELDS.find((d) => d.value === f.dateField)?.label;
    parts.push(
      `${field}: ${f.from ?? "…"} to ${f.to ?? "…"}`
    );
  }
  return parts.length ? parts.join("  ·  ") : "All orders";
}

/**
 * The same filter read inside one department's own queue, where the
 * department is not a choice: it is pinned, so a status and a sign-off state
 * are validated against that department's vocabulary even though the URL
 * carries no `dept`.
 */
export function parseDeptFilter(
  get: (key: string) => string | undefined,
  dept: DeptFilterKey | null,
  opts: { noDispatchTarget?: boolean; stage?: "assembly" | "packing" } = {}
): OrderListFilter {
  const { stage, ...rest } = opts;
  return parseOrderListFilter((key) => {
    if (key === "dept") return dept ?? get(key);
    // Packing's TAT: on Packing's page, not Assembly's.
    if (key === "ptat" && dept === "assembly" && stage !== "packing") return undefined;
    // Alignment's TAT: on Assembly's page, not Packing's.
    if (key === "atat" && dept === "assembly" && stage !== "assembly") return undefined;
    // Packing slips without a picture: Packing's too.
    if (key === "nopic" && dept === "assembly" && stage !== "packing") return undefined;
    // Assembly's page or Packing's: only its own dates; another reads as its default.
    if (key === "datefield" && dept === "assembly" && stage) {
      const v = get(key);
      return v && (STAGE_DATE_FIELDS[stage] as readonly string[]).includes(v) ? v : STAGE_DATE_FIELDS[stage][0];
    }
    // A department's queue dates by the department's own target date, not the
    // order list's dispatch-target default — unless it has no target date at
    // all (Billing, Accounts), when the order's own date is the useful one.
    // An explicit choice still wins.
    if (key === "datefield" && dept) {
      // Planning reads by its readiness date; Assembly & Packing by its own
      // packing date — neither by a target.
      return (
        get(key) ??
        (dept === "assembly"
          ? "packing"
          : dept === "planning"
          ? "readiness"
          : dept === "drawing"
          ? "drg_readiness"
          : DEPT_VIEWS[dept].hasTarget && dept !== "dispatch"
            ? "dept_target"
            : "so_date")
      );
    }
    return get(key);
  }, { ...rest, pinnedDept: !!dept });
}

/** The Orders list's Spare / Pump toggle, from the URL's type: Spare unless it names a pump. */
export function ordersKind(typeParam: string | null | undefined): "spare" | "pump" {
  return /pump/i.test(typeParam ?? "") ? "pump" : "spare";
}

/** The filter narrowed to the toggle's kind — the list, its export and its PDF alike. */
export function withOrdersKind<F extends { types: string[] }>(filter: F, typeParam: string | null | undefined): F {
  return { ...filter, types: ordersKind(typeParam) === "pump" ? ["Pump", "ROLB"] : ["Spare"] };
}
