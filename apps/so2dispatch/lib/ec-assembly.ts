import "server-only";
// How far Assembly has got on each pump EC, for a department that waits on it
// (Quality): its quantity, what Planning has ready, how many are assembled
// and the last day any were; and its SO's base plate, lot by lot.

import { query } from "@/lib/db";
import { alignmentLotsSql, basePlateSql, basePlateStepsSql } from "@/lib/assembly";
import { ecQcStatusSql, lotDocsDoneSql, lotPartialSql, lotReadySql, lotSubmittedSql, qcLotTargetSql, qcTargetSql } from "@/lib/qc-filter";

/**
 * An EC as Quality follows it: its status (qc-filter) and Quality target; the
 * day Planning had all of it ready; Assembly's next (else last) planned day;
 * and its alignment — the next (else last) planned day, how many of its
 * pumps need it, are aligned or need none, and the last day aligned.
 */
export type EcQuality = {
  status: string;
  /** The EC's quantity. */
  qty: number;
  target: string | null;
  /** A pump EC's lots, Quality's documents going lot by lot (none: once, for the whole EC). */
  lots: EcQcLot[];
  fully_ready: string | null;
  asm_plan: string | null;
  align_plan: string | null;
  align: { yes: number; no: number; aligned: number; last: string | null };
};

/** One lot of a pump EC as Quality follows it: ready (aligned, or assembled where it needs no alignment) and its target; its documents all in, or some. */
export type EcQcLot = {
  id: string;
  n: number;
  qty: number;
  ready: string | null;
  target: string | null;
  submitted: boolean;
  partial?: boolean;
  /** Its clock starts at alignment (false: an older lot marked alignment Not needed, at its assembly). */
  aligned?: boolean;
  /** The lot's own assembly — the next plan for what is not assembled (else the last), the day all of it was — and alignment ("Yes" needed, "No" not), plan and actual. */
  asm_plan?: string | null;
  asm_actual?: string | null;
  final_alignment?: string | null;
  align_plan?: string | null;
  align_actual?: string | null;
  /** The day its documents were all in (Quality's TAT), and why late. */
  done?: string | null;
  tat_reason?: string | null;
  tat_remarks?: string | null;
};

