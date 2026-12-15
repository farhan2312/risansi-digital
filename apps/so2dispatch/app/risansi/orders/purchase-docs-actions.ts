"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { canEditChild, canViewAll, isCentral } from "@/lib/roles";
import { PUMP_LIKE } from "@/lib/order-schema";
import { isPurchaseDoc, purchaseDocsOf } from "@/lib/purchase-docs";
import { purchaseDocOptions } from "@/lib/purchase-docs-db";
import { asTesterOnItem } from "@/lib/test-orders";

/**
 * What an EC's purchase documents may be: its BOI items' Datasheet and
 * Drawing each, and anything already chosen (so it can still be unticked).
 */
export async function purchaseDocChoicesAction(itemId: string): Promise<{ ok: true; options: string[] } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!isCentral(user.role) && !canEditChild(user.role, "order_drawing_revisions") && !canViewAll(user.role)) {
    return { ok: false, error: "No access." };
  }
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return { ok: false, error: "EC not found." };
  const saved = await query<{ purchase_docs_required: string | null; purchase_docs: string | null }>(
    `SELECT purchase_docs_required, purchase_docs FROM order_items WHERE id = $1`,
    [itemId]
  );
  const options = await purchaseDocOptions(itemId);
  const chosen = saved.rows[0] ? purchaseDocsOf({ ...saved.rows[0], purchase_docs_required: "Yes" }) : [];
  return { ok: true, options: [...new Set([...options, ...chosen])] };
}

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
  const signedIn = await getCurrentUser();
  if (!signedIn) return { ok: false, error: "You are not signed in." };
  // 360° View: a test order's ECs, as Central Visibility (lib/test-orders).
  const user = await asTesterOnItem(signedIn, itemId);
  if (!isCentral(user.role) && !canEditChild(user.role, "order_drawing_revisions")) {
    return { ok: false, error: "Only Central Visibility and Drawing set an EC's purchase documents." };
  }
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return { ok: false, error: "EC not found." };
  const req = String(required ?? "").trim();
  if (req !== "" && req !== "Yes" && req !== "No") return { ok: false, error: "Choose Yes or No." };
  // Only what the EC's BOI items offer, or what was chosen before.
  const saved = await query<{ purchase_docs: string | null }>(`SELECT purchase_docs FROM order_items WHERE id = $1`, [itemId]);
  const allowed = new Set([
    ...(await purchaseDocOptions(itemId)),
    ...purchaseDocsOf({ purchase_docs_required: "Yes", purchase_docs: saved.rows[0]?.purchase_docs }),
  ]);
  const picked = [...new Set((Array.isArray(docs) ? docs : []).map((d) => String(d).trim()))].filter((d) => isPurchaseDoc(d) && allowed.has(d));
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
