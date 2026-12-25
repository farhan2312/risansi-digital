import "server-only";
// The Orders page's department board: for every SO the Orders filter
// selects, each department's own summary cards, counted exactly as its page
// counts them (the same card definitions, over the same queue), and each
// department's own status per SO for its page's table. Read only.

import { query } from "@/lib/db";
import {
  countKpiCardsOver,
  deptKpiCards,
  dispatchQueueSql,
  listOrderDeptStatuses,
  listOrderIdsMatching,
  sectionItemsSql,
  TEST_SO_SQL,
  type DeptCell,
  type EcDeptStatus,
} from "@/lib/orders";
import { DEPT_VIEWS, deptQueueSql, orderOpenSql } from "@/lib/dept-view";
import { pumpViewRestrict } from "@/lib/assembly";
import { assemblyPumpCards, drawingCards, purchaseCards, qcCards } from "@/lib/dept-cards";
import { qcFilterSql } from "@/lib/qc-filter";
import { orderTypeText, PUMP_TYPE_OPTIONS } from "@/lib/order-schema";
import { ordersKind, parseOrderListFilter, scopeToRep, withOrdersKind, type OrderListFilter } from "@/lib/order-list-filter";
import { seesOrderRefs } from "@/lib/roles";
import type { KpiCard, KpiCardDef } from "@/lib/kpis";
import { deptsFor, cardRole, type BoardData, type BoardDeptKey, type DeptSoRow } from "@/lib/dept-board-keys";

/** The Orders filter from its query string, as the Orders page reads it (a Rep's own SOs). */
export function boardFilterOf(
  user: { role: string; rep_names?: string[] },
  get: (key: string) => string | undefined
): OrderListFilter {
  const filter = scopeToRep(withOrdersKind(parseOrderListFilter(get, { noDispatchTarget: true }), get("type")), user);
  if (!seesOrderRefs(user.role)) filter.refSearch = "";
  return filter;
}

/** An SO's order value in rupees, as the Dashboard counts it. */
const ORDER_VALUE_INR = `COALESCE(o.order_value_inr, CASE WHEN upper(COALESCE(o.order_currency, 'INR')) = 'INR' THEN o.order_value END, 0)`;

const kindOf = (filter: OrderListFilter): "spare" | "pump" => ordersKind(filter.types.join(","));

/** A department's cards and the SOs its page lists (its queue), as its page has them. */
function deptSpec(dept: BoardDeptKey | "assembly_packing", kind: "spare" | "pump"): { cards: KpiCardDef[]; restrict: string } {
  const pump = kind === "pump";
  switch (dept) {
    case "drawing":
      return { cards: drawingCards(), restrict: `${deptQueueSql("drawing")} AND ${sectionItemsSql("drawing")}` };
    case "purchase":
      return { cards: purchaseCards(), restrict: `${deptQueueSql("purchase")} AND ${sectionItemsSql("purchase")}` };
    case "billing":
      return { cards: deptKpiCards("billing", [], DEPT_VIEWS.billing.hasTarget), restrict: deptQueueSql("billing") };
    case "accounts":
      return { cards: deptKpiCards("accounts", [], DEPT_VIEWS.accounts.hasTarget), restrict: deptQueueSql("accounts") };
    case "planning":
      return { cards: deptKpiCards("planning", pump ? ["Pump"] : ["Spare"]), restrict: `${deptQueueSql("planning")} AND ${sectionItemsSql("planning")}` };
    case "quality":
      return { cards: qcCards(), restrict: `${deptQueueSql("quality")} AND ${sectionItemsSql("quality")}` };
    // Assembly (Pump only) and Packing: the one queue, each its own cards; both for the Dashboard's pies.
    case "assembly":
    case "packing":
    case "assembly_packing":
      return pump
        ? {
            cards: assemblyPumpCards(dept === "assembly_packing" ? undefined : dept),
            // Packing: only the SOs with something assembled.
            restrict: `${deptQueueSql("assembly")} AND ${pumpViewRestrict([], [], dept === "packing" ? "packing" : undefined)} AND ${sectionItemsSql("assembly")}`,
          }
        : { cards: deptKpiCards("assembly", ["Spare"]), restrict: `${deptQueueSql("assembly")} AND ${sectionItemsSql("assembly")}` };
    case "dispatch":
      return { cards: deptKpiCards("dispatch", [], false), restrict: dispatchQueueSql() };
  }
}

