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
 * details pop-up, the SO Sent to PPC Date, its payment terms and its ECs. A
 * department's section of a test order stays read only, as does every real SO.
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
  as: "central_visibility" | "order_making" = "central_visibility"
): Promise<U> {
  if (!isView360(user.role) || !(await isTestOrder(orderId))) return user;
  return { ...user, role: as };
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
