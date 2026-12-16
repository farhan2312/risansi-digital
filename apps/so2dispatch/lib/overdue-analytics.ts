import "server-only";
// The Audit Log's Escalations & Overdue tab: every escalation, and every SO
// overdue in a department right now exactly as that department's Overdue
// card counts it (the same card, over the same queue, as the department page
// and the Orders page's board), with the details to chase each one. Read only.

import { query } from "@/lib/db";
import { listAllEscalations } from "@/lib/alerts";
import { boardFilterOf, overdueCardSpec } from "@/lib/dept-board";
import { BOARD_DEPTS, deptsFor, type BoardDeptKey } from "@/lib/dept-board-keys";
import { listOrderDeptStatuses, listOrderIdsMatching, TEST_SO_SQL, type DeptCell, type EcDeptStatus } from "@/lib/orders";
import { assemblyDueSql } from "@/lib/dept-view";
import { PLANNING_DATE_MET_SQL } from "@/lib/reminders";
import { ecQcOverdueSql, qcTargetSql } from "@/lib/qc-filter";
import { orderTypeText } from "@/lib/order-schema";
import { roleLabel } from "@/lib/roles";
import type { AuditWindow } from "@/lib/audit";
import type { EscalationItem, OverdueAnalytics, OverdueDept, OverdueRow } from "@/lib/overdue-analytics-shared";

const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/** The date each department is late against, over o: the earliest one passed. */
const DUE_SQL: Partial<Record<BoardDeptKey, string>> = {
  // Drawing goes by its own readiness date (lib/orders deptOverdueOwn).
  drawing: "o.drg_readiness_date",
  purchase: "o.purchase_target_date",
  planning: `(SELECT min(opl.planning_readiness_date) FROM order_items it JOIN order_planning opl ON opl.item_id = it.id
               WHERE it.order_id = o.id AND opl.planning_readiness_date < ${TODAY_IST}
                 AND NOT ${PLANNING_DATE_MET_SQL("it", "opl")})`,
  quality: `(SELECT min(${qcTargetSql("it", "o")}) FROM order_items it WHERE it.order_id = o.id AND ${ecQcOverdueSql("it", "o")})`,
  assembly: `(SELECT min(${assemblyDueSql("it")}) FROM order_items it WHERE it.order_id = o.id)`,
  packing: `(SELECT min(${assemblyDueSql("it")}) FROM order_items it WHERE it.order_id = o.id)`,
};

/** Each department's target in order_target_revisions (Planning's readiness date has none). */
const REVISION_KEY: Partial<Record<BoardDeptKey, string>> = {
  drawing: "drawing",
  purchase: "purchase",
  quality: "quality",
  assembly: "packing",
  packing: "packing",
};

/** The side a department's delays are logged from (order_messages.dept_role). */
const DELAY_ROLE: Partial<Record<BoardDeptKey, string>> = {
  drawing: "drawing",
  purchase: "purchase",
  planning: "planning",
  quality: "qc",
  assembly: "assembly",
  packing: "assembly",
};

/** Where an EC stands in the department, as its page reads it. */
const EC_CELL: Partial<Record<BoardDeptKey, (e: EcDeptStatus) => DeptCell>> = {
  drawing: (e) => e.drawing,
  purchase: (e) => e.purchase,
  quality: (e) => e.quality,
  planning: (e) => e.planning,
  assembly: (e) => e.assembly,
  packing: (e) => e.assembly,
};

const TARGET_LABEL: Record<string, string> = {
  drawing: "Drawing",
  purchase: "Purchase",
  quality: "Quality",
  packing: "Packing",
  dispatch: "Dispatch",
};

const VALUE_INR = `COALESCE(o.order_value_inr, CASE WHEN upper(COALESCE(o.order_currency, 'INR')) = 'INR' THEN o.order_value END, 0)::float8`;

type Head = {
  id: string;
  sl_no: number;
  so_no: string | null;
  client_name: string | null;
  order_type: string | null;
  spare_type: string | null;
  zone: string | null;
  reps: string | null;
  value: number;
  due: string | null;
  days_late: number | null;
  late_ecs: number | null;
};

type Delay = { order_id: string; dept_role: string; body: string; at: string; by: string | null };

