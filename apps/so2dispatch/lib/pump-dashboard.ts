import "server-only";
// The Pump dashboard: every pump SO the Orders list's filter selects, read
// once and summed up like the Spare one — where the SOs stand, how dispatch
// is going, each Rep's book — and, since a pump passes through every
// department, how each department stands on the open SOs. The departments'
// standings are the Orders list's Pump view's own (listPumpSummaries), so
// the two pages agree.

import { query } from "@/lib/db";
import {
  grossInr,
  isTestSo,
  listOrdersPage,
  orderListKpiCards,
  pumpCardSql,
  type OrderListOptions,
  type OrderListRow,
} from "@/lib/orders";
import { listPumpSummaries, type PumpSummary } from "@/lib/pump-summary";
import { ecQcStatusSql } from "@/lib/qc-filter";
import { QC_SUBMITTED } from "@/lib/qc-docs";
import type { KpiCard } from "@/lib/kpis";
import type { OrderListFilter } from "@/lib/order-list-filter";
import { CLOSED } from "@/lib/order-row-view";
import { stageByCards } from "@/lib/dashboard-stages";
import { ecFlowStages } from "@/lib/ec-flow";
import { dashboardDeptCards, dashboardMoneyLanes, repStagesByCards, type MoneyLane, type RepCardStage } from "@/lib/dept-board";
import type { Bucket, RepRow } from "@/lib/spare-dashboard";
import { isOnlyBilling, PUMP_TYPE_OPTIONS } from "@/lib/order-schema";

/** One Pump Type on the SOs in view (cancelled and diverted left out): its SOs, ECs and pumps. */
export type PumpTypeRow = { label: string; sos: number; ecs: number; pumps: number; open: number };

/** Where a pump SO stands, earliest first: Planning, then Assembly, Packing and Dispatch. */
export const PUMP_STAGES = [
  "Only Billing",
  "No EC yet",
  "Date awaited",
  "In plan",
  "Partial ready",
  "Fully ready, not assembled",
  // Planning's own Hold: kept in Planning, after its ready stages.
  "Planning hold",
  "Partial assembled",
  "Assembled, not packed",
  "Partially packed",
  "Fully packed",
  "On hold",
  "Pending",
  "Dispatch hold",
  "LOT dispatch",
  "LOT dispatch - Pending",
  "Fully dispatch",
  "Cancelled / Diverted",
] as const;
export type PumpStage = (typeof PUMP_STAGES)[number];
/** By Rep's columns: the stages, and the Assembly and Packing cards no SO's own stage is. */
export const PUMP_REP_STAGES = [...PUMP_STAGES, "Assembly pending", "Packing pending"] as const;
export type PumpRepStage = (typeof PUMP_REP_STAGES)[number];

export type PumpSo = {
  id: string;
  sl_no: number;
  so_no: string;
  so_date: string | null;
  client: string;
  reps: string[];
  zone: string;
  value_inr: number;
  /** Gross order value in INR (with GST), as Accounts counts it. */
  gross_inr: number;
  stage: PumpStage;
  dispatch: string;
  delivery_date: string | null;
  first_dispatch: string | null;
  no_slip: boolean;
  holds: { by: "Order Making" | "CV" | "Planning" | "Accounts" | "Dispatch"; reason: string }[];
};

/** A department's standing across all SOs but the cancelled and diverted. */
export type DeptRow = {
  key: string;
  label: string;
  /** Its page. */
  href: string | null;
  done: number;
  progress: number;
  pending: number;
  /** Held by Central Visibility: Hold in every department it has work on. */
  hold: number;
  /** SOs it has no work on (no BOI, no Quality). */
  na: number;
};

