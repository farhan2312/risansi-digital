import "server-only";
import { query } from "@/lib/db";
import { PUMP_LIKE } from "@/lib/order-schema";
import { parseDispatchPlanRemarks } from "@/lib/dispatch-plan-remarks";

import { SO_PACKING_STATUSES, basePlateSql, basePlateStepsSql, ecStageStatus, pumpLotsFromEcs, soStageStatus, soStageStatusSql, woodenBoxSql } from "@/lib/assembly";
import { invoiceDispatchedSql } from "@/lib/orders";
import { boiReceivedSql, omClearSql, onlyBillingSql, orderOpenSql, orderStatusSql, releasedSql } from "@/lib/dept-view";

// The Dispatch Plan: the pump SOs that can go out within the next two weeks,
// found from what the departments have already recorded — nothing is kept of
// its own. An SO is on it while all three hold:
//
//   Ready     every pump EC Fully ready, or Partial ready (some of it can
//             go now), or a lot In plan for a date up to two weeks out
//             (overdue plans too: they are still to go out)
//   BOI       every bought-out item in hand, or expected by the vendor
//             within two weeks (an SO with no BOI items has nothing to wait for)
//
// It leaves out what nobody should dispatch: an SO held by Order Making or by
// Central Visibility (CV hold), cancelled, diverted, Only Billing, or already
// fully dispatched. An SO on Accounts hold or Dispatch hold stays on, marked so
// with its reason (it is ready, waiting on a payment or a slip — what Central chases).
//
// Lot by lot: under each SO, its lots that can go out — Fully or Partial ready,
// or In plan up to two weeks out. A lot leaves once a packing slip naming it is
// on a dispatch gone out (Invoice and Delivery Mode); the SO leaves with its
// last lot. An SO whose ECs have no lots is shown as a whole, as before.

/** How far ahead the plan looks, in days. */
export const DISPATCH_PLAN_DAYS = 14;

export type DispatchPlanEc = { id: string; ec_no: string | null; model_no: string | null; quantity: number; status: string | null };

/** One of the SO's lots on the plan: Lot n of every EC (lib/assembly pumpLotsFromEcs). */
export type DispatchPlanLot = {
  n: number;
  /** Its ECs and how many of each (a Spare lot: its ECs, no quantity kept, so null). */
  ecs: { id: string; ec_no: string | null; model_no: string | null; qty: number | null }[];
  qty: number | null;
  /** Planning's status for it (In plan, Partial ready, Fully ready) and its date. */
  status: string;
  ready_date: string | null;
  /** Its assembly (EC words: Pending, Partially assembled, Assembled), next plan date and the day done. */
  assembly: { status: string; plan: string | null; done: string | null };
  /** Aligned on (pump lots). */
  aligned: string | null;
  /** Packed or not (Pending, Packed), its packing plan date and the day packed. */
  packing: { status: string; plan: string | null; done: string | null };
  /** The numbered packing slips naming it, and whether each is on a dispatch (invoice) yet. */
  slips: { no: string; invoiced: boolean }[];
  /** Central Visibility's To Be Dispatch Date for this lot, and who set it; null: the SO's stands. */
  tbd: string | null;
  tbd_by: string | null;
};

/** A bought-out item as order_boi_items keeps it: lib/dept-view boiStatus reads it. */
export type DispatchPlanBoi = Record<string, unknown> & {
  id: string;
  ec_no: string | null;
  name: string | null;
  boi_qty: number | null;
  expected_receipt_date: string | null;
  receipt_date: string | null;
};

/** Assembly's or Packing's word on the SO, with its next planned and last done dates. */
export type DispatchPlanStage = {
  status: string;
  /** The earliest plan date still to be done. */
  next: string | null;
  last: string | null;
  /** The latest plan date of any lot, done or not: the plan date once all is done. */
  planned: string | null;
};

