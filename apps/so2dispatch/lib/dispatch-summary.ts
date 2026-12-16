import "server-only";
// The month-wise Pump & Spare dispatch summary, read off the invoices and
// challans Dispatch records (order_invoices): each with a Dispatch Date is
// one dispatch, in that month, Pump or Spare by its SO's order type. Test SOs
// are left out.

import { query } from "@/lib/db";
import { TEST_SO_SQL } from "@/lib/orders";
import { orderStatusSql } from "@/lib/dept-view";
import {
  DISPATCH_KINDS,
  EMPTY_FIGURES,
  monthsBetween,
  type DispatchKind,
  type DispatchSummary,
  type KindFigures,
  type RankRow,
} from "@/lib/dispatch-summary-shared";

/** Each dispatch in the period, with what the summary counts of it. */
const DISPATCHES = `
  SELECT i.order_id,
         to_char(i.dispatch_date, 'YYYY-MM') AS month,
         CASE WHEN o.order_type = 'Spare' THEN 'spare' ELSE 'pump' END AS kind,
         (NULLIF(btrim(i.challan_no), '') IS NOT NULL OR (COALESCE(i.challan_value, 0) > 0 AND COALESCE(i.invoice_value, 0) = 0)) AS is_challan,
         COALESCE(i.invoice_value, 0) AS inv_value,
         COALESCE(i.challan_value, 0) AS ch_value,
         -- What went out: the invoice's (or challan's) quantity; a Pump SO's
         -- one dispatch with none entered, its pumps.
         COALESCE(NULLIF(i.invoice_quantity, 0), NULLIF(i.challan_quantity, 0), NULLIF(i.packing_quantity, 0),
                  CASE WHEN COALESCE(o.order_type, '') <> 'Spare'
                        AND (SELECT count(*) FROM order_invoices x WHERE x.order_id = o.id AND x.dispatch_date IS NOT NULL) = 1
                       THEN (SELECT sum(it.quantity) FROM order_items it WHERE it.order_id = o.id AND it.item_type IN ('Pump', 'ROLB')) END,
                  0) AS qty,
         i.dispatch_date <= o.dispatch_target_date AS on_time,
         o.dispatch_target_date IS NOT NULL AS has_target,
         i.dispatch_date - o.so_date AS days,
         NULLIF(btrim(o.client_name), '') AS client,
         NULLIF(btrim(o.zone), '') AS zone
    FROM order_invoices i
    JOIN orders o ON o.id = i.order_id
   WHERE i.dispatch_date >= $1::date AND i.dispatch_date < $2::date
     AND NOT ${TEST_SO_SQL("o")}`;

type Agg = {
  dispatches: number;
  sos: number;
  qty: number;
  value: string;
  challans: number;
  ch_value: string;
  on_time: number;
  with_target: number;
  avg_days: string | null;
};

const AGG = `count(*)::int AS dispatches,
             count(DISTINCT order_id)::int AS sos,
             COALESCE(sum(qty), 0)::int AS qty,
             COALESCE(sum(inv_value), 0) AS value,
             count(*) FILTER (WHERE is_challan)::int AS challans,
             COALESCE(sum(ch_value), 0) AS ch_value,
             count(*) FILTER (WHERE on_time)::int AS on_time,
             count(*) FILTER (WHERE has_target)::int AS with_target,
             avg(days) FILTER (WHERE days >= 0) AS avg_days`;

const figures = (r: Agg | undefined, fully = 0): KindFigures =>
  r
    ? {
        dispatches: r.dispatches,
        sos: r.sos,
        qty: r.qty,
        value: Number(r.value) || 0,
        challans: r.challans,
        challanValue: Number(r.ch_value) || 0,
        fullyDispatched: fully,
        onTime: r.on_time,
        withTarget: r.with_target,
        avgDays: r.avg_days === null ? null : Number(r.avg_days),
      }
    : { ...EMPTY_FIGURES, fullyDispatched: fully };