export type PumpDashboard = {
  total: number;
  options: OrderListOptions;
  kpis: KpiCard[];
  asOf: string;
  stages: Bucket[];
  /** The same flow in pump ECs, their quantity (pumps) as the value. */
  ecStages: Bucket[];
  /** Planning's and Assembly & Packing's own cards, as the department board counts them: the status pies. */
  deptCards: { planning: KpiCard[]; assembly: KpiCard[] };
  /** Proforma Invoice and Accounts beside the flow: their SOs, statuses, and why the rest are not theirs. */
  money: MoneyLane[];
  dispatchMix: Bucket[];
  intake: Bucket[];
  zones: Bucket[];
  clients: Bucket[];
  reps: RepRow<PumpRepStage>[];
  depts: DeptRow[];
  /** Open SOs with no EC yet: at no department, so in none of depts (as no department's page lists them). */
  noEc: number;
  /** Each Pump Type: SOs, pump ECs and pumps; "Not set" for ECs with none. */
  pumpTypes: PumpTypeRow[];
  /** Open SOs by the GAD stage holding them back. */
  gad: Bucket[];
  /** Bought-out items on all SOs but the cancelled and diverted, received or not. */
  boi: { received: number; pending: number };
  /** Pump ECs assembled (some or all), on all SOs but the cancelled and diverted needing Quality: their documents in, or not. */
  qc: { submitted: number; pending: number };
  metrics: {
    sos: number;
    value: number;
    gross: number;
    closed: number;
    open: number;
    /** Pump ECs, and pumps (their quantity), on the SOs in view. */
    ecs: number;
    pumps: number;
    onTimeRate: number | null;
    onTimeMeasured: number;
    late: number;
    dueThisWeek: number;
    holds: number;
  };
  holds: PumpSo[];
  watch: (PumpSo & { daysLate: number })[];
};

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const DAY = 86400000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** Where a pump SO stands: dispatch first (it overrides), then packing, assembly and planning. */
export function stageOf(dispatchStatus: string, s: PumpSummary | undefined): PumpStage {
  const dispatch = dispatchStatus || "Pending";
  if (CLOSED.includes(dispatch)) return "Cancelled / Diverted";
  // Held by Central Visibility: Hold in every department, Dispatch's too.
  if (dispatch === "Hold" || s?.held) return "Dispatch hold";
  if (dispatch === "Fully dispatch") return "Fully dispatch";
  if (dispatch === "LOT dispatch - Pending") return "LOT dispatch - Pending";
  if (dispatch.startsWith("LOT dispatch")) return "LOT dispatch";
  if (!s) return "Date awaited";
  if (s.packing.status === "Fully packed") return "Pending";
  if (s.packing.status === "Partially packed") return "Partially packed";
  if (s.assembly.status === "Fully assembled") return "Assembled, not packed";
  if (s.assembly.status === "Partial assembled") return "Partial assembled";
  if (s.planning.status === "Fully ready") return "Fully ready, not assembled";
  if (s.planning.status === "Partial ready") return "Partial ready";
  if (s.planning.status === "Hold") return "Planning hold";
  if (s.planning.status === "In plan") return "In plan";
  return "Date awaited";
}

type Standing = "done" | "progress" | "pending" | "hold" | "na";

/** Each department's standing on one SO, as the Orders list's Pump view reads it. */
function standings(s: PumpSummary, dispatch: string): Record<string, Standing> {
  const gadStarted = s.drawing.gad.label !== "Pending" || s.drawing.gad.done > 0;
  const own: Record<string, Standing> = {
    drawing: s.drawing.closed ? "done" : gadStarted ? "progress" : "pending",
    purchase: !s.purchase.required ? "na" : s.purchase.state === "Closed" ? "done" : s.purchase.received > 0 ? "progress" : "pending",
    quality: !s.quality.required ? "na" : s.quality.state === "Closed" ? "done" : s.quality.submitted > 0 ? "progress" : "pending",
    planning: s.planning.status === "Fully ready" ? "done" : s.planning.status === "Hold" ? "hold" : ["Partial ready", "In plan"].includes(s.planning.status) ? "progress" : "pending",
    assembly: s.assembly.status === "Fully assembled" ? "done" : s.assembly.status === "Partial assembled" ? "progress" : "pending",
    packing: s.packing.status === "Fully packed" ? "done" : s.packing.status === "Partially packed" ? "progress" : "pending",
    // Dispatch's own hold is Hold on its row, as on its page.
    dispatch: dispatch === "Hold" ? "hold" : dispatch === "Fully dispatch" ? "done" : dispatch.startsWith("LOT dispatch") ? "progress" : "pending",
  };
  // Held by Central Visibility: Hold wherever the department has work on it.
  return s.held ? Object.fromEntries(Object.entries(own).map(([k, v]) => [k, v === "na" ? "na" : "hold"])) : own;
}