export async function getOverdueAnalytics(window: AuditWindow): Promise<OverdueAnalytics> {
  const generatedAt = new Date().toISOString();
  const kinds = ["pump", "spare"] as const;
  // The SOs of each kind, as the Orders page's board takes them.
  const idsByKind = Object.fromEntries(
    await Promise.all(
      kinds.map(async (k) => [k, await listOrderIdsMatching(boardFilterOf({ role: "admin" }, (key) => (key === "type" ? k : undefined)))] as const)
    )
  ) as Record<(typeof kinds)[number], string[]>;

  // Every department card with an Overdue card, Pump's then Spare's, in the flow's order.
  const specs = kinds
    .flatMap((kind) => deptsFor(kind).map((d) => ({ kind, dept: d.key as BoardDeptKey, label: d.label, spec: overdueCardSpec(d.key, kind) })))
    .filter((s) => s.spec)
    .sort(
      (a, b) =>
        BOARD_DEPTS.findIndex((d) => d.key === a.dept) - BOARD_DEPTS.findIndex((d) => d.key === b.dept) ||
        a.kind.localeCompare(b.kind)
    );

  const [perDept, escalations] = await Promise.all([
    Promise.all(
      specs.map(async (s) => {
        const ids = idsByKind[s.kind];
        if (!ids.length) return { ...s, heads: [] as Head[] };
        const due = DUE_SQL[s.dept] ?? "NULL::date";
        const r = await query<Head>(
          `SELECT o.id::text AS id, o.sl_no::int AS sl_no, o.so_no, o.client_name, o.order_type, o.spare_type,
                  o.zone, o.reps, ${VALUE_INR} AS value,
                  to_char(d.due, 'YYYY-MM-DD') AS due, (${TODAY_IST} - d.due)::int AS days_late,
                  ${s.dept === "quality" ? `(SELECT count(*) FROM order_items it WHERE it.order_id = o.id AND ${ecQcOverdueSql("it", "o")})::int` : "NULL::int"} AS late_ecs
             FROM orders o
             CROSS JOIN LATERAL (SELECT (${due})::date AS due) d
            WHERE o.id = ANY($1::uuid[]) AND (${s.spec!.restrict}) AND (${s.spec!.sql}) AND NOT ${TEST_SO_SQL("o")}
            ORDER BY d.due ASC NULLS LAST, o.sl_no ASC`,
          [ids]
        );
        return { ...s, heads: r.rows };
      })
    ),
    listAllEscalations(),
  ]);

  const deptIds = [...new Set(perDept.flatMap((d) => d.heads.map((h) => h.id)))];
  const escIds = escalations.map((e) => e.id);
  const allIds = [...new Set([...deptIds, ...escIds])];

  const [statuses, revisions, delays, escHeads, periodRevisions, periodDelays] = await Promise.all([
    listOrderDeptStatuses(deptIds),
    allIds.length
      ? query<{ order_id: string; target_key: string; n: number }>(
          `SELECT order_id::text, target_key, (max(seq) - 1)::int AS n
             FROM order_target_revisions WHERE order_id = ANY($1::uuid[]) GROUP BY 1, 2`,
          [allIds]
        )
      : null,
    allIds.length
      ? query<Delay>(
          `SELECT DISTINCT ON (m.order_id, m.dept_role) m.order_id::text, m.dept_role, m.body,
                  to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at,
                  COALESCE(m.author_name, u.full_name) AS by
             FROM order_messages m LEFT JOIN users u ON u.id = m.author_id
            WHERE m.kind = 'delay' AND m.order_id = ANY($1::uuid[])
            ORDER BY m.order_id, m.dept_role, m.created_at DESC`,
          [allIds]
        )
      : null,
    escIds.length
      ? query<Omit<Head, "due" | "days_late" | "late_ecs">>(
          `SELECT o.id::text AS id, o.sl_no::int AS sl_no, o.so_no, o.client_name, o.order_type, o.spare_type,
                  o.zone, o.reps, ${VALUE_INR} AS value
             FROM orders o WHERE o.id = ANY($1::uuid[])`,
          [escIds]
        )
      : null,
    query<{ key: string; n: number }>(
      `SELECT r.target_key AS key, count(*)::int AS n
         FROM order_target_revisions r JOIN orders o ON o.id = r.order_id
        WHERE r.seq > 1 AND NOT ${TEST_SO_SQL("o")}
          AND ($1::timestamptz IS NULL OR r.created_at >= $1) AND ($2::timestamptz IS NULL OR r.created_at < $2)
        GROUP BY 1`,
      [window.since, window.until]
    ),
    query<{ key: string; n: number }>(
      `SELECT m.dept_role AS key, count(*)::int AS n
         FROM order_messages m JOIN orders o ON o.id = m.order_id
        WHERE m.kind = 'delay' AND NOT ${TEST_SO_SQL("o")}
          AND ($1::timestamptz IS NULL OR m.created_at >= $1) AND ($2::timestamptz IS NULL OR m.created_at < $2)
        GROUP BY 1`,
      [window.since, window.until]
    ),
  ]);

  const revOf = new Map<string, number>();
  for (const r of revisions?.rows ?? []) revOf.set(`${r.order_id}|${r.target_key}`, Number(r.n));
  const delayOf = new Map<string, Delay[]>();
  for (const d of delays?.rows ?? []) delayOf.set(d.order_id, [...(delayOf.get(d.order_id) ?? []), d]);
  const asDelay = (d: Delay | undefined) => (d ? { reason: d.body, at: d.at, by: d.by ?? roleLabel(d.dept_role) } : null);

  const depts: OverdueDept[] = [];
  const rows: OverdueRow[] = [];
  const overdueIn = new Map<string, string[]>();
  for (const d of perDept) {
    const key = `${d.dept}:${d.kind}`;
    const label = `${d.label} · ${d.kind === "pump" ? "Pump" : "Spare"}`;
    depts.push({
      key,
      label,
      count: d.heads.length,
      ...(d.dept === "quality" ? { ecs: d.heads.reduce((n, h) => n + Number(h.late_ecs ?? 0), 0) } : {}),
    });
    for (const h of d.heads) {
      overdueIn.set(h.id, [...(overdueIn.get(h.id) ?? []), label]);
      // Where its ECs stand in the department: how many at each status.
      const cell = EC_CELL[d.dept];
      const tally = new Map<string, number>();
      for (const e of statuses.get(h.id)?.ecs ?? []) {
        const c = cell?.(e);
        if (!c || c.state === "na" || c.label === "—") continue;
        tally.set(c.label, (tally.get(c.label) ?? 0) + 1);
      }
      const revKey = REVISION_KEY[d.dept];
      const role = DELAY_ROLE[d.dept];
      rows.push({
        dept: key,
        id: h.id,
        sl_no: Number(h.sl_no),
        so_no: h.so_no || `#${h.sl_no}`,
        client: h.client_name ?? "",
        order_type: orderTypeText(h),
        due: h.due,
        days_late: Math.max(0, Number(h.days_late ?? 0)),
        status: [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${n} ${l}`).join(" · "),
        zone: h.zone ?? "",
        reps: h.reps ?? "",
        value: Number(h.value) || 0,
        revisions: revKey ? (revOf.get(`${h.id}|${revKey}`) ?? 0) : null,
        delay: asDelay(role ? delayOf.get(h.id)?.find((x) => x.dept_role === role) : undefined),
      });
    }
  }
  rows.sort((a, b) => b.days_late - a.days_late || a.sl_no - b.sl_no);

  const escHead = new Map((escHeads?.rows ?? []).map((h) => [h.id, h]));
  const escalationItems: EscalationItem[] = escalations.map((e) => {
    const h = escHead.get(e.id);
    const latest = [...(delayOf.get(e.id) ?? [])].sort((a, b) => b.at.localeCompare(a.at))[0];
    return {
      id: e.id,
      sl_no: e.sl_no,
      so_no: e.so_no || `#${e.sl_no}`,
      client: e.client_name ?? "",
      order_type: h ? orderTypeText(h) : "",
      due: e.due_date,
      days_late: e.days_overdue,
      status: e.status ?? "",
      zone: h?.zone ?? "",
      reps: h?.reps ?? "",
      value: Number(h?.value) || 0,
      revisions: revOf.get(`${e.id}|dispatch`) ?? 0,
      also: overdueIn.get(e.id) ?? [],
      delay: asDelay(latest),
    };
  });

  const byCount = (a: { count: number; label: string }, b: { count: number; label: string }) => b.count - a.count || a.label.localeCompare(b.label);
  return {
    generatedAt,
    depts,
    rows,
    escalations: escalationItems,
    revisions: periodRevisions.rows.map((r) => ({ key: r.key, label: TARGET_LABEL[r.key] ?? r.key, count: Number(r.n) })).sort(byCount),
    delays: periodDelays.rows.map((r) => ({ key: r.key, label: roleLabel(r.key), count: Number(r.n) })).sort(byCount),
  };
}
