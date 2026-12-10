// The department-status filter on the orders list. Plain module (no server
// imports) so the client filter controls and the SQL that backs them agree on
// one list of departments and states.
//
// The states are the department's real vocabulary — Drawing is "Approved" or
// "Issued to Client", Accounts carries the actual payment status — not a
// flattened done/pending. They mirror getOrderDeptStatus, the same rules the
// "Departments" popup shows, so filtering to "Drawing / Approved" lists exactly
// the SOs whose popup says Approved.

import {
  LOT_DISPATCH_PENDING,
  PAYMENT_STATUS_OPTIONS,
  PUMP_PLANNING_STATUSES,
  SPARE_PLANNING_STATUSES,
} from "@/lib/order-schema";

export const DEPT_FILTER_KEYS = [
  "drawing",
  "purchase",
  "quality",
  "planning",
  "assembly",
  "billing",
  "accounts",
  "dispatch",
] as const;

export type DeptFilterKey = (typeof DEPT_FILTER_KEYS)[number];

export const DEPT_FILTER_LABELS: Record<DeptFilterKey, string> = {
  drawing: "Drawing",
  purchase: "Purchase",
  quality: "Quality",
  planning: "Planning",
  assembly: "Assembly & Packing",
  billing: "Proforma Invoice",
  accounts: "Accounts",
  dispatch: "Dispatch",
};

/** Nothing recorded yet. Every department offers it. */
export const PENDING = "Pending";
/**
 * Central Visibility has put the SO on hold: every department reads Hold
 * until it is cleared (Dispatch's own Hold, too).
 */
export const HOLD = "Hold";

/**
 * Who put an SO on hold, as its hold cards and the hold filter name them.
 * Order Making's ("om") only on the Orders list and Order Making's page; the
 * departments show the other three (HOLD_BY).
 */
export type HoldBy = "om" | "cv" | "accounts" | "dispatch";
export const HOLD_BY: readonly HoldBy[] = ["cv", "accounts", "dispatch"];
export const HOLD_BY_LABEL: Record<HoldBy, string> = { om: "Order Making hold", cv: "CV hold", accounts: "Accounts hold", dispatch: "Dispatch hold" };

/** The SO (alias o) on one kind of hold. */
export function holdBySql(by: HoldBy, o = "o"): string {
  if (by === "om") return `COALESCE(${o}.om_status, '') = 'Hold'`;
  if (by === "cv") return `COALESCE(${o}.clearance_status, '') = 'Hold'`;
  if (by === "accounts") return `COALESCE(${o}.accounts_hold_status, '') = 'Hold'`;
  return `COALESCE(${o}.status_override, '') = 'Hold'`;
}

/**
 * The SO is on hold (alias o). In every department: by Central Visibility,
 * Accounts or Dispatch (its dispatch status Hold). Order Making's own hold
 * counts only on the Orders list and Order Making's page — no department sees
 * an SO Order Making holds. The SO hold card and filter; a held SO counts as
 * no department's Open or Pending.
 */
export function soHoldSql(o = "o", dept?: string | null): string {
  const om = !dept || dept === "order_making";
  const others = dept === "order_making" ? "" : ` OR ${holdBySql("accounts", o)} OR ${holdBySql("dispatch", o)}`;
  return `(${holdBySql("cv", o)}${om ? ` OR COALESCE(${o}.om_status, '') = 'Hold'` : ""}${others})`;
}

/**
 * The holds that keep an SO out of a department's Open / Pending: Order
 * Making's (where it counts), Accounts' and Dispatch's. Central Visibility's
 * hold is a badge only — the department's status stays what its work says.
 */
export function soWorkHoldSql(o = "o", dept?: string | null): string {
  const om = !dept || dept === "order_making";
  const parts = [
    ...(om ? [`COALESCE(${o}.om_status, '') = 'Hold'`] : []),
    ...(dept === "order_making" ? [] : [holdBySql("accounts", o), holdBySql("dispatch", o)]),
  ];
  return parts.length ? `(${parts.join(" OR ")})` : "FALSE";
}

/** `expr IN values`, a held SO (alias o) left out of the open words. */
export function inListNotHeld(expr: string, values: string[], open: string[], o: string, dept: string): string {
  const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const list = `${expr} IN (${values.map(lit).join(", ")})`;
  return values.some((v) => open.includes(v))
    ? `(${list} AND (${expr} NOT IN (${open.map(lit).join(", ")}) OR NOT ${soWorkHoldSql(o, dept)}))`
    : list;
}
/**
 * Planning's Status filter also reads Assembly & Packing on the same EC, so
 * "Fully ready" splits into packed and not packed yet.
 */
