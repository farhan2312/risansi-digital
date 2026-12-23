"use server";

import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { canEditChild, canEditSection } from "@/lib/roles";
import { logAudit } from "@/lib/audit";
import { getOrderLabel } from "@/lib/orders";
import { savePaymentReminderRemarks } from "@/lib/payment-reminders";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Proforma Invoice (or Accounts) writes the payment follow-up remark on an overdue PI. */
export async function savePaymentReminderRemarksAction(
  piId: string,
  remarks: string
): Promise<{ ok: true; remarks_by: string; remarks_at: string } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_billing_docs", id: piId });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_billing_docs") && !canEditSection(user.role, "order_accounts")) {
    return { ok: false, error: "Only Proforma Invoice or Accounts can add remarks." };
  }
  if (!UUID_RE.test(piId)) return { ok: false, error: "PI not found." };
  const text = (remarks ?? "").trim().slice(0, 1000);
  const by = user.full_name?.trim() || user.email;
  const saved = await savePaymentReminderRemarks(piId, text, by);
  if (!saved) return { ok: false, error: "PI not found." };
  if (saved.before !== text) {
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Proforma Invoice",
      details: `PI ${saved.pi_no || "—"} payment remarks: ${saved.before || "—"} → ${text || "—"}`,
      subject: { orderId: saved.order_id, soNo: (await getOrderLabel(saved.order_id)) ?? saved.order_id },
    });
  }
  return { ok: true, remarks_by: text ? by : "", remarks_at: saved.remarks_at };
}
