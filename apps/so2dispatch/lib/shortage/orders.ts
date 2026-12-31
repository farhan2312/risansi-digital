import "server-only";
import { query } from "@/lib/db";
import { soToBeDispatchSql } from "@/lib/orders";
import { gadStandardOf } from "@/lib/part-drawings";
import { partItemsOf } from "@/lib/order-validation";
import type { Order } from "@/lib/shortage/engine";

// Shortage planning (temporary module): the open SOs and their ECs, read live
// from SO2Dispatch. The module's only look at SO2Dispatch's tables, and a
// SELECT only: it writes nothing there.
//
//   open      not Fully dispatched, Cancelled, Diverted or on Hold; no test SOs
//   pumps     only: Spare ECs are left out for now (the engine still takes them)
//   ready     a pump EC's pumps assembled, lot by lot up to the lot's quantity
//   due       the SO's To Be Dispatch Date (its earliest lot still to go),
//             else its delivery date as per SO

type Row = {
  order_id: string;
  so_no: string;
  client_name: string | null;
  bill_mode: string | null;
  ld: string | null;
  due: string | null;
  ec_id: string;
  ec_no: string | null;
  ec_date: string | null;
  item_type: string | null;
  model_no: string | null;
  internal_model: string | null;
  quantity: number;
  part_items: unknown;
  part_drawing: string | null;
  spare_ready: boolean;
  assembled: number;
};

export async function loadOpenOrders(): Promise<Order[]> {
  const { rows } = await query<Row>(
    `SELECT o.id::text AS order_id, o.so_no, o.client_name, o.bill_mode, o.ld,
            to_char(COALESCE(${soToBeDispatchSql("o")}, o.delivery_date_as_per_so), 'YYYY-MM-DD') AS due,
            it.id::text AS ec_id, it.ec_no, to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date, it.item_type,
            it.model_no, it.internal_model, COALESCE(it.quantity, 0)::int AS quantity, it.part_items,
            pl.part_drawing,
            (COALESCE(pl.actual_spare_status, '') = 'Fully ready'
              OR EXISTS (SELECT 1 FROM order_ready_lots fr WHERE fr.item_id = it.id AND fr.status = 'Fully ready')) AS spare_ready,
            COALESCE((SELECT sum(LEAST(lr.qty, (SELECT COALESCE(sum(la.qty), 0) FROM order_lot_assembly la
                                                 WHERE la.lot_row_id = lr.id AND la.assembled_date IS NOT NULL)))
                        FROM order_ready_lots lr WHERE lr.item_id = it.id AND lr.qty > 0), 0)::int AS assembled
       FROM orders o
       JOIN order_items it ON it.order_id = o.id
       LEFT JOIN order_planning pl ON pl.item_id = it.id
      WHERE NOT o.is_test
        AND COALESCE(o.dispatch_status, 'Pending') NOT IN ('Fully dispatch', 'Cancelled by client', 'Diverted', 'Hold')
        AND it.item_type IS DISTINCT FROM 'Spare'
      ORDER BY o.sl_no, it.seq`
  );
  const byId = new Map<string, Order>();
  for (const r of rows) {
    let o = byId.get(r.order_id);
    if (!o) {
      o = { id: r.order_id, so_no: r.so_no, client_name: r.client_name, bill_mode: r.bill_mode, ld: r.ld, due: r.due, ecs: [] };
      byId.set(r.order_id, o);
    }
    const spare = r.item_type === "Spare";
    o.ecs.push({
      id: r.ec_id,
      ec_no: r.ec_no || "(no EC No.)",
      ec_date: r.ec_date,
      item_type: r.item_type || "",
      model_no: r.model_no,
      internal_model: r.internal_model,
      quantity: Number(r.quantity) || 0,
      ready_qty: spare ? 0 : Number(r.assembled) || 0,
      spare_ready: spare && r.spare_ready,
      drawing_standard: spare ? null : gadStandardOf(r.part_drawing),
      part_items: spare
        ? partItemsOf(r.part_items).map((p) => ({ item_code: p.item_code.trim(), description: p.description, req_qty: Number(p.req_qty) || 0 }))
        : [],
    });
  }
  return [...byId.values()];
}
