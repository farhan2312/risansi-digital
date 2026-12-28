"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { canSeeDispatchPlan, isCentral } from "@/lib/roles";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { getOrderLabel } from "@/lib/orders";
import { PUMP_LIKE } from "@/lib/order-schema";
import { DISPATCH_PLAN_NOTE_MAX, DISPATCH_PLAN_REMARKS, parseDispatchPlanRemarks } from "@/lib/dispatch-plan-remarks";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A change to the To Be Dispatch Date: the SO's (lot_no null) or a lot's. */
export type DispatchDateChange = { id: string; lot_no: number | null; prev_date: string | null; new_date: string | null; by: string | null; at: string };

/** Every change to the SO's To Be Dispatch Date and its lots', the latest first. */
export async function listDispatchDateHistoryAction(orderId: string): Promise<DispatchDateChange[]> {
  const user = await getCurrentUser();
  if (!user || !canSeeDispatchPlan(user.role) || !UUID_RE.test(orderId)) return [];
  const r = await query<DispatchDateChange>(
    `SELECT id, lot_no, to_char(prev_date, 'YYYY-MM-DD') AS prev_date, to_char(new_date, 'YYYY-MM-DD') AS new_date,
            changed_by_name AS by, to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
       FROM order_dispatch_date_history WHERE order_id = $1
      ORDER BY changed_at DESC`,
    [orderId]
  );
  return r.rows;
}

/** Central Visibility's To Be Dispatch Date on an SO (blank clears it). */
export async function setFinalDispatchTargetAction(orderId: string, date: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!isCentral(user.role)) return { ok: false, error: "Only Central Visibility sets the To Be Dispatch Date." };
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const day = (date ?? "").trim();
  if (day && !DAY_RE.test(day)) return { ok: false, error: "Enter a valid date." };
  const r = await query<{ prev: string | null }>(
    `WITH old AS (SELECT to_char(final_dispatch_target_date, 'YYYY-MM-DD') AS prev FROM orders WHERE id = $1)
     UPDATE orders SET final_dispatch_target_date = NULLIF($2, '')::date,
                       final_dispatch_target_by = $3, final_dispatch_target_at = now(), updated_at = now()
      WHERE id = $1
     RETURNING (SELECT prev FROM old)`,
    [orderId, day, user.full_name || user.email]
  );
  if (r.rows.length === 0) return { ok: false, error: "SO not found." };
  const prev = r.rows[0].prev;
  // Its history: each change, from what to what, by whom.
  if ((prev ?? "") !== day) {
    await query(
      `INSERT INTO order_dispatch_date_history (order_id, prev_date, new_date, changed_by, changed_by_name, changed_at)
       VALUES ($1, $2::date, NULLIF($3, '')::date, $4, $5, clock_timestamp())`,
      [orderId, prev, day, user.id, user.full_name || user.email]
    );
  }
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: (await getOrderLabel(orderId)) ?? orderId,
    details: `To Be Dispatch Date: ${prev ?? "—"} → ${day || "—"}`,
    subject: await subjectForOrder(orderId),
  });
  revalidatePath("/risansi/dispatch-plan");
  return { ok: true };
}

/**
 * Central Visibility's To Be Dispatch Date for one lot of an SO (the pump or
 * spare plan's lot n): kept on every EC's n-th lot row. Blank clears it: the
 * lot goes by the SO's date again.
 */