export const PLANNING_PACKING_OPTIONS = ["Partially packed", "Fully packed", "Not packed"];
/**
 * …and on a Pump SO, Assembly & Packing's own SO statuses, as its page reads
 * them (lib/assembly): assembly, then packing.
 */
export const PLANNING_PUMP_ASSEMBLY_OPTIONS = ["Not assembled", "Partial assembled", "Fully assembled"];
export const PLANNING_PUMP_PACKING_OPTIONS = ["Not packed", "Partially packed", "Fully packed"];
/** Planning says "Not assembled" / "Not packed" for Assembly & Packing's "… pending". */
export const PLANNING_PUMP_STAGE_STATUS: Record<string, string> = {
  "Not assembled": "Assembly pending",
  "Not packed": "Packing pending",
};
/** The Assembly & Packing choices Planning's Status filter offers for these order types. */
export function planningPackingOptions(types: string[]): string[] {
  const pump = types.length > 0 && types.every((t) => /^(pump|rolb)$/i.test(t));
  return pump ? [...PLANNING_PUMP_ASSEMBLY_OPTIONS, ...PLANNING_PUMP_PACKING_OPTIONS] : PLANNING_PACKING_OPTIONS;
}
/** An SO Dispatch does not have yet: no numbered packing slip. The Orders list's, not Dispatch's own. */
export const NOT_AT_DISPATCH = "Not at Dispatch yet";
/** Proforma Invoice: no PI raised yet and Planning has no readiness date for the SO (Date awaited). */
export const READINESS_AWAITED = "Readiness date awaited";
/** The department has nothing to do on this order at all. */
export const NOT_APPLICABLE = "N/A";

const values = (list: { value: string }[]) => list.map((o) => o.value);

/** Assembly & Packing's words for a Pump SO: assembly until its packing starts, then packing. */
export const PUMP_ASSEMBLY_WORDS = ["Assembly pending", "Partial assembled", "Fully assembled", "Partially packed", "Fully packed"];
/** …and for a Spare SO: its lots being packed, then partly or fully packed. */
export const SPARE_ASSEMBLY_WORDS = ["Pending", "Partially packed", "Fully packed"];
/** The Orders list's Assembly on its own: a Pump SO's assembly (a Spare has none). */
export const ASSEMBLY_ONLY_WORDS = ["Assembly pending", "Partial assembled", "Fully assembled"];
/** …and its Packing: a Pump's not started yet, either's being packed, then partly or fully packed. */
export const PACKING_WORDS = ["Packing pending", "Pending", "Partially packed", "Fully packed"];

/**
 * The Orders list's departments, where Assembly and Packing are two (one
 * team, the Assembly & Packing team, works both): its Departments filter and
 * its column headers.
 */
export const LIST_DEPT_KEYS = ["drawing", "purchase", "quality", "planning", "assembly", "packing", "billing", "accounts", "dispatch"] as const;
export type ListDeptKey = (typeof LIST_DEPT_KEYS)[number];
export const LIST_DEPT_LABELS: Record<ListDeptKey, string> = { ...DEPT_FILTER_LABELS, assembly: "Assembly", packing: "Packing" };

/**
 * A department's statuses on the Orders list: Assembly a Pump's assembly
 * alone (a Spare has none), Packing its own. Elsewhere (the team's pages)
 * Assembly keeps both, as statusesFor.
 */
export function listStatusesFor(dept: ListDeptKey, types: string[] = []): string[] {
  const pump = types.length === 0 || types.some((t) => /^(pump|rolb)$/i.test(t.trim()));
  if (dept === "assembly") return pump ? [...ASSEMBLY_ONLY_WORDS] : [];
  const spare = types.length === 0 || types.some((t) => t.trim().toLowerCase() === "spare");
  // "Packing pending" is a Pump's word, "Pending" a Spare's.
  if (dept === "packing") return PACKING_WORDS.filter((w) => (w !== "Packing pending" || pump) && (w !== "Pending" || spare));
  return statusesFor(dept, types);
}

