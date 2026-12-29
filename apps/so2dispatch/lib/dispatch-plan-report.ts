import "server-only";
import { listDispatchPlan, type DispatchPlanLot, type DispatchPlanRow, type DispatchPlanStage } from "@/lib/dispatch-plan";
import { boiStatus } from "@/lib/dept-view";
import { LOT_DISPATCH_PENDING, termPaymentStatus } from "@/lib/order-schema";
import { day, type ReportSheet, type SheetCell, type Tone } from "@/lib/planning-report-sheet";
import {
  DP_DATE_FIELDS,
  applyDispatchPlanFilter,
  billModeWord,
  boiWord,
  dispatchWord,
  parseDispatchPlanFilter,
  plateWord,
  readinessWord,
  sortDispatchPlan,
  tbdWord,
  type DispatchPlanFilter,
} from "@/lib/dispatch-plan-filter";

export const dispatchPlanToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** What the search reads: the SO, rep, zone, PO, PIs, its ECs and models, and its BOI items. */
const haystack = (r: DispatchPlanRow) =>
  [r.so_no, r.reps, r.secondary_reps, r.zone, r.po_no, ...r.pi_docs.map((p) => (p.pi_no == null ? null : String(p.pi_no))), ...r.ecs.flatMap((e) => [e.ec_no, e.model_no]), ...r.boi_items.map((b) => b.name)]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

/**
 * The plan as a URL selects it — the page's and its report's one reading:
 * Pump or Spare (type), the search, then the filter bar and its date range,
 * then the sort.
 */
export async function selectDispatchPlan(get: (key: string) => string | undefined) {
  const spare = get("type") === "spare";
  const q = (get("q") ?? "").trim().toLowerCase();
  const now = dispatchPlanToday();
  const searched = (await listDispatchPlan(spare ? "spare" : "pump")).filter((r) => !q || haystack(r).includes(q));
  const filter = parseDispatchPlanFilter(get);
  const rows = sortDispatchPlan(applyDispatchPlanFilter(searched, filter, now), get("sort"));
  return { spare, q, now, filter, searched, rows };
}

/** The filters picked, the date range and the search, in a line for the report's head. */
export function describeDispatchPlanFilter(f: DispatchPlanFilter, q: string, spare: boolean): string {
  const lists: [string, string[]][] = [
    ["Readiness", f.rdy],
    ["To be dispatch", f.tbd],
    ...(spare
      ? []
      : ([
          ["BOI", f.boi],
          ["Base plate", f.bp],
          ["Wooden box", f.wb],
          ["Assembly", f.asm],
        ] as [string, string[]][])),
    ["Packing", f.pkg],
    ["Hold", f.hold],
    [f.repas === "both" ? "Rep (primary or secondary)" : f.repas === "secondary" ? "Rep (secondary)" : "Rep", f.rep],
    ["Bill mode", f.bm],
    ["Status", f.st],
  ];
  const range =
    f.from || f.to
      ? `${DP_DATE_FIELDS.find((d) => d.value === f.df)?.label ?? "Date"}: ${f.from ? day(f.from) : "…"} – ${f.to ? day(f.to) : "…"}`
      : "";
  return [...lists.filter(([, v]) => v.length).map(([k, v]) => `${k}: ${v.join(", ")}`), range, q && `Search: ${q}`].filter(Boolean).join("  ·  ");
}

/** "30% Advance Against PI · 45 days": a payment term line as it reads. */
function termText(t: Record<string, unknown>): string {
  const pct = String(t.percent ?? "").trim();
  return [[pct ? `${Number(pct)}%` : "", String(t.term ?? "").trim() || "—"].filter(Boolean).join(" "), String(t.days ?? "").trim() ? `${String(t.days).trim()} days` : ""]
    .filter(Boolean)
    .join(" · ");
}

/** Each payment term with its payment status (the PI's, else the term line's). */
function termsText(r: DispatchPlanRow): string {
  const piFor = new Map(r.pi_docs.filter((p) => p.payment_term_id).map((p) => [String(p.payment_term_id), p]));
  return r.term_lines
    .map((t) => {
      const pi = piFor.get(String(t.id ?? ""));
      const status = String((pi ? pi.pi_payment_status : termPaymentStatus(t)) ?? "").trim();
      return `${termText(t)} — ${status || "—"}`;
    })
    .join("\n");
}

const stageTone = (status: string): Tone => (/^fully/i.test(status) ? "green" : /^partial/i.test(status) ? "blue" : "amber");

/** Assembly's or Packing's word, with when it was last done. */
const stageText = (st: DispatchPlanStage) => [st.status, st.last && `Done ${day(st.last)}`].filter(Boolean).join("\n");