/** The Drawing chart's last bar: SOs Drawing has closed. */
export const GAD_CLOSED = "Closed by Drawing";

/** The departments, in the order a pump passes them, each with its page. */
const DEPTS: { key: string; label: string; href: string }[] = [
  { key: "drawing", label: "Drawing", href: "/risansi/departments/drawing" },
  { key: "purchase", label: "Purchase (BOI)", href: "/risansi/departments/purchase" },
  { key: "quality", label: "Quality", href: "/risansi/departments/qc" },
  { key: "planning", label: "Planning", href: "/risansi/departments/planning?type=pump" },
  { key: "assembly", label: "Assembly", href: "/risansi/departments/assembly" },
  { key: "packing", label: "Packing", href: "/risansi/departments/packing?type=pump" },
  { key: "dispatch", label: "Dispatch", href: "/risansi/departments/dispatch" },
];

/**
 * Each stage from the Orders page's Pump card of the same meaning, dispatch
 * first (stageByCards): a stage counts what its card counts.
 */
const STAGE_CARDS = [
  ["dsp_full", "Fully dispatch"],
  ["dsp_lot", "LOT dispatch"],
  ["dsp_final", "LOT dispatch - Pending"],
  ["dsp_hold", "Dispatch hold"],
  ["dsp_pending", "Pending"],
  ["pkg_part", "Partially packed"],
  ["pkg_full", "Fully packed"],
  ["pl_ready_unpkd", "Assembled, not packed"],
  ["asm_part", "Partial assembled"],
  ["pl_ready_unasm", "Fully ready, not assembled"],
  ["pl_hold", "Planning hold"],
  ["pl_partial", "Partial ready"],
  ["pl_plan", "In plan"],
  ["pl_awaited", "Date awaited"],
] as const;

/** The stages Dispatch has the SO at (a numbered packing slip), or closed. */
const DISPATCH_STAGES: readonly PumpStage[] = ["Fully dispatch", "LOT dispatch", "LOT dispatch - Pending", "Dispatch hold", "Pending", "Cancelled / Diverted"];

/** By Rep's Planning, Assembly and Packing columns: each department's own card. */
const REP_CARDS: RepCardStage<PumpRepStage>[] = [
  { dept: "planning", card: "Date awaited", stage: "Date awaited" },
  { dept: "planning", card: "In plan", stage: "In plan" },
  { dept: "planning", card: "Partial ready", stage: "Partial ready" },
  { dept: "planning", card: "Fully ready, not assembled", stage: "Fully ready, not assembled" },
  { dept: "planning", card: "Planning hold", stage: "Planning hold" },
  { dept: "assembly", card: "Assembly pending", stage: "Assembly pending" },
  { dept: "assembly", card: "Partial assembled", stage: "Partial assembled" },
  { dept: "assembly", card: "Fully assembled", stage: "Assembled, not packed" },
  { dept: "packing", card: "Packing pending", stage: "Packing pending" },
  { dept: "packing", card: "Partially packed", stage: "Partially packed" },
  { dept: "packing", card: "Fully packed", stage: "Fully packed" },
];

/** An SO no stage card takes: closed, Only Billing, with no EC yet, on hold, or none of these (fully packed, not at Dispatch yet). */
function restStage(o: OrderListRow): "Cancelled / Diverted" | "Only Billing" | "No EC yet" | "On hold" | "Fully packed" {
  if (CLOSED.includes(o.dispatch_status ?? "")) return "Cancelled / Diverted";
  // Billed from Order Making alone: no department has it, and no EC ever.
  if (isOnlyBilling(o)) return "Only Billing";
  if (Number(o.ec_count ?? 0) === 0) return "No EC yet";
  // A work hold: Order Making's, Dispatch's or Accounts' (Central Visibility's is a badge; the SO stays at its stage).
  if (o.om_status === "Hold" || o.dispatch_status === "Hold" || o.accounts_hold_status === "Hold") return "On hold";
  return "Fully packed";
}

