import "server-only";
import { query, withTransaction } from "@/lib/db";
import { isView360 } from "@/lib/roles";
import { seesTestOrders, TEST_ORDER_HOURS } from "@/lib/test-orders-shared";

/**
 * Test orders — the server part. The pure part (prefix, 12 hours, who sees
 * them) is lib/test-orders-shared.ts.
 *
 * A 360° View account reads every SO and changes none — except the test
 * orders, which it makes. On one of those it works as Central Visibility
 * does, but only on the SO's own forms: Order Making's three steps, the Order
 * details pop-up, the SO Sent to PPC Date, its payment terms and its ECs.
 * Every department's part of a test order it works as Admin does
 * (asTesterAdmin), from a department page's Test SOs switch, to learn each
 * department's work. Every real SO stays read only.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Is this SO a test order? */
export async function isTestOrder(orderId: string | null | undefined): Promise<boolean> {
  if (!orderId || !UUID_RE.test(orderId)) return false;
  const r = await query<{ t: boolean }>(`SELECT is_test AS t FROM orders WHERE id = $1`, [orderId]);
  return !!r.rows[0]?.t;
}

/** The SO an EC belongs to. */
export async function orderOfItem(itemId: string | null | undefined): Promise<string | null> {
  if (!itemId || !UUID_RE.test(itemId)) return null;
  const r = await query<{ order_id: string }>(`SELECT order_id FROM order_items WHERE id = $1`, [itemId]);
  return r.rows[0]?.order_id ?? null;
}

/**
 * The user as they act on this SO: a 360° View account on a test order acts
 * as Central Visibility or Order Making PO (only where a caller asks — the
 * SO's own forms and its ECs); anyone else, or any other SO, as themselves.
 */
export async function asTester<U extends { role: string }>(
  user: U,
  orderId: string | null | undefined,
  as: "central_visibility" | "order_making" | "admin" = "central_visibility"
): Promise<U> {
  if (!isView360(user.role) || !(await isTestOrder(orderId))) return user;
  return { ...user, role: as };
}

/** The SO of a row of each order table a 360° View action may name ($1: the row's id). */
const ON_ORDER = (t: string) => `SELECT order_id::text AS id FROM ${t} WHERE id = $1`;
const ON_EC = (t: string) => `SELECT it.order_id::text AS id FROM ${t} x JOIN order_items it ON it.id = x.item_id WHERE x.id = $1`;
const ROW_ORDER_SQL = {
  order_payment_terms: ON_ORDER("order_payment_terms"),
  order_billing_docs: ON_ORDER("order_billing_docs"),
  order_invoices: ON_ORDER("order_invoices"),
  order_packing_slips: ON_ORDER("order_packing_slips"),
  order_lots: ON_EC("order_lots"),
  order_boi_items: ON_EC("order_boi_items"),
  order_drawing_revisions: ON_EC("order_drawing_revisions"),
  order_drawing_documents: ON_EC("order_drawing_documents"),
  order_ready_lots: ON_EC("order_ready_lots"),
  order_lot_assembly: ON_EC("order_lot_assembly"),
  order_part_drawings: ON_EC("order_part_drawings"),
  order_qc_documents: ON_EC("order_qc_documents"),
  order_qc_requirement_documents: ON_EC("order_qc_requirement_documents"),
  order_picture_links: `SELECT COALESCE(ps.order_id, iv.order_id)::text AS id
                          FROM order_picture_links pl
                          LEFT JOIN order_packing_slips ps ON ps.id = pl.packing_slip_id
                          LEFT JOIN order_invoices iv ON iv.id = pl.invoice_id
                         WHERE pl.id = $1`,
} as const;
export type TesterTable = keyof typeof ROW_ORDER_SQL;

/** What a 360° View action names: the SO's or an EC's id, or a row of an order table. */
export type TesterRef = string | { table: TesterTable; id: string } | null | undefined;

