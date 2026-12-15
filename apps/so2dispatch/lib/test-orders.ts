import "server-only";
import { query } from "@/lib/db";
import { isView360 } from "@/lib/roles";
import { seesTestOrders } from "@/lib/test-orders-shared";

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