/** The Pump dashboard for the Orders list's filter (types pinned to Pump / ROLB by the caller). */
export async function getPumpDashboard(filter: OrderListFilter, card: string | null = null): Promise<PumpDashboard> {
  const result = await listOrdersPage({
    page: 1,
    filter,
    all: true,
    kpis: orderListKpiCards("pump"),
    // The pump card picked narrows the SOs, as on the Orders list.
    extraRestrict: pumpCardSql(card),
  });
  // A test SO counts in nothing here.
  const rows = result.rows.filter((r) => !isTestSo(r.so_no));
  const ids = rows.map((r) => r.id);
  const [summaries, staged] = await Promise.all([listPumpSummaries(ids), stageByCards(ids, orderListKpiCards("pump"), STAGE_CARDS)]);

  // What neither carries: the delivery date, the first dispatch, the dispatch
  // hold's reason, a packed lot on no slip, and the pump ECs and their quantity.
  type Facts = {
    id: string;
    delivery: string | null;
    first: string | null;
    hold_reason: string | null;
    no_slip: boolean;
    ecs: number;
    pumps: number;
    /** Quality Required: its pump ECs assembled (some or all), and of those, the ones with their documents in. */
    qc_asm: number;
    qc_asm_sub: number;
  };
  const facts = new Map<string, Facts>();
  // A pump EC reaches Quality once some of it is assembled — as Quality's page reads it (lib/ec-assembly).
  const assembled = (s: string) => `EXISTS (SELECT 1 FROM order_lot_assembly la
                                     WHERE la.item_id = ${s}.id AND la.assembled_date IS NOT NULL AND COALESCE(la.qty, 0) > 0)`;
  const qcEcs = (more: string) => `CASE WHEN o.qc_required = 'Yes' THEN (SELECT count(*)::int FROM order_items s
                     WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB') AND ${assembled("s")}${more}) ELSE 0 END`;
  if (ids.length) {
    const r = await query<Facts>(
      `SELECT o.id,
              to_char(o.delivery_date_as_per_so, 'YYYY-MM-DD') AS delivery,
              (SELECT to_char(min(COALESCE(i.invoice_date, i.challan_date)), 'YYYY-MM-DD')
                 FROM order_invoices i
                WHERE i.order_id = o.id AND NULLIF(btrim(i.delivery_mode), '') IS NOT NULL
                  AND COALESCE(i.invoice_date, i.challan_date) IS NOT NULL) AS first,
              CASE WHEN o.status_override = 'Hold' THEN o.status_reason END AS hold_reason,
              EXISTS (SELECT 1 FROM order_ready_lots nl JOIN order_items ni ON ni.id = nl.item_id
                       WHERE ni.order_id = o.id AND ni.item_type IN ('Pump', 'ROLB') AND nl.packed_date IS NOT NULL
                         AND NOT EXISTS (SELECT 1 FROM order_packing_slips ns
                                          WHERE ns.order_id = o.id AND ns.kind = 'actual'
                                            AND NULLIF(btrim(ns.packing_slip_no), '') IS NOT NULL
                                            AND (SELECT count(*) FROM order_ready_lots n2
                                                  WHERE n2.item_id = nl.item_id AND n2.seq <= nl.seq) = ANY(ns.lot_nos))) AS no_slip,
              (SELECT count(*)::int FROM order_items s WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB')) AS ecs,
              (SELECT COALESCE(sum(s.quantity), 0)::int FROM order_items s WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB')) AS pumps,
              ${qcEcs("")} AS qc_asm,
              ${qcEcs(` AND ${ecQcStatusSql("s", "o")} = '${QC_SUBMITTED}'`)} AS qc_asm_sub
         FROM orders o WHERE o.id = ANY($1::uuid[])`,
      [ids]
    );
    for (const x of r.rows) facts.set(x.id, x);
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const sos: PumpSo[] = rows.map((o) => {
    const f = facts.get(o.id);
    const holds: PumpSo["holds"] = [];
    if (o.om_status === "Hold") holds.push({ by: "Order Making", reason: str(o.om_hold_reason) });
    if (o.clearance_status === "Hold") holds.push({ by: "CV", reason: str(o.clearance_hold_reason) });
    if (summaries[o.id]?.planning.status === "Hold") holds.push({ by: "Planning", reason: "" });
    if (o.accounts_hold_status === "Hold") holds.push({ by: "Accounts", reason: str(o.accounts_hold_reason) });
    if (str(o.dispatch_status) === "Hold") holds.push({ by: "Dispatch", reason: str(f?.hold_reason) });
    const inr = Number(o.order_value_inr ?? ((o.order_currency ?? "INR").toUpperCase() === "INR" ? o.order_value : 0)) || 0;
    return {
      id: o.id,
      sl_no: o.sl_no,
      so_no: str(o.so_no),
      so_date: o.so_date ? str(o.so_date).slice(0, 10) : null,
      client: str(o.client_name),
      reps: str(o.reps).split(",").map((r) => r.trim()).filter(Boolean),
      zone: str(o.zone) || "No zone",
      value_inr: inr,
      gross_inr: grossInr(o, inr),
      stage: staged.get(o.id) ?? restStage(o),
      // Central Visibility's hold is a badge on the SO, not a status: every department reads its own.
      dispatch: str(o.dispatch_status) || "Pending",
      delivery_date: f?.delivery ?? null,
      first_dispatch: f?.first ?? null,
      no_slip: !!f?.no_slip,
      holds,
    };
  });

  const live = sos.filter((s) => s.stage !== "Cancelled / Diverted");
  const open = live.filter((s) => s.stage !== "Fully dispatch");
  const count = (list: PumpSo[], stage: PumpStage) => list.filter((s) => s.stage === stage).length;

  const mix = (label: string, test: (s: PumpSo) => boolean) => ({ label, count: sos.filter(test).length });
  const dispatchMix = [
    mix("Fully dispatch", (s) => s.stage === "Fully dispatch"),
    mix("LOT dispatch", (s) => s.stage === "LOT dispatch"),
    mix("LOT dispatch - Pending", (s) => s.stage === "LOT dispatch - Pending"),
    mix("Dispatch hold", (s) => s.stage === "Dispatch hold"),
    mix("Pending", (s) => s.stage === "Pending"),
    mix("Not at Dispatch yet", (s) => !DISPATCH_STAGES.includes(s.stage)),
    mix("Cancelled / Diverted", (s) => s.stage === "Cancelled / Diverted"),
  ];

  // The last twelve months of intake, by SO date.
  const months: Bucket[] = [];
  const now = new Date(`${today}T00:00:00Z`);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const inMonth = sos.filter((s) => (s.so_date ?? "").startsWith(key));
    months.push({
      label: d.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }),
      count: inMonth.length,
      value: inMonth.reduce((a, s) => a + s.value_inr, 0),
    });
  }

  const measured = live.filter((s) => s.first_dispatch && s.delivery_date);
  const onTime = measured.filter((s) => s.first_dispatch! <= s.delivery_date!);
  const isLate = (s: PumpSo) =>
    !!s.delivery_date && (s.first_dispatch ? s.first_dispatch > s.delivery_date : s.stage !== "Fully dispatch" && s.delivery_date < today);
  const lateList = open
    .filter((s) => s.delivery_date && s.delivery_date < today)
    .map((s) => ({ ...s, daysLate: days(s.delivery_date!, today) }))
    .sort((a, b) => b.daysLate - a.daysLate);
  const weekAhead = new Date(now.getTime() + 7 * DAY).toISOString().slice(0, 10);
  const dueSoon = open
    .filter((s) => s.delivery_date && s.delivery_date >= today && s.delivery_date <= weekAhead)
    .map((s) => ({ ...s, daysLate: -days(today, s.delivery_date!) }))
    .sort((a, b) => b.daysLate - a.daysLate);

  const group = (key: (s: PumpSo) => string, list: PumpSo[]) => {
    const m = new Map<string, Bucket>();
    for (const s of list) {
      const k = key(s);
      const b = m.get(k) ?? { label: k, count: 0, value: 0 };
      b.count++;
      b.value = (b.value ?? 0) + s.value_inr;
      m.set(k, b);
    }
    return [...m.values()];
  };

  // Each Rep's book: their SOs by stage — Planning, Assembly and Packing as
  // those pages' cards count them — and how their dispatches went.
  const repStages = await repStagesByCards(ids, "pump", REP_CARDS);
  const repMap = new Map<string, RepRow<PumpRepStage>>();
  for (const s of sos) {
    for (const rep of s.reps.length ? s.reps : ["No Rep"]) {
      const r =
        repMap.get(rep) ??
        ({
          rep,
          sos: 0,
          value: 0,
          stages: Object.fromEntries(PUMP_REP_STAGES.map((st) => [st, 0])) as Record<PumpRepStage, number>,
          stageValues: Object.fromEntries(PUMP_REP_STAGES.map((st) => [st, 0])) as Record<PumpRepStage, number>,
          noSlip: 0,
          noSlipValue: 0,
          dispatchedOnTime: 0,
          dispatchedMeasured: 0,
          late: 0,
          lateValue: 0,
        } satisfies RepRow<PumpRepStage>);
      for (const st of repStages(s)) {
        r.stages[st]++;
        r.stageValues[st] += s.value_inr;
      }
      r.sos++;
      r.value += s.value_inr;
      if (isLate(s)) {
        r.late++;
        r.lateValue += s.value_inr;
      }
      if (s.no_slip) {
        r.noSlip++;
        r.noSlipValue += s.value_inr;
      }
      if (s.first_dispatch && s.delivery_date) {
        r.dispatchedMeasured++;
        if (s.first_dispatch <= s.delivery_date) r.dispatchedOnTime++;
      }
      repMap.set(rep, r);
    }
  }

  // The departments on every SO but the cancelled and diverted: done, under way, not started, or no work for them.
  const depts: DeptRow[] = DEPTS.map((d) => ({
    key: d.key,
    label: d.label,
    href: d.href,
    done: 0,
    progress: 0,
    pending: 0,
    hold: 0,
    na: 0,
  }));
  const gad = new Map<string, number>();
  const boi = { received: 0, pending: 0 };
  const qc = { submitted: 0, pending: 0 };
  // No EC yet: no department has it on its page (Drawing's included), so it counts in none.
  let noEc = 0;
  for (const s of live) {
    const sum = summaries[s.id];
    if (sum && !sum.hasEcs) {
      noEc++;
      continue;
    }
    if (sum) for (const [k, v] of Object.entries(standings(sum, s.dispatch))) depts.find((d) => d.key === k)![v]++;
  }
  // Drawing's GAD stages, BOI and Quality documents: on every SO but the cancelled and diverted, as Department progress.
  for (const s of live) {
    const sum = summaries[s.id];
    if (!sum) continue;
    // Closed by Drawing, or the GAD stage holding it back. An SO with no pump EC yet has no GAD to stand at.
    if (sum.drawing.closed) gad.set(GAD_CLOSED, (gad.get(GAD_CLOSED) ?? 0) + 1);
    else if (sum.drawing.gad.total > 0) gad.set(sum.drawing.gad.label, (gad.get(sum.drawing.gad.label) ?? 0) + 1);
    if (sum.purchase.required) {
      boi.received += sum.purchase.received;
      boi.pending += sum.purchase.items - sum.purchase.received;
    }
    // Quality: only the pump ECs assembled (some or all) — the ECs on Quality's page.
    const f = facts.get(s.id);
    if (sum.quality.required && f) {
      qc.submitted += Number(f.qc_asm_sub) || 0;
      qc.pending += (Number(f.qc_asm) || 0) - (Number(f.qc_asm_sub) || 0);
    }
  }
  // Each Pump Type over the pump ECs of the SOs not cancelled or diverted; open: on SOs not fully dispatched.
  const pumpTypes: PumpTypeRow[] = [];
  if (live.length) {
    const openIds = new Set(open.map((s) => s.id));
    const r = await query<{ t: string; id: string; ecs: number; pumps: number }>(
      `SELECT COALESCE(NULLIF(TRIM(it.pump_type), ''), 'Not set') AS t, it.order_id::text AS id,
              count(*)::int AS ecs, COALESCE(sum(it.quantity), 0)::int AS pumps
         FROM order_items it
        WHERE it.order_id = ANY($1::uuid[]) AND it.item_type IN ('Pump', 'ROLB')
        GROUP BY 1, 2`,
      [live.map((s) => s.id)]
    );
    const m = new Map<string, PumpTypeRow>();
    for (const x of r.rows) {
      const row = m.get(x.t) ?? { label: x.t, sos: 0, ecs: 0, pumps: 0, open: 0 };
      row.sos++;
      row.ecs += Number(x.ecs) || 0;
      row.pumps += Number(x.pumps) || 0;
      if (openIds.has(x.id)) row.open++;
      m.set(x.t, row);
    }
    const order: string[] = PUMP_TYPE_OPTIONS.map((o) => o.value);
    const rank = (l: string) => (l === "Not set" ? 1e3 : order.includes(l) ? order.indexOf(l) : 500);
    pumpTypes.push(...[...m.values()].sort((a, b) => rank(a.label) - rank(b.label) || b.ecs - a.ecs));
  }
  const GAD_ORDER = ["Pending", "Resubmit", "Sent to client – approval pending", "Approved by client", "Issued to planning", GAD_CLOSED];

  return {
    total: result.total,
    options: result.options,
    kpis: result.kpis ?? [],
    asOf: new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }),
    // Each stage's SOs and their order value (the flow's tooltips).
    stages: PUMP_STAGES.map((st) => ({ label: st, count: count(sos, st), value: sos.filter((s) => s.stage === st).reduce((a, s) => a + s.value_inr, 0) })),
    ecStages: await ecFlowStages(sos, "pump", PUMP_STAGES),
    deptCards: await dashboardDeptCards(ids, "pump"),
    money: await dashboardMoneyLanes(ids, "pump"),
    dispatchMix,
    intake: months,
    zones: group((s) => s.zone, sos).sort((a, b) => b.count - a.count),
    clients: group((s) => s.client || "—", sos).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 8),
    reps: [...repMap.values()].sort((a, b) => b.sos - a.sos || a.rep.localeCompare(b.rep)),
    depts,
    noEc,
    pumpTypes,
    gad: [...gad.entries()]
      .map(([label, n]) => ({ label, count: n }))
      .sort((a, b) => GAD_ORDER.indexOf(a.label) - GAD_ORDER.indexOf(b.label)),
    boi,
    qc,
    metrics: {
      sos: sos.length,
      value: sos.reduce((a, s) => a + s.value_inr, 0),
      gross: sos.reduce((a, s) => a + s.gross_inr, 0),
      closed: sos.length - live.length,
      open: open.length,
      ecs: [...facts.values()].reduce((a, f) => a + (Number(f.ecs) || 0), 0),
      pumps: [...facts.values()].reduce((a, f) => a + (Number(f.pumps) || 0), 0),
      onTimeRate: measured.length ? onTime.length / measured.length : null,
      onTimeMeasured: measured.length,
      late: live.filter(isLate).length,
      dueThisWeek: dueSoon.length,
      holds: live.filter((s) => s.holds.length).length,
    },
    holds: live.filter((s) => s.holds.length).sort((a, b) => b.sl_no - a.sl_no),
    watch: [...lateList.slice(0, 12), ...dueSoon.slice(0, 6)],
  };
}