export type DispatchPlanRow = {
  id: string;
  sl_no: number;
  so_no: string | null;
  so_date: string | null;
  reps: string | null;
  zone: string | null;
  po_no: string | null;
  po_date: string | null;
  /** SO Sent to PPC Date (Central's SO Hand Over Date). */
  ppc_date: string | null;
  /** An FR order is a replacement: no payment terms. */
  bill_mode: string | null;
  /** The payment term lines and the PIs raised, as the Orders page reads them (TermPis). */
  term_lines: Record<string, unknown>[];
  pi_docs: Record<string, unknown>[];
  ecs: DispatchPlanEc[];
  /** Its lots on the plan, in lot order; empty when its ECs have no lots (the SO as a whole). */
  lots: DispatchPlanLot[];
  /** Lots still to go but not on the plan: In plan beyond two weeks, or on Hold. */
  later_lots: number;
  /** Lots already dispatched (gone from the plan). */
  dispatched_lots: number[];
  /** Pumps (a Spare SO: quantity) still to go: its lots on the plan, or all of it without lots. */
  pumps: number;
  /** Every pump EC Fully ready. */
  fully_ready: boolean;
  /** When the readiness date is, for a Fully ready SO. */
  ready_date: string | null;
  /** Planning has it Partial ready (not Fully ready): part of it can go now. */
  partial_ready: boolean;
  /** The Partial ready readiness date. */
  partial_date: string | null;
  /** The earliest In plan lot within the window, when not Fully ready. */
  plan_date: string | null;
  boi_total: number;
  boi_in_hand: number;
  /** The latest date a pending item is expected, when any is pending. */
  boi_expected: string | null;
  boi_items: DispatchPlanBoi[];
  /** Accounts' Clear (a held SO is not on the plan), or null while it has not decided. */
  accounts_status: string | null;
  accounts_remarks: string | null;
  assembly: DispatchPlanStage;
  packing: DispatchPlanStage;
  dispatch_target: string | null;
  /** Central Visibility's To Be Dispatch Date (final_dispatch_target_date), and who set it. */
  final_dispatch_target: string | null;
  final_dispatch_target_by: string | null;
  /**
   * The To Be Dispatch Date the plan goes by: the earliest of its lots' (each
   * its own, else the SO's); without lots, the SO's. The filter, cards and sort read it.
   */
  to_be_dispatch: string | null;
  /** Central Visibility's Remarks: reasons from the list, a note, and who set them. */
  remarks: string[];
  remarks_note: string | null;
  remarks_by: string | null;
  /** The SO's Alignment: base plate and wooden box, whether needed and where each stands (as Assembly & Packing's). */
  alignment: {
    base_plate: string | null;
    base_plate_status: string | null;
    base_plate_date: string | null;
    base_plate_steps: { status: string; date: string | null }[];
    wooden_box: string | null;
    wooden_boxes: { source: string; required_qty: number | null; stock_qty: number | null; status: string | null; received_date: string | null; received_qty: number | null }[] | null;
  };
  /** On Dispatch hold (the SO's status set to Hold), and why. */
  dispatch_hold: boolean;
  /** Central Visibility holds the SO, and why. */
  cv_hold: boolean;
  cv_reason: string | null;
  /** Accounts holds the SO, and why. */
  accounts_hold: boolean;
  accounts_hold_reason: string | null;
  /** Dispatch has the SO (a numbered packing slip); before that it is Not at Dispatch yet. */
  in_dispatch: boolean;
  /** Why Dispatch set the status by hand: a Hold's reason, a Final lot pending's. */
  hold_reason: string | null;
  status: string;
};

/** The plan's ECs: a pump SO's pumps (Pump, ROLB), or a Spare SO's spares. */
const PUMP_EC = `it.item_type = ANY($1::text[])`;

/** Which plan: Pump SOs, or Spare SOs. */
export type DispatchPlanKind = "pump" | "spare";

/**
 * A Spare SO's packing, from its readiness lots (packed against its ECs'
 * quantities), in the same words as a pump SO's.
 */
function sparePackingSql(o: string): string {
  const [pending, partial, full] = SO_PACKING_STATUSES;
  const packed = `(SELECT COALESCE(sum(rl.qty), 0) FROM order_ready_lots rl WHERE rl.item_id = s.id AND rl.packed_date IS NOT NULL)`;
  const ecs = `FROM order_items s WHERE s.order_id = ${o}.id AND s.item_type = ANY($1::text[])`;
  return `(CASE
             WHEN NOT EXISTS (SELECT 1 ${ecs} AND ${packed} > 0) THEN '${pending}'
             WHEN NOT EXISTS (SELECT 1 ${ecs} AND ${packed} < COALESCE(NULLIF(s.quantity, 0), 1)) THEN '${full}'
             ELSE '${partial}' END)`;
}
const TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
const HORIZON = `(${TODAY} + $2::int)`;
/** The SO's pump lots that carry a share: what Packing packs. */
const LOTS = `FROM order_ready_lots rl JOIN order_items ri ON ri.id = rl.item_id
               WHERE ri.order_id = so.id AND ri.item_type = ANY($1::text[]) AND COALESCE(rl.qty, 0) > 0`;