/** The months `from` to `to` (YYYY-MM), both in. */
export async function getDispatchSummary(from: string, to: string): Promise<DispatchSummary> {
  const months = monthsBetween(from, to);
  const start = `${from}-01`;
  const [y, m] = to.split("-").map(Number);
  const end = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
  const params = [start, end];

  const [byMonth, byKind, fully, clients, zones] = await Promise.all([
    query<Agg & { month: string; kind: DispatchKind }>(`WITH d AS (${DISPATCHES}) SELECT month, kind, ${AGG} FROM d GROUP BY 1, 2`, params),
    query<Agg & { kind: DispatchKind }>(`WITH d AS (${DISPATCHES}) SELECT kind, ${AGG} FROM d GROUP BY 1`, params),
    // SOs Fully dispatched, in the month of their last dispatch.
    query<{ month: string; kind: DispatchKind; n: number }>(
      `SELECT to_char(last, 'YYYY-MM') AS month, kind, count(*)::int AS n
         FROM (SELECT o.id, CASE WHEN o.order_type = 'Spare' THEN 'spare' ELSE 'pump' END AS kind, max(i.dispatch_date) AS last
                 FROM orders o JOIN order_invoices i ON i.order_id = o.id
                WHERE i.dispatch_date IS NOT NULL AND ${orderStatusSql("o")} = 'Fully dispatch' AND NOT ${TEST_SO_SQL("o")}
                GROUP BY o.id, 2) s
        WHERE last >= $1::date AND last < $2::date
        GROUP BY 1, 2`,
      params
    ),
    query<{ kind: DispatchKind; label: string; value: string; sos: number; qty: number }>(
      `WITH d AS (${DISPATCHES})
       SELECT kind, COALESCE(client, 'Not set') AS label, COALESCE(sum(inv_value), 0) AS value, count(DISTINCT order_id)::int AS sos, COALESCE(sum(qty), 0)::int AS qty
         FROM d GROUP BY 1, 2`,
      params
    ),
    query<{ kind: DispatchKind; label: string; value: string; sos: number; qty: number }>(
      `WITH d AS (${DISPATCHES})
       SELECT kind, COALESCE(zone, 'Not set') AS label, COALESCE(sum(inv_value), 0) AS value, count(DISTINCT order_id)::int AS sos, COALESCE(sum(qty), 0)::int AS qty
         FROM d GROUP BY 1, 2`,
      params
    ),
  ]);

  const fullyAt = (month: string | null, kind: DispatchKind) =>
    fully.rows.filter((r) => (month === null || r.month === month) && r.kind === kind).reduce((t, r) => t + r.n, 0);
  const ranked = (rows: { kind: DispatchKind; label: string; value: string; sos: number; qty: number }[], kind: DispatchKind): RankRow[] =>
    rows
      .filter((r) => r.kind === kind)
      .map((r) => ({ label: r.label, value: Number(r.value) || 0, sos: r.sos, qty: r.qty }))
      .sort((a, b) => b.value - a.value || b.sos - a.sos);

  const per = (kind: DispatchKind, pick: (k: DispatchKind) => KindFigures) => [kind, pick(kind)] as const;
  return {
    generatedAt: new Date().toISOString(),
    valued: true,
    from,
    to,
    months: months.map((month) => ({
      month,
      ...(Object.fromEntries(
        DISPATCH_KINDS.map((k) => per(k, (kind) => figures(byMonth.rows.find((r) => r.month === month && r.kind === kind), fullyAt(month, kind))))
      ) as Record<DispatchKind, KindFigures>),
    })),
    totals: Object.fromEntries(
      DISPATCH_KINDS.map((k) => per(k, (kind) => figures(byKind.rows.find((r) => r.kind === kind), fullyAt(null, kind))))
    ) as Record<DispatchKind, KindFigures>,
    clients: Object.fromEntries(DISPATCH_KINDS.map((k) => [k, ranked(clients.rows, k)])) as Record<DispatchKind, RankRow[]>,
    zones: Object.fromEntries(DISPATCH_KINDS.map((k) => [k, ranked(zones.rows, k)])) as Record<DispatchKind, RankRow[]>,
  };
}