/** Planning on Pump: a card per Pump Type — the SOs with an EC of it, and its pumps; opens Planning on it. */
function pumpTypeCards(): KpiCardDef[] {
  const ec = (t: string) => `s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB') AND TRIM(COALESCE(s.pump_type, '')) = '${t.replace(/'/g, "''")}'`;
  return PUMP_TYPE_OPTIONS.map(({ value: t }) => ({
    key: `pt:${t}`,
    label: t,
    group: "Pump Type",
    sql: `EXISTS (SELECT 1 FROM order_items s WHERE ${ec(t)})`,
    params: { ptype: t },
    tone: "neutral" as const,
    also: { label: "pumps", measure: `(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE ${ec(t)})` },
  }));
}

/** A department's spec on the board and its page: Planning on Pump adds its Pump Type cards (not the Dashboard's pies). */
function boardSpec(dept: BoardDeptKey, kind: "spare" | "pump") {
  const own = deptSpec(dept, kind);
  // A department's TAT stays on its own page, not the Orders page's board.
  const spec = { ...own, cards: own.cards.filter((c) => !/^(dtat|ptat|qtat|atat):/.test(c.key)) };
  return dept === "planning" && kind === "pump" ? { ...spec, cards: [...spec.cards, ...pumpTypeCards()] } : spec;
}

/**
 * A department's Overdue card, as its page has it: the SOs of its queue
 * (restrict) that the card picks (sql). Quality's Overdue counts ECs; its
 * SOs are those its Overdue card opens (an EC past the 24 hours). Null: the
 * department's page has no Overdue card for this kind of SO.
 */
export function overdueCardSpec(dept: BoardDeptKey, kind: "spare" | "pump"): { restrict: string; sql: string } | null {
  const spec = deptSpec(dept, kind);
  if (dept === "quality") return { restrict: spec.restrict, sql: qcFilterSql({ so: [], ec: [], asm: [], late: true }) };
  const card = spec.cards.find((c) => c.key === "overdue");
  return card?.sql ? { restrict: spec.restrict, sql: card.sql } : null;
}

