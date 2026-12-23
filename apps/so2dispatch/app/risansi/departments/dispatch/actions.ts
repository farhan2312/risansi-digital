"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { isCentral } from "@/lib/roles";
import { logAudit } from "@/lib/audit";
import { getOrderLabel } from "@/lib/orders";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Dispatch marks an SO For stock (its material kept in stock, not sent), with
 * remarks — or clears the mark. A flag only: Bill Mode and billing stay.
 */
export async function setDispatchForStockAction(
  orderId: string,
  forStock: boolean,
  remarks: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (user.role !== "dispatch" && !isCentral(user.role)) {
    return { ok: false, error: "Only Dispatch or Central Visibility can mark an SO for stock." };
  }
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const why = (remarks ?? "").trim().slice(0, 1000);
  const by = user.full_name?.trim() || user.email;
  const r = await query<{ before: string | null }>(
    `UPDATE orders o
        SET dispatch_for_stock = CASE WHEN $2 THEN 'Yes' END,
            dispatch_for_stock_remarks = CASE WHEN $2 THEN NULLIF($3, '') END,
            dispatch_for_stock_by = CASE WHEN $2 THEN $4 END,
            dispatch_for_stock_at = CASE WHEN $2 THEN now() END
       FROM orders old
      WHERE o.id = $1 AND old.id = o.id
      RETURNING old.dispatch_for_stock AS before`,
    [orderId, forStock, why, by]
  );
  if (!r.rowCount) return { ok: false, error: "SO not found." };
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: "Dispatch",
    details: forStock ? `Marked for stock${why ? `: ${why}` : ""}` : r.rows[0].before ? "Stock mark removed" : "Stock mark cleared",
    subject: { orderId, soNo: (await getOrderLabel(orderId)) ?? orderId },
  });
  revalidatePath("/risansi/departments/dispatch");
  return { ok: true };
}