export async function listDispatchPlan(kind: DispatchPlanKind = "pump"): Promise<DispatchPlanRow[]> {
  const spare = kind === "spare";
  const result = await query<
    Omit<DispatchPlanRow, "remarks" | "lots" | "later_lots" | "dispatched_lots" | "to_be_dispatch"> & {
      remarks_raw: string | null;
      lot_ecs: Row[] | null;
      slips: RawSlip[] | null;
      horizon: string;
    }
  >(
    `WITH so AS (
       SELECT o.*
         FROM orders o
        WHERE ${releasedSql("o")} AND ${omClearSql("o")} AND ${orderOpenSql("o")} AND NOT ${onlyBillingSql("o")}
          -- A test SO (its SO No. says TEST) is not to be dispatched.
          AND COALESCE(o.so_no, '') !~* 'test'
          AND ${orderStatusSql("o")} <> 'Fully dispatch'
          -- Held by Central Visibility: not to be dispatched until cleared.
          AND COALESCE(o.clearance_status, '') <> 'Hold'
          AND EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND ${PUMP_EC})
          -- The Spare plan: Spare SOs (a pump SO's add-on spare goes with its pumps).
          ${spare ? "AND o.order_type = 'Spare'" : ""}
     ),
     ready AS (
       SELECT it.order_id,
              jsonb_agg(jsonb_build_object('id', it.id, 'ec_no', it.ec_no, 'model_no', it.model_no, 'quantity', COALESCE(it.quantity, 0),
                                           'status', pl.actual_spare_status) ORDER BY it.seq) AS ecs,
              COALESCE(sum(it.quantity), 0)::int AS pumps,
              bool_and(pl.actual_spare_status IS NOT DISTINCT FROM 'Fully ready') AS fully_ready,
              max(pl.planning_readiness_date) AS ready_date,
              -- Partial ready: Planning's status for the SO (a lot partly ready on an
              -- SO still In plan stays In plan, as Planning has it).
              bool_or(pl.actual_spare_status = 'Partial ready') AS partial_ready,
              max(pl.planning_readiness_date) FILTER (WHERE pl.actual_spare_status = 'Partial ready') AS partial_date,
              -- A lot In plan in the window; an EC with no lots, its own In plan date.
              least(
                min(rl.plan_date),
                min(pl.planning_readiness_date) FILTER (
                  WHERE pl.actual_spare_status = 'In plan' AND pl.planning_readiness_date <= ${HORIZON}
                    AND NOT EXISTS (SELECT 1 FROM order_ready_lots x WHERE x.item_id = it.id))
              ) AS plan_date,
              -- A lot Fully or Partial ready (what the lots show, whatever the EC's own status).
              bool_or(EXISTS (SELECT 1 FROM order_ready_lots l WHERE l.item_id = it.id AND COALESCE(l.qty, 0) > 0
                                 AND l.status IN ('Fully ready', 'Partial ready'))) AS lot_ready
         FROM order_items it
         JOIN so ON so.id = it.order_id
         LEFT JOIN order_planning pl ON pl.item_id = it.id
         LEFT JOIN LATERAL (
           SELECT min(l.ready_date) AS plan_date FROM order_ready_lots l
            WHERE l.item_id = it.id AND l.status = 'In plan' AND l.ready_date <= ${HORIZON}
         ) rl ON TRUE
        WHERE ${PUMP_EC}
        GROUP BY it.order_id
     ),
     boi AS (
       SELECT it.order_id,
              count(*)::int AS boi_total,
              count(*) FILTER (WHERE ${boiReceivedSql("b")})::int AS boi_in_hand,
              max(b.expected_receipt_date) FILTER (WHERE NOT ${boiReceivedSql("b")}) AS boi_expected,
              bool_and(${boiReceivedSql("b")} OR b.expected_receipt_date <= ${HORIZON}) AS boi_ok,
              jsonb_agg(jsonb_build_object(
                'id', b.id, 'ec_no', it.ec_no,
                'name', CASE WHEN b.boi_item = 'Others' THEN COALESCE(NULLIF(btrim(b.boi_item_other), ''), 'Others') ELSE b.boi_item END,
                'boi_qty', b.boi_qty, 'stock_allocated_qty', b.stock_allocated_qty, 'received_qty', b.received_qty,
                'vendor_order', b.vendor_order, 'vendor_status', b.vendor_status, 'vendor_name', b.vendor_name,
                'expected_receipt_date', to_char(b.expected_receipt_date, 'YYYY-MM-DD'),
                'receipt_date', to_char(b.receipt_date, 'YYYY-MM-DD')
              ) ORDER BY it.seq, b.created_at) AS boi_items
         FROM order_boi_items b
         JOIN order_items it ON it.id = b.item_id
         JOIN so ON so.id = it.order_id
        GROUP BY it.order_id
     )
     SELECT so.id, so.sl_no::int AS sl_no, so.so_no, to_char(so.so_date, 'YYYY-MM-DD') AS so_date,
            so.reps, so.zone,
            so.po_no, to_char(so.customer_po_date, 'YYYY-MM-DD') AS po_date,
            to_char(so.so_handover_date, 'YYYY-MM-DD') AS ppc_date,
            so.bill_mode,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', t.id, 'term', t.term, 'percent', t.percent::text,
                        'days', t.days, 'documents', t.documents,
                        'term_payment_status', t.term_payment_status,
                        'term_confirmed_date', to_char(t.term_confirmed_date, 'YYYY-MM-DD'),
                        'term_amount_received', t.term_amount_received::text,
                        'term_hold_reason', t.term_hold_reason) ORDER BY t.seq)
                      FROM order_payment_terms t WHERE t.order_id = so.id), '[]'::jsonb) AS term_lines,
            COALESCE((SELECT jsonb_agg(to_jsonb(pd) ORDER BY pd.seq)
                      FROM order_billing_docs pd WHERE pd.order_id = so.id), '[]'::jsonb) AS pi_docs,
            r.ecs, r.pumps, r.fully_ready,
            to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date,
            CASE WHEN r.fully_ready THEN NULL ELSE to_char(r.plan_date, 'YYYY-MM-DD') END AS plan_date,
            (NOT r.fully_ready AND COALESCE(r.partial_ready, false)) AS partial_ready,
            CASE WHEN r.fully_ready THEN NULL ELSE to_char(r.partial_date, 'YYYY-MM-DD') END AS partial_date,
            COALESCE(b.boi_total, 0) AS boi_total, COALESCE(b.boi_in_hand, 0) AS boi_in_hand,
            to_char(b.boi_expected, 'YYYY-MM-DD') AS boi_expected,
            COALESCE(b.boi_items, '[]'::jsonb) AS boi_items,
            NULLIF(so.accounts_hold_status, '') AS accounts_status,
            CASE WHEN so.accounts_hold_status = 'Clear' THEN NULLIF(btrim(so.accounts_hold_remarks), '') END AS accounts_remarks,
            jsonb_build_object(
              'status', ${soStageStatusSql("assembly", "so")},
              'next', (SELECT to_char(min(la.plan_date), 'YYYY-MM-DD') FROM order_lot_assembly la JOIN order_items s ON s.id = la.item_id
                        WHERE s.order_id = so.id AND la.assembled_date IS NULL),
              'last', (SELECT to_char(max(la.assembled_date), 'YYYY-MM-DD') FROM order_lot_assembly la JOIN order_items s ON s.id = la.item_id
                        WHERE s.order_id = so.id),
              'planned', (SELECT to_char(max(la.plan_date), 'YYYY-MM-DD') FROM order_lot_assembly la JOIN order_items s ON s.id = la.item_id
                           WHERE s.order_id = so.id)) AS assembly,
            jsonb_build_object(
              'status', ${spare ? sparePackingSql("so") : soStageStatusSql("packing", "so")},
              'next', (SELECT to_char(min(rl.packing_plan_date), 'YYYY-MM-DD') ${LOTS} AND rl.packed_date IS NULL),
              'last', (SELECT to_char(max(rl.packed_date), 'YYYY-MM-DD') ${LOTS}),
              'planned', (SELECT to_char(max(rl.packing_plan_date), 'YYYY-MM-DD') ${LOTS})) AS packing,
            to_char(COALESCE(so.dispatch_target_revised_date, so.dispatch_target_date), 'YYYY-MM-DD') AS dispatch_target,
            to_char(so.final_dispatch_target_date, 'YYYY-MM-DD') AS final_dispatch_target,
            so.final_dispatch_target_by,
            so.dispatch_plan_remarks AS remarks_raw, so.dispatch_plan_note AS remarks_note, so.dispatch_plan_remarks_by AS remarks_by,
            jsonb_build_object(
              'base_plate', ${basePlateSql("so")}, 'base_plate_status', so.base_plate_status,
              'base_plate_date', to_char(so.base_plate_date, 'YYYY-MM-DD'),
              'base_plate_steps', ${basePlateStepsSql("so")},
              'wooden_box', ${woodenBoxSql("so")},
              'wooden_boxes', (SELECT jsonb_agg(jsonb_build_object(
                                 'source', wb.source, 'required_qty', wb.required_qty, 'stock_qty', wb.stock_qty,
                                 'status', wb.status, 'received_date', to_char(wb.received_date, 'YYYY-MM-DD'),
                                 'received_qty', wb.received_qty) ORDER BY wb.source DESC)
                                FROM order_wooden_boxes wb WHERE wb.order_id = so.id)) AS alignment,
            (COALESCE(so.status_override, '') = 'Hold') AS dispatch_hold,
            (COALESCE(so.clearance_status, '') = 'Hold') AS cv_hold,
            CASE WHEN so.clearance_status = 'Hold'
                 THEN NULLIF(concat_ws(' · ', NULLIF(btrim(so.clearance_hold_reason), ''), NULLIF(btrim(so.clearance_remarks), '')), '') END AS cv_reason,
            (COALESCE(so.accounts_hold_status, '') = 'Hold') AS accounts_hold,
            CASE WHEN so.accounts_hold_status = 'Hold'
                 THEN NULLIF(concat_ws(' · ', NULLIF(btrim(so.accounts_hold_reason), ''), NULLIF(btrim(so.accounts_hold_remarks), '')), '') END AS accounts_hold_reason,
            EXISTS (SELECT 1 FROM order_packing_slips ps WHERE ps.order_id = so.id AND ps.kind = 'actual'
                       AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL) AS in_dispatch,
            CASE WHEN so.status_override = 'Hold' THEN NULLIF(btrim(so.status_reason), '') END AS hold_reason,
            ${orderStatusSql("so")} AS status,
            -- The plan's ECs with their lot rows and each row's assembly entries (lib/assembly pumpLotsFromEcs).
            (SELECT jsonb_agg(jsonb_build_object('id', s.id, 'ec_no', s.ec_no, 'model_no', s.model_no,
                      'ready_lots', COALESCE((
                        SELECT jsonb_agg(to_jsonb(rl) || jsonb_build_object('asm', COALESCE((
                                 SELECT jsonb_agg(jsonb_build_object('id', la.id, 'qty', la.qty, 'plan_date', la.plan_date,
                                          'shift', la.shift, 'assembled_date', la.assembled_date) ORDER BY la.seq)
                                   FROM order_lot_assembly la WHERE la.lot_row_id = rl.id), '[]'::jsonb)) ORDER BY rl.seq)
                          FROM order_ready_lots rl WHERE rl.item_id = s.id), '[]'::jsonb)) ORDER BY s.seq)
               FROM order_items s WHERE s.order_id = so.id AND s.item_type = ANY($1::text[])) AS lot_ecs,
            -- Its numbered packing slips: the lots each names, on a dispatch yet, gone out.
            COALESCE((SELECT jsonb_agg(jsonb_build_object('no', btrim(ps.packing_slip_no), 'lots', COALESCE(ps.lot_nos, '{}'),
                        'invoiced', EXISTS (SELECT 1 FROM order_invoice_slips l WHERE l.packing_slip_id = ps.id),
                        'dispatched', EXISTS (SELECT 1 FROM order_invoice_slips l JOIN order_invoices iv ON iv.id = l.invoice_id
                                               WHERE l.packing_slip_id = ps.id AND ${invoiceDispatchedSql("iv")})) ORDER BY ps.seq)
                        FROM order_packing_slips ps
                       WHERE ps.order_id = so.id AND ps.kind = 'actual' AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL), '[]'::jsonb) AS slips,
            to_char(${HORIZON}, 'YYYY-MM-DD') AS horizon
       FROM so
       JOIN ready r ON r.order_id = so.id
       LEFT JOIN boi b ON b.order_id = so.id
      WHERE (r.fully_ready OR r.partial_ready OR r.plan_date IS NOT NULL OR r.lot_ready)
        -- Pumps wait on their BOI; spares do not.
        ${spare ? "" : "AND COALESCE(b.boi_ok, TRUE)"}
      ORDER BY r.fully_ready DESC, COALESCE(r.partial_ready, false) DESC, r.plan_date NULLS FIRST, so.sl_no`,
    [spare ? ["Spare"] : PUMP_LIKE, DISPATCH_PLAN_DAYS]
  );
  return result.rows.flatMap(({ remarks_raw, lot_ecs, slips, horizon, ...r }) => {
    const row = {
      ...r,
      remarks: parseDispatchPlanRemarks(remarks_raw),
      lots: [],
      later_lots: 0,
      dispatched_lots: [],
      to_be_dispatch: r.final_dispatch_target,
    };
    const withLots = byLots(row, lot_ecs ?? [], slips ?? [], horizon, spare);
    return withLots ? [withLots] : [];
  });
}

