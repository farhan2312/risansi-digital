// Order Making's filter: who the SO is for (zone, rep, market), what it is
// (type, bill mode, bill type), when (SO date or PO date), how far its details
// are filled, and its order. Carried in the URL, like the other queues.
//
// Plain module (no server imports): the page, the filter bar and the query
// read one definition.

import { BILL_TYPE_OPTIONS, SPARE_TYPE_OPTIONS } from "@/lib/order-schema";
import { pickedCard } from "@/lib/kpis";
import { HOLD_BY, type HoldBy } from "@/lib/dept-status";
import { CHECKLIST_STATES, type ChecklistState } from "@/lib/so-checklist";
import {
  BILL_MODE_FILTER_OPTIONS,
  CLEARANCE_FILTER_OPTIONS,
  NOT_SET,
  SO_CATEGORY_FILTER_OPTIONS,
  type OrderListFilter,
} from "@/lib/order-list-filter";

export const BILL_TYPE_FILTER_OPTIONS = [...BILL_TYPE_OPTIONS.map((o) => o.value), NOT_SET];
export { BILL_MODE_FILTER_OPTIONS };
export { SO_CATEGORY_FILTER_OPTIONS };

/** A Spare SO's Spare type: Spare or Retrofit Spare (URL `sptype`). */
export const SPARE_TYPE_FILTER_OPTIONS = SPARE_TYPE_OPTIONS.map((o) => o.value);

// PO receiving date first: the default.
export const OM_DATE_FIELDS = [
  { value: "po_date", label: "PO receiving date" },
  { value: "so_date", label: "SO date" },
  { value: "cpo_date", label: "Purchase order date" },
  { value: "op_date", label: "SO sent to Operation" },
  { value: "versioned", label: "Amended date" },
] as const;
export type OmDateField = (typeof OM_DATE_FIELDS)[number]["value"];

/** The 48-hour TAT filter (PO Receiving Date + 2 days to SO Sent to Operation). URL `omtat`. */
export const OM_TAT_FILTERS = [
  { value: "met", label: "Met (sent within 48h)" },
  { value: "running", label: "Within 48h, not sent yet" },
  { value: "missed", label: "Missed (late or past it)" },
  { value: "pending_late", label: "Past 48h, not sent" },
  { value: "sent_late", label: "Sent after 48h" },
] as const;
export type OmTatFilter = (typeof OM_TAT_FILTERS)[number]["value"];

/** Sl. No., SO date, number of ECs or who it is assigned to (by name), either way ("-" = latest / most first). Default: newest Sl. No. first. */
export type OmSort =
  | "sl" | "-sl" | "so_date" | "-so_date" | "ecs" | "-ecs"
  | "po_received_date" | "-po_received_date" | "ec_sent_operation_date" | "-ec_sent_operation_date"
  | "assignee" | "-assignee" | "so_no" | "-so_no";
const SORTS: OmSort[] = [
  "so_no", "-so_no",
  "sl", "-sl", "so_date", "-so_date", "ecs", "-ecs",
  "po_received_date", "-po_received_date", "ec_sent_operation_date", "-ec_sent_operation_date",
  "assignee", "-assignee",
];

export type OrderMakingFilter = {
  /** What the summary cards count over: this filter less the card clicked (cardBaseGet). */
  kpiFilter?: OrderMakingFilter;
  /** The card clicked: the list is then exactly what it counted. */
  kpiPicked?: string | null;
  zones: string[];
  reps: string[];
  markets: string[];
  types: string[];
  billModes: string[];
  billTypes: string[];
  /** SO Category: Project / Regular order (NOT_SET: none chosen). */
  categories: string[];
  /** Spare SOs of these Spare types only: Spare / Retrofit Spare. */
  spareTypes: string[];
  dateField: OmDateField;
  from: string | null;
  to: string | null;
  missingOnly: boolean;
  /** On hold: by Order Making itself ("om"), by Central Visibility, Accounts or Dispatch, or by anyone ("all"). */
  hold: "om" | "all" | HoldBy | null;
  /** Whose SOs: Order Making SO member ids, and/or UNASSIGNED. */
  assignees: string[];
  /** The Sales Order details: still pending, or filled. */
  soState: "pending" | "filled" | null;
  /** SO Sent to Operation: its date entered (yes) or not (no). */
  sentOps: "yes" | "no" | null;
  /** SO Sent to PPC: its date entered (yes) or blank (no). */
  sentPpc: "yes" | "no" | null;
  /** SOs with a new version made (v1 on), or still on v0. URL `ver`. */
  versioned: "yes" | "no" | null;
  /** Central Visibility's Clear / Hold (blank counts as Clear). URL `clear`. */
  clearance: string[];
  /** Accounts' Hold / Clear / Not set. URL `ahold`. */
  accountsHold: string[];
  /** The SO checklist: its SO or PO part still to fill, either, or all done. */
  checklist: ChecklistState | null;
  /** The 48-hour TAT: met, still running, missed — past it and not sent yet, or sent past it. */
  tat: OmTatFilter | null;
  sort: OmSort | null;
};