const DEPT_STATUSES: Record<DeptFilterKey, string[]> = {
  // The words each department's tag on the Orders list shows. Drawing: the
  // GAD's status until the EC's drawings are all done (Closed); once the GAD
  // is issued to Planning, its curve or parts still to come.
  drawing: [PENDING, "Sent to client – approval pending", "Resubmit", "Approved by client", "Curve / parts pending", "Closed", NOT_APPLICABLE],
  // Open until every bought-out item is in hand, as Purchase's page says.
  purchase: ["Open", "Closed", NOT_APPLICABLE],
  // The EC's QC documents, as Quality's page reads them.
  quality: ["Awaiting alignment", PENDING, "Partially submitted", "Fully submitted", NOT_APPLICABLE],
  // Whichever of pump/spare/free-text status the EC carries.
  // No Pending: a Spare starts at Date awaited, a Pump at its first status.
  // The SO's own Planning status (an SO is planned as one).
  planning: [...PUMP_PLANNING_STATUSES],
  // A Pump: its assembly, then its packing, as Assembly & Packing's page.
  // A Spare: its lots to be packed (Pending), then partly or fully packed.
  assembly: [...PUMP_ASSEMBLY_WORDS, ...SPARE_ASSEMBLY_WORDS.filter((w) => !PUMP_ASSEMBLY_WORDS.includes(w))],
  // Which one depends on the SO's Bill Type — a Challan order never gets a PI.
  // N/A is the paid-after-receipt case: no PI is due at all.
  // PIs raised against the SO's payment terms — After Receipt lines are not
  // counted (no PI is raised for them); N/A when every line is After Receipt.
  // Readiness date awaited: Pending while Planning still says Date awaited.
  billing: ["Fully raised", "Partially raised", PENDING, READINESS_AWAITED, NOT_APPLICABLE],
  accounts: [...values(PAYMENT_STATUS_OPTIONS), PENDING, NOT_APPLICABLE],
  // "Pending" is itself a stored dispatch status, so it covers both a blank
  // column and an explicit Pending rather than appearing twice.
  // Dispatch's own words only: a cancelled or diverted SO is out of its queue.
  // …and, on the Orders list, an SO Dispatch does not have yet (no numbered
  // packing slip) — to see what is assembled or packed but not handed over.
  dispatch: ["Fully dispatch", "LOT dispatch", LOT_DISPATCH_PENDING, HOLD, PENDING, NOT_AT_DISPATCH],
};

/**
 * Departments whose work does not vary by customer: they make, check, plan and
 * pack to dates and statuses, so zone, rep, market and order type are noise on
 * their queues. The commercial departments keep them.
 */
export const DEPTS_WITHOUT_PARTY: ReadonlySet<DeptFilterKey> = new Set<DeptFilterKey>([
  "planning",
  "purchase",
  "quality",
  "assembly",
]);

/**
 * A department's statuses. Planning's words differ for a Pump and a Spare, so
 * with exactly one of those types chosen it offers only that type's.
 */
export function statusesFor(dept: DeptFilterKey, types: string[] = []): string[] {
  if (dept === "planning" && types.length === 1) {
    const t = types[0].trim().toLowerCase();
    if (t === "spare") return [...SPARE_PLANNING_STATUSES];
    if (t === "pump" || t === "rolb") return [...PUMP_PLANNING_STATUSES];
  }
  // Assembly & Packing: a Pump's words or a Spare's, when only one kind is shown.
  if (dept === "assembly" && types.length > 0) {
    const spare = types.some((t) => t.trim().toLowerCase() === "spare");
    const pump = types.some((t) => /^(pump|rolb)$/i.test(t.trim()));
    if (spare && !pump) return [...SPARE_ASSEMBLY_WORDS];
    if (pump && !spare) return [...PUMP_ASSEMBLY_WORDS];
  }
  // Central Visibility's hold is a badge, not a status: only Dispatch and Planning have a Hold (their own).
  const list = DEPT_STATUSES[dept];
  if (dept === "dispatch") return list.includes(HOLD) ? list : [...list, HOLD];
  if (dept === "planning") return list;
  return list.filter((s) => s !== HOLD);
}

/** Drawing…Assembly are tracked per EC; the rest sit on the SO. */
export function isPerEcDept(dept: DeptFilterKey): boolean {
  return dept !== "billing" && dept !== "accounts" && dept !== "dispatch";
}

/**
 * Nothing is outstanding on a row: every department is either done or not
 * involved. One rule, so the green "Complete" row on the pipeline and the one
 * on the order overview mean the same thing — and so a department that has
 * nothing to do (Purchase on a no-BOI order) never holds a row back.
 *
 * Callers pass what each department says about the row: the pipeline reads it
 * from DEPT_VIEWS, the overview from the status cells.
 */
export function allDeptsSettled(depts: { done: boolean; na: boolean }[]): boolean {
  return depts.length > 0 && depts.every((d) => d.done || d.na);
}