type RawSlip = { no: string; lots: number[]; invoiced: boolean; dispatched: boolean };
type Row = Record<string, unknown>;
const READY = ["Fully ready", "Partial ready"];

/**
 * The SO lot by lot: its lots still to go within the window, the rest counted;
 * its readiness, assembly, packing and pumps read again from those lots (the
 * dispatched ones are gone). Null when every lot has gone or none is due: off
 * the plan. An SO whose ECs have no lots stays as it was.
 */
function byLots(row: DispatchPlanRow, lotEcs: Row[], slips: RawSlip[], horizon: string, spare: boolean): DispatchPlanRow | null {
  const ecById = new Map(lotEcs.map((e) => [String(e.id), e]));
  const all = spare ? spareLots(lotEcs) : pumpLotsFromEcs(lotEcs).filter((l) => l.ecs.some((e) => e.qty > 0));
  if (all.length === 0) return row;
  const gone = new Set(slips.filter((s) => s.dispatched).flatMap((s) => s.lots.map(Number)));
  const open = all.filter((l) => !gone.has(l.n));
  const due = (l: LotIn) => READY.includes(l.status) || (l.status === "In plan" && !!l.ready_date && l.ready_date <= horizon);
  const shown = open.filter(due);
  if (shown.length === 0) return null;
  const lots: DispatchPlanLot[] = shown.map((l) => {
    const qty = l.ecs.reduce((t, e) => t + e.qty, 0);
    const assembled = l.ecs.reduce((t, e) => t + Math.min(e.assembled, e.qty), 0);
    return {
      n: l.n,
      ecs: l.ecs.map((e) => {
        const ec = ecById.get(e.id);
        return { id: e.id, ec_no: (ec?.ec_no as string | null) ?? null, model_no: (ec?.model_no as string | null) ?? null, qty: spare ? null : e.qty };
      }),
      qty: spare ? null : qty,
      status: l.status,
      ready_date: l.ready_date || null,
      assembly: spare
        ? { status: "", plan: null, done: null }
        : { status: ecStageStatus(assembled, qty, "assembly"), plan: l.assembly_plan_date || null, done: l.assembled_date || null },
      aligned: spare ? null : l.alignment_date || null,
      packing: { status: l.packed_date ? "Packed" : "Pending", plan: l.packing_plan_date || null, done: l.packed_date || null },
      slips: slips.filter((s) => !s.dispatched && s.lots.map(Number).includes(l.n)).map((s) => ({ no: s.no, invoiced: s.invoiced })),
      tbd: l.dispatch_target || null,
      tbd_by: l.dispatch_target_by || null,
    };
  });
  const dates = (xs: (string | null)[]) => xs.filter((d): d is string => !!d).sort();
  const ready = lots.filter((l) => READY.includes(l.status));
  // Every lot still to go is Fully ready (none later or on Hold).
  const fully = open.length === shown.length && lots.every((l) => l.status === "Fully ready");
  const plan = dates(lots.filter((l) => l.status === "In plan").map((l) => l.ready_date))[0] ?? null;
  const stage = (pick: (l: DispatchPlanLot) => DispatchPlanLot["packing"], words: "assembly" | "packing"): DispatchPlanStage => {
    const st = lots.map(pick);
    const done = (s: DispatchPlanLot["packing"]) => !!s.done;
    return {
      status: soStageStatus(
        st.map((s) => s.status),
        words
      ),
      next: dates(st.filter((s) => !done(s)).map((s) => s.plan))[0] ?? null,
      last: dates(st.map((s) => s.done)).pop() ?? null,
      planned: dates(st.map((s) => s.plan)).pop() ?? null,
    };
  };
  return {
    ...row,
    lots,
    later_lots: open.length - shown.length,
    dispatched_lots: [...gone].filter((n) => all.some((l) => l.n === n)).sort((a, b) => a - b),
    to_be_dispatch: dates(lots.map((l) => l.tbd ?? row.final_dispatch_target))[0] ?? null,
    // A Spare lot keeps no quantity: the SO's stands.
    pumps: spare ? row.pumps : lots.reduce((t, l) => t + (l.qty ?? 0), 0),
    fully_ready: fully,
    ready_date: fully ? (dates(lots.map((l) => l.ready_date)).pop() ?? null) : row.ready_date,
    partial_ready: !fully && ready.length > 0,
    partial_date: !fully && ready.length > 0 ? (dates(ready.map((l) => l.ready_date)).pop() ?? null) : null,
    plan_date: fully ? null : plan,
    assembly: spare ? row.assembly : stage((l) => l.assembly, "assembly"),
    packing: spare ? { ...stage((l) => l.packing, "packing"), status: spareWord(lots) } : stage((l) => l.packing, "packing"),
  };
}