/** Every EC's Quality trail, by EC id (a Spare's has only its status). */
export async function listEcQuality(itemIds: string[]): Promise<Record<string, EcQuality>> {
  if (!itemIds.length) return {};
  const r = await query<EcQuality & { id: string }>(
    `SELECT it.id,
            ${ecQcStatusSql("it", "o")} AS status,
            COALESCE(it.quantity, 0)::int AS qty,
            to_char(${qcTargetSql("it", "o")}, 'YYYY-MM-DD') AS target,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', ql.id, 'n', ql.n, 'qty', ql.qty,
                        'ready', to_char(${lotReadySql("ql")}, 'YYYY-MM-DD'),
                        'target', to_char(${qcLotTargetSql("ql")}, 'YYYY-MM-DD'),
                        'submitted', ${lotSubmittedSql("ql", "it", "o")},
                        'partial', ${lotPartialSql("ql", "it", "o")},
                        'aligned', ql.final_alignment = 'Yes',
                        'final_alignment', ql.final_alignment,
                        'align_plan', to_char(ql.alignment_plan_date, 'YYYY-MM-DD'),
                        'align_actual', to_char(ql.alignment_date, 'YYYY-MM-DD'),
                        'asm_plan', (SELECT to_char(COALESCE(min(la.plan_date) FILTER (WHERE la.assembled_date IS NULL), max(la.plan_date)), 'YYYY-MM-DD')
                                       FROM order_lot_assembly la WHERE la.lot_row_id = ql.id AND la.item_id = it.id),
                        'asm_actual', (SELECT CASE WHEN COALESCE(sum(la.qty) FILTER (WHERE la.assembled_date IS NOT NULL), 0) >= ql.qty
                                                   THEN to_char(max(la.assembled_date), 'YYYY-MM-DD') END
                                         FROM order_lot_assembly la WHERE la.lot_row_id = ql.id AND la.item_id = it.id),
                        'done', CASE WHEN ${lotSubmittedSql("ql", "it", "o")} THEN to_char(${lotDocsDoneSql("ql", "it", "o")}, 'YYYY-MM-DD') END,
                        'tat_reason', ql.qc_tat_reason, 'tat_remarks', ql.qc_tat_remarks) ORDER BY ql.n)
                        FROM (SELECT rl.*, row_number() OVER (ORDER BY rl.seq) AS n
                                FROM order_ready_lots rl
                               WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0 AND it.item_type IN ('Pump', 'ROLB')) ql), '[]'::jsonb) AS lots,
            (SELECT CASE WHEN COALESCE(it.quantity, 0) > 0
                          AND COALESCE(sum(rl.qty) FILTER (WHERE rl.status = 'Fully ready'), 0) >= it.quantity
                     THEN to_char(max(rl.ready_date) FILTER (WHERE rl.status = 'Fully ready'), 'YYYY-MM-DD') END
               FROM order_ready_lots rl WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0) AS fully_ready,
            (SELECT to_char(COALESCE(min(la.plan_date) FILTER (WHERE la.assembled_date IS NULL), max(la.plan_date)), 'YYYY-MM-DD')
               FROM order_lot_assembly la WHERE la.item_id = it.id) AS asm_plan,
            (SELECT to_char(COALESCE(min(rl.alignment_plan_date) FILTER (WHERE rl.alignment_date IS NULL), max(rl.alignment_plan_date)), 'YYYY-MM-DD')
               FROM order_ready_lots rl
              WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0 AND rl.final_alignment = 'Yes') AS align_plan,
            (SELECT jsonb_build_object(
                      'yes', COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'Yes'), 0),
                      'no', COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'No'), 0),
                      'aligned', COALESCE(sum(rl.qty) FILTER (WHERE rl.final_alignment = 'Yes' AND rl.alignment_date IS NOT NULL), 0),
                      'last', to_char(max(rl.alignment_date) FILTER (WHERE rl.final_alignment = 'Yes'), 'YYYY-MM-DD'))
               FROM order_ready_lots rl WHERE rl.item_id = it.id AND COALESCE(rl.qty, 0) > 0) AS align
       FROM order_items it JOIN orders o ON o.id = it.order_id
      WHERE it.id = ANY($1::uuid[])`,
    [itemIds]
  );
  return Object.fromEntries(r.rows.map(({ id, ...q }) => [id, q]));
}

export type EcAssembly = { qty: number; ready: number; assembled: number; lastAssembled: string | null; alignment: unknown };

/** Each pump EC's assembly, by EC id. A Spare EC has none and is left out. */
export async function listEcAssembly(itemIds: string[]): Promise<Record<string, EcAssembly>> {
  if (!itemIds.length) return {};
  const r = await query<{ id: string; qty: number | null; ready: number | null; assembled: number; last: string | null; alignment: unknown }>(
    `SELECT it.id, it.quantity AS qty,
            (SELECT pl.ready_qty FROM order_planning pl WHERE pl.item_id = it.id) AS ready,
            COALESCE((SELECT sum(la.qty) FROM order_lot_assembly la
                       WHERE la.item_id = it.id AND la.assembled_date IS NOT NULL), 0)::int AS assembled,
            (SELECT to_char(max(la.assembled_date), 'YYYY-MM-DD') FROM order_lot_assembly la
              WHERE la.item_id = it.id AND la.assembled_date IS NOT NULL) AS last,
            -- The SO's base plate and its alignment lots, as Assembly & Packing has them.
            (SELECT jsonb_build_object('base_plate', ${basePlateSql("oa")}, 'base_plate_status', oa.base_plate_status,
                                       'base_plate_date', to_char(oa.base_plate_date, 'YYYY-MM-DD'),
                                       'base_plate_steps', ${basePlateStepsSql("oa")}, 'lots', ${alignmentLotsSql("oa")})
               FROM orders oa WHERE oa.id = it.order_id) AS alignment
       FROM order_items it
      WHERE it.id = ANY($1::uuid[]) AND it.item_type IN ('Pump', 'ROLB')`,
    [itemIds]
  );
  return Object.fromEntries(
    r.rows.map((x) => [x.id, { qty: Number(x.qty ?? 0), ready: Number(x.ready ?? 0), assembled: x.assembled, lastAssembled: x.last, alignment: x.alignment }])
  );
}
