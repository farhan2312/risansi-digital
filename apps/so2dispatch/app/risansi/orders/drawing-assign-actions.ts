"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { canEditChild } from "@/lib/roles";
import { assignDrawing } from "@/lib/drawing-assignment";
import { DRAWING_ROLES, type DrawingRole } from "@/lib/drawing-assignee-keys";
import { logAudit } from "@/lib/audit";

/**
 * Assign an SO to a Drawing member (or, with null, take it off them) — to do
 * its drawings, or (checker) to check them.
 * Drawing, Central Visibility and Admin — whoever edits Drawing's work.
 */
export async function assignDrawingAction(
  orderId: string,
  assigneeId: string | null,
  role: DrawingRole = "assignee"
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!DRAWING_ROLES.includes(role)) return { ok: false, error: "Unknown assignment." };
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_drawing_revisions")) {
    return { ok: false, error: "You don't have permission to assign Drawing's SOs." };
  }
  const res = await assignDrawing(orderId, assigneeId || null, { id: user.id, name: user.full_name }, role);
  const what = role === "checker" ? "checking of the drawings" : "Drawing";
  if (!res.ok) return res;
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: role === "checker" ? "Drawing checker" : "Drawing assignment",
    details: res.assigneeName ? `Assigned ${what} of ${res.label} to ${res.assigneeName}` : `Unassigned ${what} of ${res.label}`,
    subject: { orderId, soNo: res.label },
  });
  revalidatePath("/risansi/departments/drawing");
  return { ok: true };
}
