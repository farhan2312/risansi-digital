// The Dispatch Plan's filters, date range and sort, read from the URL. Plain
// module: the filter bar (browser) and the page (server) read one definition.

import { BASE_PLATE_STATUSES, SO_ASSEMBLY_STATUSES, SO_PACKING_STATUSES, WOODEN_BOX_STATUSES } from "@/lib/assembly";
import type { DispatchPlanRow } from "@/lib/dispatch-plan";
import { BILL_MODE_OPTIONS } from "@/lib/order-schema";
import { parseRepAs, secondaryRepNames, type RepAsChoice } from "@/lib/rep-sql";

/** The SO's Bill Mode as it reads ("Billing / Tax Invoice", "Challan / FR"), or Not set. */
export const billModeWord = (r: Pick<DispatchPlanRow, "bill_mode">) =>
  BILL_MODE_OPTIONS.find((o) => o.value === (r.bill_mode ?? "").trim())?.label ?? ((r.bill_mode ?? "").trim() || "Not set");

export const NOT_SET = "Not set";

export const DP_OPTIONS = {
  rdy: ["Fully ready", "Partially ready", "In plan", "In plan · overdue"],
  boi: ["No BOI", "All in hand", "To arrive"],
  hold: ["Dispatch hold", "Accounts hold", "Not held"],
  /** Central Visibility's To Be Dispatch Date against today. */
  tbd: ["Past date", "Next 7 days", "Later", "Not set"],
  asm: SO_ASSEMBLY_STATUSES,
  pkg: SO_PACKING_STATUSES,
  bp: ["No", NOT_SET, ...BASE_PLATE_STATUSES],
  wb: ["No", NOT_SET, ...WOODEN_BOX_STATUSES],
} as const;

/** The dates the range can read, the first the default. */
export const DP_DATE_FIELDS = [
  { value: "dispatch_target", label: "Dispatch Target" },
  { value: "final_target", label: "To Be Dispatch Date" },
  { value: "readiness", label: "PPC Readiness" },
  { value: "asm_plan", label: "Assembly Plan Date" },
  { value: "pkg_plan", label: "Packing Plan Date" },
  { value: "so_date", label: "SO Date" },
  { value: "ppc", label: "SO Sent to PPC" },
] as const;

/** Every URL key the bar sets: Clear all clears them. */
export const DP_KEYS = ["rdy", "tbd", "boi", "hold", "asm", "pkg", "bp", "wb", "rep", "repas", "bm", "st", "df", "from", "to"] as const;

export type DispatchPlanFilter = {
  rdy: string[];
  tbd: string[];
  boi: string[];
  hold: string[];
  asm: string[];
  pkg: string[];
  bp: string[];
  wb: string[];
  rep: string[];
  /** Which of the SO's reps the Rep filter reads: unset, the primary only (the default); both, either; secondary, the secondary only. */
  repas?: RepAsChoice;
  /** Bill Mode, as it reads (billModeWord). */
  bm: string[];
  st: string[];
  df: string;
  from: string | null;
  to: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const list = (v: string | undefined, allowed?: readonly string[]) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && (!allowed || allowed.includes(x)));

export function parseDispatchPlanFilter(get: (key: string) => string | undefined): DispatchPlanFilter {
  const df = get("df");
  const from = get("from") ?? "";
  const to = get("to") ?? "";
  return {
    rdy: list(get("rdy"), DP_OPTIONS.rdy),
    tbd: list(get("tbd"), DP_OPTIONS.tbd),
    boi: list(get("boi"), DP_OPTIONS.boi),
    hold: list(get("hold"), DP_OPTIONS.hold),
    asm: list(get("asm"), DP_OPTIONS.asm),
    pkg: list(get("pkg"), DP_OPTIONS.pkg),
    bp: list(get("bp"), DP_OPTIONS.bp),
    wb: list(get("wb"), DP_OPTIONS.wb),
    rep: list(get("rep")),
    repas: parseRepAs(get("repas")),
    bm: list(get("bm")),
    st: list(get("st")),
    df: DP_DATE_FIELDS.some((f) => f.value === df) ? (df as string) : DP_DATE_FIELDS[0].value,
    from: DAY.test(from) ? from : null,
    to: DAY.test(to) ? to : null,
  };
}

/** The readiness date the row reads: a Fully ready SO's readiness date, else its In plan date. */
const readinessOf = (r: DispatchPlanRow) => (r.fully_ready ? r.ready_date : r.partial_ready ? r.partial_date ?? r.plan_date : r.plan_date);

/** A row's date by its key — for the range and for sorting. */
export function dateOf(r: DispatchPlanRow, key: string): string | null {
  switch (key) {
    case "dispatch_target":
      return r.dispatch_target;
    case "final_target":
      return r.to_be_dispatch;
    case "readiness":
      return readinessOf(r);
    case "so_date":
      return r.so_date;
    // Not a date: the SO No., compared in number order below.
    case "so_no":
      return r.so_no;
    case "po_date":
      return r.po_date;
    case "ppc":
      return r.ppc_date;
    // Assembly and packing: when it was done (their plan dates have their own columns).
    case "asm":
      return r.assembly.last;
    case "pkg":
      return r.packing.last;
    // The next planned assembly or packing, still to be done.
    case "asm_plan":
      return r.assembly.next ?? r.assembly.planned;
    case "pkg_plan":
      return r.packing.next ?? r.packing.planned;
    default:
      return null;
  }
}