/** Every department's cards over the SOs the Orders filter selects. */
export async function loadDeptBoard(filter: OrderListFilter): Promise<BoardData> {
  const kind = kindOf(filter);
  const ids = await listOrderIdsMatching(filter);
  const columns = await Promise.all(
    deptsFor(kind).map(async (d) => {
      const spec = boardSpec(d.key, kind);
      if (!ids.length) return { key: d.key, cards: [], values: {} };
      // Each SO card's order value: summed over the SOs it counts, in rupees.
      const valueCards: KpiCardDef[] = spec.cards
        .filter((c) => !c.measure)
        .map((c) => ({ key: c.key, label: c.label, sql: null, params: {}, money: true, measure: c.sql ? `CASE WHEN (${c.sql}) THEN ${ORDER_VALUE_INR} ELSE 0 END` : ORDER_VALUE_INR }));
      const [cards, values] = await Promise.all([
        countKpiCardsOver(ids, spec.restrict, spec.cards),
        countKpiCardsOver(ids, spec.restrict, valueCards),
      ]);
      return { key: d.key, cards, values: Object.fromEntries(values.map((v) => [v.key, v.count])) };
    })
  );
  return { columns, kind };
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

type Head = {
  id: string;
  so_no: string;
  client_name: string | null;
  order_type: string | null;
  spare_type: string | null;
  so_date: string | null;
  cv_hold: boolean;
  zone: string | null;
  reps: string | null;
  value: number;
  /** The keys of the cards it counts in. */
  keys: string[];
};

/**
 * One department's cards and its SOs: for each, the cards it counts in (its
 * status in each group, Overdue, the holds — the department page's own
 * rules), per EC how many of its ECs are at each status, its target and how
 * late.
 */
export async function loadDeptPage(
  filter: OrderListFilter,
  dept: BoardDeptKey
): Promise<{ cards: KpiCard[]; rows: DeptSoRow[]; kind: "spare" | "pump"; today: string }> {
  const kind = kindOf(filter);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const spec = boardSpec(dept, kind);
  const matched = await listOrderIdsMatching(filter);
  if (!matched.length) return { cards: [], rows: [], kind, today };
  // The cards an SO can be in: those that pick SOs (not a total or a sum).
  const picking = spec.cards.filter((c) => c.sql && !c.measure);
  const keysSql = picking.length
    ? `array_remove(ARRAY[${picking.map((c, i) => `CASE WHEN (${c.sql}) THEN ${i} END`).join(", ")}]::int[], NULL)`
    : "ARRAY[]::int[]";
  const [cards, heads] = await Promise.all([
    countKpiCardsOver(matched, spec.restrict, spec.cards),
    query<Omit<Head, "keys"> & { keys: number[] }>(
      `SELECT o.id::text, o.so_no, o.client_name, o.order_type, o.spare_type,
              to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
              COALESCE(o.clearance_status, '') = 'Hold' AS cv_hold, o.zone, o.reps,
              COALESCE(o.order_value_inr, CASE WHEN upper(COALESCE(o.order_currency, 'INR')) = 'INR' THEN o.order_value END, 0)::float8 AS value,
              ${keysSql} AS keys
         FROM orders o
        WHERE o.id = ANY($1::uuid[]) AND (${spec.restrict}) AND NOT ${TEST_SO_SQL("o")}
        ORDER BY o.so_date ASC NULLS LAST, o.sl_no ASC`,
      [matched]
    ),
  ]);
  const statuses = await listOrderDeptStatuses(heads.rows.map((h) => h.id));
  const rows: DeptSoRow[] = [];
  for (const h of heads.rows) {
    const st = statuses.get(h.id);
    const inCards = h.keys.map((i) => picking[i]);
    const row: DeptSoRow = {
      id: h.id,
      soNo: h.so_no || "—",
      client: h.client_name ?? "",
      orderType: orderTypeText(h),
      soDate: h.so_date,
      cvHold: h.cv_hold,
      zone: h.zone ?? "",
      reps: h.reps ?? "",
      value: Number(h.value) || 0,
      statuses: inCards
        .filter((c) => cardRole(c) === "status")
        .map((c) => ({ key: c.key, label: c.label, group: c.group ?? "Status", tone: c.tone ?? "neutral" })),
      flags: inCards.filter((c) => cardRole(c) !== "status").map((c) => ({ key: c.key, label: c.label })),
      target: null,
      late: 0,
    };
    if (st) {
      const t = st.targets;
      // Per EC: how many of its ECs are at each status; the target and how late, while it is open.
      const perEc = (pick: (e: EcDeptStatus) => DeptCell, target: string | null) => {
        const cells = st.ecs.map(pick).filter((c) => c.state !== "na" && c.label !== "—");
        const tally = new Map<string, number>();
        for (const c of cells) tally.set(c.label, (tally.get(c.label) ?? 0) + 1);
        row.ecStatuses = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
        setTarget(target, cells.some((c) => c.state === "pending"));
      };
      const setTarget = (target: string | null, open: boolean) => {
        row.target = target;
        row.late = open && target && target < today ? daysBetween(target, today) : 0;
      };
      if (dept === "drawing") perEc((e) => e.drawing, t.drawingReadiness ?? t.drawing);
      else if (dept === "purchase") perEc((e) => e.purchase, t.purchase);
      else if (dept === "planning") perEc((e) => e.planning, null);
      else if (dept === "quality") perEc((e) => e.quality, t.quality);
      else if (dept === "assembly" || dept === "packing") perEc((e) => e.assembly, t.assembly);
      else if (dept === "dispatch" && st.dispatch.label !== "Hold") setTarget(t.dispatchRevised ?? t.dispatch, st.dispatch.state === "pending");
    }
    // Late only as the department's own Overdue card has it.
    if (!row.flags.some((f) => f.key === "overdue")) row.late = 0;
    rows.push(row);
  }
  return { cards, rows, kind, today };
}

/** A By Rep column counted as a department's card: its SOs, by the card's own rule over the department's queue. */
export type RepCardStage<S extends string> = {
  dept: "planning" | "assembly" | "packing";
  card: string;
  stage: S;
};

/**
 * The Dashboard's By Rep columns as the departments' cards count them: an SO
 * under every status its ECs are at, as on Planning, Assembly and Packing.
 * Gives each SO's stages — those columns it counts in, and its own stage
 * where that is no card's (Dispatch, closed, held).
 */
export async function repStagesByCards<S extends string>(
  orderIds: string[],
  kind: "spare" | "pump",
  picks: readonly RepCardStage<S>[]
): Promise<(so: { id: string; stage: S }) => S[]> {
  const sets = new Map<RepCardStage<S>, Set<string>>();
  if (orderIds.length) {
    await Promise.all(
      [...new Set(picks.map((p) => p.dept))].map(async (dept) => {
        const spec = deptSpec(dept, kind);
        const mine = picks.filter((p) => p.dept === dept);
        const sqls = mine.map((p) => spec.cards.find((c) => c.label === p.card)?.sql ?? "FALSE");
        const r = await query<{ id: string; keys: number[] }>(
          `SELECT o.id::text, array_remove(ARRAY[${sqls.map((s, i) => `CASE WHEN (${s}) THEN ${i} END`).join(", ")}]::int[], NULL) AS keys
             FROM orders o WHERE o.id = ANY($1::uuid[]) AND (${spec.restrict})`,
          [orderIds]
        );
        mine.forEach((p) => sets.set(p, new Set()));
        for (const x of r.rows) for (const i of x.keys) sets.get(mine[i])!.add(x.id);
      })
    );
  }
  const carded = new Set<string>(picks.map((p) => p.stage));
  return (so) => {
    const out = picks.filter((p) => sets.get(p)?.has(so.id)).map((p) => p.stage);
    if (!carded.has(so.stage)) out.push(so.stage);
    return [...new Set(out)];
  };
}

/**
 * Planning's and Assembly & Packing's own cards over the given SOs, as the
 * department board counts them — the Dashboard's status pies.
 */
export async function dashboardDeptCards(orderIds: string[], kind: "spare" | "pump"): Promise<{ planning: KpiCard[]; assembly: KpiCard[] }> {
  if (!orderIds.length) return { planning: [], assembly: [] };
  const [planning, assembly] = await Promise.all(
    (["planning", "assembly_packing"] as const).map((d) => {
      const spec = deptSpec(d, kind);
      return countKpiCardsOver(orderIds, spec.restrict, spec.cards);
    })
  );
  return { planning, assembly };
}

/** Proforma Invoice or Accounts beside the flow: the SOs it has work on, at each of its statuses, and why the rest are not its. */
export type MoneyLane = {
  key: "billing" | "accounts";
  label: string;
  href: string;
  /** The SOs on its page (its queue), and their order value. */
  work: number;
  workValue: number;
  statuses: { label: string; count: number; value: number; tone: string }[];
  /** The SOs in view that are not its, by why (first reason that applies). */
  notIts: { reason: string; count: number }[];
};

/** Why an SO is on neither Proforma Invoice's nor Accounts' page: the first that applies, in this order. */
const NOT_MONEY_REASONS: { reason: string; sql: string }[] = [
  { reason: "Cancelled or diverted", sql: `NOT (${orderOpenSql("o")})` },
  { reason: "Only Billing: billed from Order Making, no department", sql: `COALESCE(o.only_billing, '') = 'Yes'` },
  { reason: "Not released yet (no SO No., or Order Making hold)", sql: `NOT (NULLIF(btrim(o.so_no), '') IS NOT NULL AND COALESCE(NULLIF(o.om_status, ''), 'Clear') <> 'Hold')` },
  { reason: "Challan: no PI to raise, no payment to record", sql: `lower(COALESCE(o.bill_type, '')) = 'challan'` },
  { reason: "No EC yet", sql: `NOT EXISTS (SELECT 1 FROM order_items nmi WHERE nmi.order_id = o.id)` },
  { reason: "No payment terms yet", sql: `NOT EXISTS (SELECT 1 FROM order_payment_terms nmt WHERE nmt.order_id = o.id)` },
];

/**
 * Proforma Invoice and Accounts over the given SOs, as their own pages count
 * them (the department board's cards), each status's order value, and — for
 * the SOs that are not theirs — why: the money side works alongside the
 * whole flow, not as a step in it, and only on the SOs that need it.
 */
export async function dashboardMoneyLanes(orderIds: string[], kind: "spare" | "pump"): Promise<MoneyLane[]> {
  if (!orderIds.length) return [];
  const reasonCase = `CASE ${NOT_MONEY_REASONS.map((r, i) => `WHEN ${r.sql} THEN ${i}`).join(" ")} END`;
  const [reasons, ...lanes] = await Promise.all([
    query<{ i: number | null; n: number }>(
      `SELECT ${reasonCase} AS i, count(*)::int AS n FROM orders o
        WHERE o.id = ANY($1::uuid[]) AND NOT ${TEST_SO_SQL("o")} GROUP BY 1`,
      [orderIds]
    ),
    ...(["billing", "accounts"] as const).map(async (key) => {
      const spec = deptSpec(key, kind);
      const picking = spec.cards.filter((c) => !c.measure);
      const valueCards: KpiCardDef[] = picking.map((c) => ({
        key: c.key,
        label: c.label,
        sql: null,
        params: {},
        money: true,
        measure: c.sql ? `CASE WHEN (${c.sql}) THEN ${ORDER_VALUE_INR} ELSE 0 END` : ORDER_VALUE_INR,
      }));
      const [cards, values] = await Promise.all([
        countKpiCardsOver(orderIds, spec.restrict, spec.cards),
        countKpiCardsOver(orderIds, spec.restrict, valueCards),
      ]);
      const val = new Map(values.map((v) => [v.key, v.count]));
      const all = cards.find((c) => c.key === "all");
      return {
        key,
        label: key === "billing" ? "Proforma Invoice" : "Accounts",
        href: key === "billing" ? "/risansi/departments/billing" : "/risansi/departments/accounts",
        work: all?.count ?? 0,
        workValue: val.get("all") ?? 0,
        statuses: cards
          .filter((c) => cardRole(c) === "status" && c.count > 0)
          .map((c) => ({ label: c.label, count: c.count, value: val.get(c.key) ?? 0, tone: c.tone ?? "neutral" })),
        notIts: [] as MoneyLane["notIts"],
      } satisfies MoneyLane;
    }),
  ]);
  const notIts = reasons.rows
    .filter((r) => r.i !== null)
    .sort((a, b) => Number(a.i) - Number(b.i))
    .map((r) => ({ reason: NOT_MONEY_REASONS[Number(r.i)].reason, count: Number(r.n) }));
  return lanes.map((l) => ({ ...l, notIts }));
}
