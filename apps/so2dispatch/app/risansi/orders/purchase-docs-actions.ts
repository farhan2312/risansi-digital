"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { canEditChild, isCentral } from "@/lib/roles";
import { PUMP_LIKE } from "@/lib/order-schema";
import { PURCHASE_DOC_TYPES } from "@/lib/purchase-docs";

/**
 * A pump EC's purchase documents: whether it needs any, and which. Central
 * Visibility sets them; Drawing can too, when the documents reach it
 * directly. The change history says who.
 */
export async function setEcPurchaseDocsAction(
  itemId: string,
  required: string,
  docs: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!isCentral(user.role) && !canEditChild(user.role, "order_drawing_revisions")) {
    return { ok: false, error: "Only Central Visibility and Drawing set an EC's purchase documents." };
  }
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return { ok: false, error: "EC not found." };
  const req = String(required ?? "").trim();
  if (req !== "" && req !== "Yes" && req !== "No") return { ok: false, error: "Choose Yes or No." };
  const picked = PURCHASE_DOC_TYPES.filter((d) => (Array.isArray(docs) ? docs : []).includes(d));
  if (req === "Yes" && picked.length === 0) return { ok: false, error: "Pick the documents needed." };
  const r = await query<{ ec_no: string | null; so_no: string | null; order_id: string }>(
    `UPDATE order_items it SET purchase_docs_required = NULLIF($2, ''), purchase_docs = NULLIF($3, '')
       FROM orders o
      WHERE it.id = $1 AND o.id = it.order_id AND it.item_type = ANY($4)
      RETURNING it.ec_no, o.so_no, o.id AS order_id`,
    [itemId, req, req === "Yes" ? picked.join(", ") : "", PUMP_LIKE]
  );
  const row = r.rows[0];
  if (!row) return { ok: false, error: "Purchase documents are for a pump EC." };
  const what = req === "Yes" ? picked.join(", ") : req === "No" ? "not required" : "cleared";
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: row.ec_no ?? "EC",
    details: `${row.ec_no ?? "EC"} of ${row.so_no ?? "SO"}: purchase docs ${what}`,
    subject: { orderId: row.order_id, soNo: row.so_no ?? "" },
  });
  for (const p of ["/risansi/departments/drawing", "/risansi/departments/purchase", "/risansi/orders"]) revalidatePath(p);
  return { ok: true };
}