/** The plan date the page shows: the next still to be done (overdue once past), else the last planned. */
function planDate(st: DispatchPlanStage, now: string): [string, Tone | null] {
  if (/^fully/i.test(st.status) || !st.next) return [day(st.planned), null];
  return st.next < now ? [`${day(st.next)}\noverdue`, "red"] : [day(st.next), null];
}

function readinessCell(r: DispatchPlanRow, now: string): [string, Tone] {
  const word = readinessWord(r, now);
  if (r.fully_ready) return [[word, day(r.ready_date)].filter(Boolean).join("\n"), "green"];
  if (r.partial_ready)
    return [[word, day(r.partial_date), r.plan_date && `Rest in plan ${day(r.plan_date)}${r.plan_date < now ? " (overdue)" : ""}`].filter(Boolean).join("\n"), "blue"];
  return [[word, day(r.plan_date)].filter(Boolean).join("\n"), r.plan_date && r.plan_date < now ? "red" : "amber"];
}

function boiCell(r: DispatchPlanRow, now: string): [string, Tone | null] {
  if (r.boi_total === 0) return ["No BOI", "muted"];
  const pending = r.boi_total - r.boi_in_hand;
  const many = r.ecs.length > 1;
  const items = r.boi_items.map((b) => {
    const st = boiStatus(b);
    const got = st.tone === "done";
    const date = got ? b.receipt_date : b.expected_receipt_date;
    const late = !got && !!date && date < now;
    return `${b.name || "BOI item"}${b.boi_qty ? ` ×${b.boi_qty}` : ""}${many && b.ec_no ? ` · ${b.ec_no}` : ""} — ${st.label}${date ? ` · ${got ? "" : "exp. "}${day(date)}${late ? " (late)" : ""}` : ""}`;
  });
  return [[pending === 0 ? `All ${r.boi_total} in hand` : `${pending} of ${r.boi_total} to arrive`, ...items].join("\n"), pending === 0 ? "green" : "amber"];
}

function plateCell(a: DispatchPlanRow["alignment"]): [string, Tone | null] {
  if (a.base_plate !== "Yes") return [a.base_plate === "No" ? "No" : "Not set", "muted"];
  const status = a.base_plate_status || "Pending";
  const steps = a.base_plate_steps.filter((s) => s.status !== a.base_plate_status).map((s) => `${s.status} ${day(s.date)}`.trim());
  return [[[status, day(a.base_plate_date)].filter(Boolean).join(" "), ...steps].join("\n"), status === "Manufactured" ? "green" : "amber"];
}

function boxCell(a: DispatchPlanRow["alignment"]): [string, Tone | null] {
  if (a.wooden_box !== "Yes") return [a.wooden_box === "No" ? "No" : "Not set", "muted"];
  const boxes = a.wooden_boxes ?? [];
  if (boxes.length === 0) return ["Pending", "amber"];
  const lines = boxes.map(
    (b) =>
      `${b.source}: ${b.status || "Pending"} · Req ${b.required_qty ?? 0} · Stock ${b.stock_qty ?? 0}${b.status === "Received" && b.received_date ? ` · ${day(b.received_date)}` : ""}`
  );
  return [lines.join("\n"), boxes.every((b) => b.status === "Received") ? "green" : "amber"];
}

function statusCell(r: DispatchPlanRow): [string, Tone | null] {
  if (r.dispatch_hold) return [["Dispatch hold", r.hold_reason].filter(Boolean).join("\n"), "red"];
  if (!r.in_dispatch) return [dispatchWord(r), "muted"];
  const word = r.status === "LOT dispatch" ? "Lot dispatch" : r.status === LOT_DISPATCH_PENDING ? "Lot dispatch - Pending" : r.status;
  return [word, r.status.startsWith("LOT dispatch") ? "blue" : "amber"];
}

/** A lot's readiness: Planning's word and its date (In plan past today, overdue). */
function lotReadinessCell(l: DispatchPlanLot, now: string): [string, Tone] {
  if (l.status === "Fully ready") return [["Fully ready", day(l.ready_date)].filter(Boolean).join("\n"), "green"];
  if (l.status === "Partial ready") return [["Partially ready", day(l.ready_date)].filter(Boolean).join("\n"), "blue"];
  const overdue = !!l.ready_date && l.ready_date < now;
  return [[overdue ? "In plan · overdue" : "In plan", day(l.ready_date)].filter(Boolean).join("\n"), overdue ? "red" : "amber"];
}