/** The "nobody yet" choice in the Assigned to filter. */
export const UNASSIGNED = "none";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every parameter the filter owns — what "Clear all" empties. */
export const OM_FILTER_KEYS = ["zone", "rep", "market", "type", "bmode", "btype", "socat", "sptype", "datefield", "from", "to", "missing", "asg", "sos", "omhold", "sops", "ppc", "ver", "ckl", "omtat", "clear", "ahold"];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const list = (v: string | undefined) => [...new Set((v ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
const date = (v: string | undefined) => (v && ISO.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

export function parseOrderMakingFilter(get: (key: string) => string | undefined): OrderMakingFilter {
  let from = date(get("from"));
  let to = date(get("to"));
  if (from && to && from > to) [from, to] = [to, from];
  const sort = get("sort");
  return {
    kpiPicked: pickedCard(get),
    zones: list(get("zone")),
    reps: list(get("rep")),
    markets: list(get("market")),
    types: list(get("type")),
    billModes: list(get("bmode")).filter((v) => BILL_MODE_FILTER_OPTIONS.includes(v)),
    billTypes: list(get("btype")).filter((v) => BILL_TYPE_FILTER_OPTIONS.includes(v)),
    categories: list(get("socat")).filter((v) => SO_CATEGORY_FILTER_OPTIONS.includes(v)),
    spareTypes: list(get("sptype")).filter((v) => SPARE_TYPE_FILTER_OPTIONS.includes(v)),
    dateField: OM_DATE_FIELDS.find((d) => d.value === get("datefield"))?.value ?? "po_date",
    from,
    to,
    missingOnly: get("missing") === "1",
    hold: ["om", "all", ...HOLD_BY].includes(get("omhold") ?? "") ? (get("omhold") as "om" | "all" | HoldBy) : null,
    assignees: list(get("asg")).filter((v) => v === UNASSIGNED || UUID.test(v)),
    soState: get("sos") === "pending" || get("sos") === "filled" ? (get("sos") as "pending" | "filled") : null,
    sentOps: get("sops") === "yes" || get("sops") === "no" ? (get("sops") as "yes" | "no") : null,
    sentPpc: get("ppc") === "yes" || get("ppc") === "no" ? (get("ppc") as "yes" | "no") : null,
    versioned: get("ver") === "yes" || get("ver") === "no" ? (get("ver") as "yes" | "no") : null,
    clearance: list(get("clear")).filter((v) => CLEARANCE_FILTER_OPTIONS.includes(v)),
    accountsHold: list(get("ahold")).filter((v) => v === "Hold" || v === "Clear" || v === NOT_SET),
    checklist: CHECKLIST_STATES.find((s) => s.value === get("ckl"))?.value ?? null,
    tat: OM_TAT_FILTERS.find((t) => t.value === get("omtat"))?.value ?? null,
    sort: SORTS.includes(sort as OmSort) ? (sort as OmSort) : null,
  };
}

export function isOrderMakingFiltered(f: OrderMakingFilter): boolean {
  return !!(
    f.zones.length ||
    f.reps.length ||
    f.markets.length ||
    f.types.length ||
    f.billModes.length ||
    f.billTypes.length ||
    f.categories.length ||
    f.spareTypes.length ||
    f.from ||
    f.to ||
    f.missingOnly ||
    f.hold ||
    f.assignees.length ||
    f.soState ||
    f.sentOps ||
    f.sentPpc ||
    f.versioned ||
    f.clearance.length ||
    f.accountsHold.length ||
    f.checklist ||
    f.tat
  );
}

/**
 * The facets the shared orders-list filter already knows how to put into SQL
 * — zone, rep, market, type, bill mode and an SO-date range. Bill type and a
 * PO-date range are Order Making's own (see listOrdersForOrderMaking).
 */
export function sharedFacets(f: OrderMakingFilter): OrderListFilter {
  return {
    search: "",
    zones: f.zones,
    reps: f.reps,
    markets: f.markets,
    types: f.types,
    dept: null,
    deptStatuses: [],
    deptStatusMulti: {},
    signOff: null,
    dateField: "so_date",
    from: f.dateField === "so_date" ? f.from : null,
    to: f.dateField === "so_date" ? f.to : null,
    overdue: false,
    ready: false,
    noSlip: false,
    onHold: false,
    onlyBilling: false,
    field: null,
    paymentTerms: [],
    billModes: f.billModes,
    orderStatuses: [],
    paymentStatuses: [],
    categories: [],
    pumpTypes: [],
    models: [],
    internalModels: [],
    dispatchStatuses: [],
    dispatchStages: [],
    packingStatuses: [],
    versioned: f.versioned,
    clearance: f.clearance,
    holdReasons: [],
    accountsHold: f.accountsHold,
    accountsHoldReasons: [],
  };
}