export async function setLotDispatchTargetAction(
  orderId: string,
  lotNo: number,
  spare: boolean,
  date: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!isCentral(user.role)) return { ok: false, error: "Only Central Visibility sets the To Be Dispatch Date." };
  if (!UUID_RE.test(orderId) || !Number.isInteger(lotNo) || lotNo < 1) return { ok: false, error: "Lot not found." };
  const day = (date ?? "").trim();
  if (day && !DAY_RE.test(day)) return { ok: false, error: "Enter a valid date." };
  const by = user.full_name || user.email;
  const r = await query<{ prev: string | null }>(
    `WITH lot AS (
       SELECT id, final_dispatch_target_date FROM (
         SELECT rl.id, rl.final_dispatch_target_date, row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq) AS n
           FROM order_ready_lots rl JOIN order_items it ON it.id = rl.item_id
          WHERE it.order_id = $1 AND it.item_type = ANY($2::text[])) x
        WHERE n = $3),
     old AS (SELECT to_char(min(final_dispatch_target_date), 'YYYY-MM-DD') AS prev FROM lot)
     UPDATE order_ready_lots rl
        SET final_dispatch_target_date = NULLIF($4, '')::date,
            final_dispatch_target_by = CASE WHEN $4 = '' THEN NULL ELSE $5 END
       FROM lot WHERE rl.id = lot.id
     RETURNING (SELECT prev FROM old)`,
    [orderId, spare ? ["Spare"] : PUMP_LIKE, lotNo, day, by]
  );
  if (r.rows.length === 0) return { ok: false, error: "Lot not found." };
  const prev = r.rows[0].prev;
  if ((prev ?? "") !== day) {
    await query(
      `INSERT INTO order_dispatch_date_history (order_id, lot_no, prev_date, new_date, changed_by, changed_by_name, changed_at)
       VALUES ($1, $2, $3::date, NULLIF($4, '')::date, $5, $6, clock_timestamp())`,
      [orderId, lotNo, prev, day, user.id, by]
    );
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: (await getOrderLabel(orderId)) ?? orderId,
      details: `To Be Dispatch Date, Lot ${lotNo}${spare ? " (spare)" : ""}: ${prev ?? "—"} → ${day || "— (SO's date)"}`,
      subject: await subjectForOrder(orderId),
    });
  }
  revalidatePath("/risansi/dispatch-plan");
  return { ok: true };
}

/** Central Visibility's Remarks on an SO on the Dispatch Plan: reasons from the list, and a note (none clears them). */
export async function setDispatchPlanRemarksAction(
  orderId: string,
  remarks: string[],
  note: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!isCentral(user.role)) return { ok: false, error: "Only Central Visibility sets the Dispatch Plan remarks." };
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const listed = new Set<string>(DISPATCH_PLAN_REMARKS);
  const picked = parseDispatchPlanRemarks((Array.isArray(remarks) ? remarks : []).filter((r) => typeof r === "string" && listed.has(r)).join(","));
  const text = String(note ?? "").trim();
  if (text.length > DISPATCH_PLAN_NOTE_MAX) return { ok: false, error: `The note is limited to ${DISPATCH_PLAN_NOTE_MAX} characters.` };
  const r = await query<{ prev: string | null; prev_note: string | null }>(
    `WITH old AS (SELECT dispatch_plan_remarks AS prev, dispatch_plan_note AS prev_note FROM orders WHERE id = $1)
     UPDATE orders SET dispatch_plan_remarks = NULLIF($2, ''), dispatch_plan_note = NULLIF($3, ''),
                       dispatch_plan_remarks_by = $4, dispatch_plan_remarks_at = now()
      WHERE id = $1
     RETURNING (SELECT prev FROM old), (SELECT prev_note FROM old)`,
    [orderId, picked.join(", "), text, user.full_name || user.email]
  );
  if (r.rows.length === 0) return { ok: false, error: "SO not found." };
  const before = [parseDispatchPlanRemarks(r.rows[0].prev).join(", "), r.rows[0].prev_note ?? ""].filter(Boolean).join(" · ") || "—";
  const after = [picked.join(", "), text].filter(Boolean).join(" · ") || "—";
  if (before !== after) {
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: (await getOrderLabel(orderId)) ?? orderId,
      details: `Dispatch Plan remarks: ${before} → ${after}`,
      subject: await subjectForOrder(orderId),
    });
  }
  revalidatePath("/risansi/dispatch-plan");
  return { ok: true };
}