/** A lot's stage: its status, the day done (and aligned, for assembly). */
function lotStageCell(st: DispatchPlanLot["packing"], extra: string[] = []): [string, Tone] {
  const tone: Tone = st.status === "Assembled" || st.status === "Packed" ? "green" : /^partial/i.test(st.status) ? "blue" : "amber";
  return [[st.status, st.done && `Done ${day(st.done)}`, ...extra].filter(Boolean).join("\n"), tone];
}

/** A lot's plan date for a stage: overdue once past and not done. */
function lotPlanCell(st: DispatchPlanLot["packing"], now: string): [string, Tone | null] {
  if (!st.plan) return ["", null];
  return !st.done && st.plan < now ? [`${day(st.plan)}\noverdue`, "red"] : [day(st.plan), null];
}

/** A column: the SO's (on its first lot's line only) or the lot's (`lot`: given the lot, null for an SO without lots). */
type Col = {
  label: string;
  width: number;
  numeric?: boolean;
  pumpOnly?: boolean;
  lot?: boolean;
  cell: (r: DispatchPlanRow, l: DispatchPlanLot | null) => SheetCell | [SheetCell, Tone | null];
};

/**
 * The Dispatch Plan as a report, lot by lot as the page has it: a line per
 * lot on the plan under its SO (an SO without lots, one line), the SO's own
 * columns on its first line only; every column the page shows (Spare: no
 * Pumps, BOI, Alignment or Assembly), a cell's details on lines of their own.
 */