/** A lot as byLots reads it: a pump lot (lib/assembly PumpLot), or a Spare lot (spareLots). */
type LotIn = Pick<
  ReturnType<typeof pumpLotsFromEcs>[number],
  | "n"
  | "status"
  | "ready_date"
  | "ecs"
  | "assembly_plan_date"
  | "assembled_date"
  | "alignment_date"
  | "packing_plan_date"
  | "packed_date"
  | "dispatch_target"
  | "dispatch_target_by"
>;

/**
 * A Spare SO's lots: lot n is each EC's n-th lot row, every EC that has one.
 * A Spare lot keeps no quantity (it is packed against the ECs'), and no assembly.
 */
function spareLots(lotEcs: Row[]): LotIn[] {
  const per = lotEcs.map((ec) => ({ id: String(ec.id), rows: Array.isArray(ec.ready_lots) ? (ec.ready_lots as Row[]) : [] }));
  const count = Math.max(0, ...per.map((p) => p.rows.length));
  const out: LotIn[] = [];
  for (let i = 0; i < count; i++) {
    const rows = per.map((p) => p.rows[i]).filter(Boolean);
    const pick = (k: string) => rows.map((r) => (r[k] == null ? "" : String(r[k]))).find(Boolean) ?? "";
    out.push({
      n: i + 1,
      status: pick("status"),
      ready_date: pick("ready_date").slice(0, 10),
      ecs: per.filter((p) => p.rows[i]).map((p) => ({ id: p.id, qty: 0, row_id: String(p.rows[i].id), assembled: 0 })),
      assembly_plan_date: "",
      assembled_date: "",
      alignment_date: "",
      packing_plan_date: pick("packing_plan_date").slice(0, 10),
      packed_date: pick("packed_date").slice(0, 10),
      dispatch_target: pick("final_dispatch_target_date").slice(0, 10),
      dispatch_target_by: pick("final_dispatch_target_by"),
    });
  }
  return out;
}

/** A Spare SO's packing from its lots on the plan, in the SO's words. */
function spareWord(lots: DispatchPlanLot[]): string {
  const [pending, partial, full] = SO_PACKING_STATUSES;
  const packed = lots.filter((l) => l.packing.done).length;
  return packed === 0 ? pending : packed === lots.length ? full : partial;
}