export const DP_SORT_KEYS = ["so_no", "so_date", "po_date", "ppc", "readiness", "asm", "asm_plan", "pkg", "pkg_plan", "dispatch_target", "final_target"];

export const readinessWord = (r: DispatchPlanRow, today: string) =>
  r.fully_ready ? "Fully ready" : r.partial_ready ? "Partially ready" : r.plan_date && r.plan_date < today ? "In plan · overdue" : "In plan";
/** The Status column's word: Dispatch's hold, Not at Dispatch yet (no numbered packing slip), else the status. */
export const NOT_AT_DISPATCH_WORD = "Not at Dispatch yet";
export const dispatchWord = (r: DispatchPlanRow) => (r.dispatch_hold ? "Dispatch hold" : !r.in_dispatch ? NOT_AT_DISPATCH_WORD : r.status);
export const boiWord = (r: DispatchPlanRow) => (r.boi_total === 0 ? "No BOI" : r.boi_in_hand >= r.boi_total ? "All in hand" : "To arrive");
export const plateWord = (r: DispatchPlanRow) =>
  r.alignment.base_plate === "Yes" ? r.alignment.base_plate_status || "Pending" : r.alignment.base_plate === "No" ? "No" : NOT_SET;
/** Central Visibility's To Be Dispatch Date against today (the earliest of its lots'): passed, within the next 7 days, later, or not set. */
export function tbdWord(r: DispatchPlanRow, today: string): string {
  const d = r.to_be_dispatch;
  if (!d) return "Not set";
  if (d < today) return "Past date";
  const week = new Date(`${today}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  return d <= week.toISOString().slice(0, 10) ? "Next 7 days" : "Later";
}
/** The holds an SO is on, as the Hold filter reads them (none: Not held). */
export const holdWords = (r: DispatchPlanRow): string[] =>
  r.dispatch_hold || r.accounts_hold ? [...(r.dispatch_hold ? ["Dispatch hold"] : []), ...(r.accounts_hold ? ["Accounts hold"] : [])] : ["Not held"];

/** The SO's wooden box: all received, all pending, else in plan (as Assembly & Packing reads it). */
const boxWord = (r: DispatchPlanRow) => {
  if (r.alignment.wooden_box === "No") return "No";
  if (r.alignment.wooden_box !== "Yes") return NOT_SET;
  const st = (r.alignment.wooden_boxes ?? []).map((b) => b.status || "Pending");
  if (st.length === 0 || st.every((s) => s === "Pending")) return "Pending";
  return st.every((s) => s === "Received") ? "Received" : "In plan";
};

export function applyDispatchPlanFilter(rows: DispatchPlanRow[], f: DispatchPlanFilter, today: string): DispatchPlanRow[] {
  const any = (picked: string[], v: string | null) => picked.length === 0 || (v != null && picked.includes(v));
  return rows.filter((r) => {
    if (!any(f.rdy, readinessWord(r, today))) return false;
    if (!any(f.tbd, tbdWord(r, today))) return false;
    if (!any(f.boi, boiWord(r))) return false;
    if (f.hold.length && !holdWords(r).some((h) => f.hold.includes(h))) return false;
    if (!any(f.asm, r.assembly.status)) return false;
    if (!any(f.pkg, r.packing.status)) return false;
    if (!any(f.bp, plateWord(r))) return false;
    if (!any(f.wb, boxWord(r))) return false;
    if (f.rep.length) {
      // Its primary rep, unless "Rep as" asks for either or the secondary.
      const primary = r.reps?.trim() ? [r.reps.trim()] : [];
      const secondary = secondaryRepNames(r.secondary_reps);
      const names = f.repas === "both" ? [...primary, ...secondary] : f.repas === "secondary" ? secondary : primary;
      if (!names.some((n) => f.rep.includes(n))) return false;
    }
    if (!any(f.bm, billModeWord(r))) return false;
    if (!any(f.st, dispatchWord(r))) return false;
    if (f.from || f.to) {
      const d = dateOf(r, f.df);
      if (!d) return false;
      if (f.from && d < f.from) return false;
      if (f.to && d > f.to) return false;
    }
    return true;
  });
}

/** Sorted by a date column (key, or -key descending); no date last either way. */
export function sortDispatchPlan(rows: DispatchPlanRow[], sort: string | undefined): DispatchPlanRow[] {
  const desc = !!sort?.startsWith("-");
  const key = sort?.replace(/^-/, "") ?? "";
  if (!DP_SORT_KEYS.includes(key)) return rows;
  return [...rows].sort((a, b) => {
    const x = dateOf(a, key);
    const y = dateOf(b, key);
    if (!x && !y) return a.sl_no - b.sl_no;
    if (!x) return 1;
    if (!y) return -1;
    // In number order: SO26/1/943 before SO26/1/1486 (dates compare as they did).
    const cmp = (p: string, q: string) => p.localeCompare(q, undefined, { numeric: true });
    return (desc ? cmp(y, x) : cmp(x, y)) || a.sl_no - b.sl_no;
  });
}

export function dispatchPlanFiltered(f: DispatchPlanFilter): boolean {
  return (
    [f.rdy, f.tbd, f.boi, f.hold, f.asm, f.pkg, f.bp, f.wb, f.rep, f.bm, f.st].some((l) => l.length > 0) || !!f.from || !!f.to
  );
}