export function dispatchPlanSheet(rows: DispatchPlanRow[], spare: boolean, filterLine: string, now: string): ReportSheet {
  // An SO on CV hold is off the plan: Accounts' hold is the one to show.
  const accountsHold = (r: DispatchPlanRow): [string, Tone | null] =>
    r.accounts_hold ? [["Accounts hold", r.accounts_hold_reason].filter(Boolean).join("\n"), "red"] : ["", null];
  const all: Col[] = [
    { label: "Sl.", width: 6, numeric: true, cell: (r) => r.sl_no },
    {
      label: "SO No.",
      width: 16,
      // With its lots gone out and those to come later, as the page has them.
      cell: (r) =>
        [
          r.so_no ?? "",
          r.dispatched_lots.length ? `Dispatched: Lot ${r.dispatched_lots.join(", ")}` : "",
          r.later_lots ? `+${r.later_lots} lot${r.later_lots === 1 ? "" : "s"} later` : "",
        ]
          .filter(Boolean)
          .join("\n"),
    },
    { label: "Accounts Hold", width: 22, cell: accountsHold },
    { label: "SO Date", width: 11, cell: (r) => day(r.so_date) },
    { label: "Rep", width: 16, cell: (r) => [r.reps ?? "", r.secondary_reps ? `+ ${r.secondary_reps}` : ""].filter(Boolean).join("\n") },
    { label: "Zone", width: 11, cell: (r) => r.zone ?? "" },
    { label: "PO No.", width: 16, cell: (r) => r.po_no ?? "" },
    { label: "PO Date", width: 11, cell: (r) => day(r.po_date) },
    { label: "SO Sent to PPC", width: 12, cell: (r) => day(r.ppc_date) },
    {
      label: "Lot · ECs",
      width: 30,
      lot: true,
      cell: (r, l) =>
        l
          ? [`Lot ${l.n}`, ...l.ecs.map((e) => `${e.ec_no ?? "EC"}${e.qty != null ? ` ×${e.qty}` : ""}${e.model_no ? ` · ${e.model_no}` : ""}`)].join("\n")
          : r.ecs.map((e) => `${e.ec_no ?? "EC"} ×${e.quantity}${e.status ? ` · ${e.status}` : ""}${e.model_no ? ` · ${e.model_no}` : ""}`).join("\n"),
    },
    { label: "Pumps", width: 7, numeric: true, pumpOnly: true, lot: true, cell: (r, l) => (l ? (l.qty ?? 0) : r.pumps) },
    { label: "Readiness", width: 22, lot: true, cell: (r, l) => (l ? lotReadinessCell(l, now) : readinessCell(r, now)) },
    { label: "BOI", width: 38, pumpOnly: true, cell: (r) => boiCell(r, now) },
    { label: "Base Plate", width: 22, pumpOnly: true, cell: (r) => plateCell(r.alignment) },
    { label: "Wooden Box", width: 32, pumpOnly: true, cell: (r) => boxCell(r.alignment) },
    {
      label: "Assembly",
      width: 18,
      pumpOnly: true,
      lot: true,
      cell: (r, l) => (l ? lotStageCell(l.assembly, l.aligned ? [`Aligned ${day(l.aligned)}`] : []) : [stageText(r.assembly), stageTone(r.assembly.status)]),
    },
    { label: "Assembly Plan Date", width: 13, pumpOnly: true, lot: true, cell: (r, l) => (l ? lotPlanCell(l.assembly, now) : planDate(r.assembly, now)) },
    {
      label: "Packing",
      width: 22,
      lot: true,
      // The lot's, with the numbered slips naming it.
      cell: (r, l) =>
        l
          ? lotStageCell(l.packing, l.slips.map((s) => `Slip ${s.no} · ${s.invoiced ? "on a dispatch" : "at Dispatch"}`))
          : [stageText(r.packing), stageTone(r.packing.status)],
    },
    { label: "Packing Plan Date", width: 13, lot: true, cell: (r, l) => (l ? lotPlanCell(l.packing, now) : planDate(r.packing, now)) },
    { label: "Dispatch Target", width: 12, cell: (r) => [day(r.dispatch_target), r.dispatch_target && r.dispatch_target < now ? "red" : null] },
    {
      label: "To Be Dispatch Date",
      width: 16,
      lot: true,
      // The lot's, with who set it (an SO without lots has none yet).
      cell: (_r, l) => (l?.tbd ? [[day(l.tbd), l.tbd_by && `by ${l.tbd_by}`].filter(Boolean).join("\n"), l.tbd < now ? "red" : null] : ""),
    },
    { label: "Bill Mode", width: 16, cell: (r) => billModeWord(r) },
    { label: "Payment Terms", width: 36, cell: (r) => termsText(r) },
    { label: "Status", width: 24, cell: statusCell },
    { label: "Remarks", width: 36, cell: (r) => [...r.remarks, r.remarks_note ?? ""].filter(Boolean).join("\n") },
  ];
  const cols = all.filter((c) => !spare || !c.pumpOnly);
  // A line per lot; the SO's own cells on its first only.
  const out = rows.flatMap((r) =>
    (r.lots.length ? r.lots : [null]).map((l, i) => {
      const cells: SheetCell[] = [];
      const tones: (Tone | null)[] = [];
      for (const c of cols) {
        if (i > 0 && !c.lot) {
          cells.push("");
          tones.push(null);
          continue;
        }
        const v = c.cell(r, l);
        const [cell, tone] = Array.isArray(v) ? v : [v, null];
        cells.push(cell);
        tones.push(tone);
      }
      return { cells, tones, bold: cols.map((c) => c.label === "SO No.") };
    })
  );

  const tally = (word: (r: DispatchPlanRow) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(word(r), (m.get(word(r)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}: ${n}`).join("   ·   ");
  };
  const n = (f: (r: DispatchPlanRow) => boolean) => rows.filter(f).length;
  const tiles: ReportSheet["summary"]["tiles"] = [
    { label: "SOs", value: rows.length },
    { label: "Lots", value: rows.reduce((t, r) => t + r.lots.length, 0) },
    ...(spare ? [] : [{ label: "Pumps", value: rows.reduce((t, r) => t + r.pumps, 0) }]),
    { label: "Fully ready", value: n((r) => r.fully_ready), tone: "green" },
    { label: "Partially ready", value: n((r) => !r.fully_ready && r.partial_ready), tone: "blue" },
    { label: "In plan · overdue", value: n((r) => readinessWord(r, now) === "In plan · overdue"), tone: "red" },
    { label: "To be dispatch past", value: n((r) => tbdWord(r, now) === "Past date"), tone: "red" },
    { label: "Dispatch hold", value: n((r) => r.dispatch_hold), tone: "red" },
    { label: "Accounts hold", value: n((r) => r.accounts_hold), tone: "red" },
  ];
  return {
    title: `${spare ? "Spare" : "Pump"} dispatch plan`,
    filterLine,
    summary: {
      tiles,
      counts: rows.length
        ? [
            { label: "Readiness", text: tally((r) => readinessWord(r, now)) },
            { label: "To be dispatch", text: tally((r) => tbdWord(r, now)) },
            ...(spare
              ? []
              : [
                  { label: "BOI", text: tally(boiWord) },
                  { label: "Base plate", text: tally(plateWord) },
                  { label: "Assembly", text: tally((r) => r.assembly.status) },
                ]),
            { label: "Packing", text: tally((r) => r.packing.status) },
            { label: "Status", text: tally(dispatchWord) },
          ]
        : [],
    },
    columns: cols.map((c) => ({ label: c.label, width: c.width, ...(c.numeric ? { numeric: true } : {}) })),
    rows: out,
  };
}
