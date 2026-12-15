"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { deleteDueTestOrders } from "@/lib/test-orders";
import { TEST_ORDER_HOURS } from "@/lib/test-orders-shared";

/** What Admin types to confirm the delete. */
const CONFIRM = "DELETE";

/**
 * Admin: delete every test order due for it (made more than 12 hours ago),
 * with its ECs and all on them. One audit line per order.
 */
export async function deleteDueTestOrdersAction(
  confirmText: string
): Promise<{ ok: true; deleted: number } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (user.role !== "admin") return { ok: false, error: "Only Admin deletes test orders." };
  if (String(confirmText ?? "").trim().toUpperCase() !== CONFIRM) return { ok: false, error: `Type ${CONFIRM} to confirm.` };
  try {
    const gone = await deleteDueTestOrders();
    for (const o of gone) {
      const label = o.so_no?.trim() || `#${o.sl_no}`;
      await logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.delete",
        category: "activity",
        target: label,
        details: `Deleted test order ${label}${o.created_by ? ` (made by ${o.created_by})` : ""}, over ${TEST_ORDER_HOURS} hours old`,
        subject: { orderId: o.id, soNo: o.so_no?.trim() || null },
      });
    }
    revalidatePath("/risansi/test-orders");
    revalidatePath("/risansi/orders");
    revalidatePath("/risansi/departments/order-making");
    return { ok: true, deleted: gone.length };
  } catch (error) {
    console.error("deleteDueTestOrdersAction failed:", error);
    return { ok: false, error: "Could not delete the test orders. Please try again." };
  }
}
