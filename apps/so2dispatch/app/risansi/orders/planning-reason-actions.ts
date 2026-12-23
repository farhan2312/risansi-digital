"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { logAudit } from "@/lib/audit";
import { canEditSection } from "@/lib/roles";
import { spareEcSql } from "@/lib/dept-view";
import { READINESS_DELAY_REASONS, readinessDelayLabel, readinessOverSql } from "@/lib/spare-planning-rules";
import { PUMP_READINESS_DELAY_REASONS, pumpAwaitedLateSql, pumpReadinessOverSql } from "@/lib/pump-planning-rules";

/**
 * Planning's reason for a Pump SO still Date awaited 3 days after the SO Sent
 * to PPC Date, picked straight from the list: kept on the SO.
 */
export async function setAwaitedDelayReasonAction(orderId: string, reason: string, other: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_planning")) return { ok: false, error: "Only Planning gives this reason." };
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { ok: false, error: "SO not found." };
  const r = String(reason ?? "").trim();
  const o = String(other ?? "").trim().slice(0, 500);
  if (!(PUMP_READINESS_DELAY_REASONS as readonly string[]).includes(r)) return { ok: false, error: "Choose a reason." };
  if (r === "Other" && !o) return { ok: false, error: "Reason Other: say what it is." };
  const res = await query<{ so_no: string | null }>(
    `UPDATE orders o SET awaited_delay_reason = $2, awaited_delay_other = $3
      WHERE o.id = $1
        AND EXISTS (SELECT 1 FROM order_items it LEFT JOIN order_planning pl ON pl.item_id = it.id
                     WHERE it.order_id = o.id AND NOT (${spareEcSql("it", "o")}) AND ${pumpAwaitedLateSql("pl", "o")})
      RETURNING o.so_no`,
    [orderId, r, r === "Other" ? o : null]
  );
  if (res.rows.length === 0) return { ok: false, error: "This SO is not Date awaited past 3 days of the SO Sent to PPC Date." };
  const soNo = res.rows[0].so_no ?? "SO";
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: "Planning",
    details: `${soNo}: reason for no readiness date 3 days after PPC — ${readinessDelayLabel(r, o)}`,
    subject: { orderId, soNo },
  });
  revalidatePath("/risansi/departments/planning");
  return { ok: true };
}

/**
 * Planning's reason for a Spare SO's readiness date past 5 days of the SO
 * date, picked straight from the list (no SO edit): saved on each of its
 * Spare ECs still to be made ready whose date is past it.
 */
export async function setReadinessDelayReasonAction(
  orderId: string,
  reason: string,
  other: string,
  /** A Pump SO's: past 3 weeks (6 Non Standard), its own reasons. */
  kind: "spare" | "pump" = "spare"
): Promise<{ ok: true } | { ok: false; error: string }> {
  const pump = kind === "pump";
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_planning")) return { ok: false, error: "Only Planning gives this reason." };
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { ok: false, error: "SO not found." };
  const r = String(reason ?? "").trim();
  const o = String(other ?? "").trim().slice(0, 500);
  if (!((pump ? PUMP_READINESS_DELAY_REASONS : READINESS_DELAY_REASONS) as readonly string[]).includes(r)) return { ok: false, error: "Choose a reason." };
  if (r === "Other" && !o) return { ok: false, error: "Reason Other: say what it is." };
  const res = await query<{ ec_no: string | null; so_no: string | null }>(
    `UPDATE order_planning pl
        SET readiness_delay_reason = $2, readiness_delay_other = $3
       FROM order_items it JOIN orders o ON o.id = it.order_id
      WHERE pl.item_id = it.id AND it.order_id = $1
        AND ${pump ? `NOT (${spareEcSql("it", "o")}) AND ${pumpReadinessOverSql("pl", "o")}` : `${spareEcSql("it", "o")} AND ${readinessOverSql("pl", "o")}`}
      RETURNING it.ec_no, o.so_no`,
    [orderId, r, r === "Other" ? o : null]
  );
  if (res.rows.length === 0) return { ok: false, error: pump ? "No EC of this SO has its readiness date past its limit." : "No EC of this SO has its readiness date past 5 days." };
  const soNo = res.rows[0].so_no ?? "SO";
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: "Planning",
    details: `${soNo}: reason for readiness date ${pump ? "over its limit (3 weeks, 6 Non Standard)" : "over 5 days"} — ${readinessDelayLabel(r, o)} (${res.rows.length} EC${res.rows.length === 1 ? "" : "s"})`,
    subject: { orderId, soNo },
  });
  revalidatePath("/risansi/departments/planning");
  return { ok: true };
}