/** The SO a TesterRef is on, if any. */
async function orderOfRef(ref: TesterRef): Promise<string | null> {
  if (!ref) return null;
  if (typeof ref === "string") {
    if (!UUID_RE.test(ref)) return null;
    const r = await query<{ id: string }>(
      `SELECT id::text AS id FROM orders WHERE id = $1
       UNION ALL
       SELECT order_id::text FROM order_items WHERE id = $1
       LIMIT 1`,
      [ref]
    );
    return r.rows[0]?.id ?? null;
  }
  const sql = ROW_ORDER_SQL[ref.table];
  if (!sql || !UUID_RE.test(ref.id)) return null;
  const r = await query<{ id: string | null }>(sql, [ref.id]);
  return r.rows[0]?.id ?? null;
}

/**
 * The user as they act on what `ref` names: a 360° View account on a test
 * order works it as Admin does — every department's part, to learn it (the
 * department pages' Test SOs switch lists them). Anyone else, a real SO, or
 * nothing named: the user as they are.
 */
export async function asTesterAdmin<U extends { role: string }>(user: U | null, ref: TesterRef): Promise<U | null> {
  if (!user || !isView360(user.role)) return user;
  const orderId = await orderOfRef(ref);
  return orderId ? asTester(user, orderId, "admin") : user;
}

/** The same, for an EC's own form: by the SO it belongs to. */
export async function asTesterOnItem<U extends { role: string }>(
  user: U,
  itemId: string | null | undefined,
  as: "central_visibility" | "order_making" = "central_visibility"
): Promise<U> {
  if (!isView360(user.role)) return user;
  return asTester(user, await orderOfItem(itemId), as);
}

/**
 * SQL that leaves test orders out for anyone who does not see them, over the
 * orders table at `alias` (e.g. "o"): "" for Admin and 360° View.
 */
export function hideTestOrders(role: string | null | undefined, alias = "o"): string {
  return role && seesTestOrders(role) ? "" : ` AND NOT ${alias}.is_test`;
}

/** A test order, as Admin's Test Orders page lists it. */
export type TestOrderRow = {
  id: string;
  sl_no: number;
  so_no: string | null;
  client_name: string | null;
  order_type: string | null;
  created_at: string;
  created_by: string | null;
  ec_count: number;
  /** SO Sent to PPC Date (YYYY-MM-DD), once given. */
  ppc_date: string | null;
};

/** Every test order, oldest first — the first due for delete at the top. */
export async function listTestOrders(): Promise<TestOrderRow[]> {
  const r = await query<TestOrderRow>(
    `SELECT o.id, o.sl_no::int AS sl_no, o.so_no, o.client_name, o.order_type,
            o.created_at::text AS created_at,
            COALESCE(NULLIF(btrim(u.full_name), ''), u.email) AS created_by,
            (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id) AS ec_count,
            to_char(o.so_handover_date, 'YYYY-MM-DD') AS ppc_date
       FROM orders o
       LEFT JOIN users u ON u.id = o.test_created_by
      WHERE o.is_test
      ORDER BY o.created_at, o.sl_no`
  );
  return r.rows;
}

/**
 * Delete every test order made more than TEST_ORDER_HOURS ago, with its ECs
 * and everything on them (the same cascade as an SO's own delete). Real SOs'
 * Sl. Nos. do not move: test orders are numbered apart. Returns what went.
 */
export async function deleteDueTestOrders(): Promise<{ id: string; sl_no: number; so_no: string | null; created_by: string | null }[]> {
  return withTransaction(async (client) => {
    // The same lock an SO's create and delete take on the Sl. Nos.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('orders.sl_no'))");
    const r = await client.query<{ id: string; sl_no: number; so_no: string | null; created_by: string | null }>(
      `DELETE FROM orders o
        WHERE o.is_test AND o.created_at <= now() - make_interval(hours => $1)
        RETURNING o.id, o.sl_no::int AS sl_no, o.so_no,
                  (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), u.email) FROM users u WHERE u.id = o.test_created_by) AS created_by`,
      [TEST_ORDER_HOURS]
    );
    return r.rows;
  });
}
