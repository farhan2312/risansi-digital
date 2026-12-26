"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { getOrderLabel } from "@/lib/orders";
import { canEditChild } from "@/lib/roles";
import { normaliseDocLink } from "@/lib/drawing-docs";

export type PictureResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refresh(orderId?: string) {
  revalidatePath("/risansi/departments/assembly");
  revalidatePath("/risansi/departments/packing");
  revalidatePath("/risansi/departments/dispatch");
  revalidatePath("/risansi/orders");
  if (orderId) revalidatePath(`/risansi/orders/${orderId}`);
}

/**
 * Add the order's pictures to a packing slip: SharePoint links, one or several
 * at once (each on its own line). Whoever may edit packing slips may. A link the
 * slip already has is not added twice. A slip marked "Picture not needed" is
 * needed again once it has a picture.
 */
export async function addSlipPicturesAction(slipId: string, text: string): Promise<PictureResult> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_packing_slips", id: slipId });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_packing_slips")) return { ok: false, error: "Only Assembly & Packing can add the order's pictures." };
  if (!UUID_RE.test(slipId)) return { ok: false, error: "Packing slip not found." };
  const typed = String(text ?? "").split(/\s+/).filter(Boolean);
  if (typed.length === 0) return { ok: false, error: "Paste the SharePoint link." };
  const links: string[] = [];
  for (const raw of typed) {
    const link = normaliseDocLink(raw);
    if (!link) return { ok: false, error: `Not a web link: ${raw.slice(0, 60)}` };
    links.push(link);
  }
  let orderId: string | undefined;
  try {
    orderId = (await query<{ order_id: string }>(`SELECT order_id FROM order_packing_slips WHERE id = $1`, [slipId])).rows[0]?.order_id;
    if (!orderId) return { ok: false, error: "Packing slip not found." };
    await query(
      `INSERT INTO order_picture_links (packing_slip_id, link, added_by)
       SELECT $1, l, $3 FROM unnest($2::text[]) AS l
       ON CONFLICT (packing_slip_id, link) DO NOTHING`,
      [slipId, links, user.id]
    );
    await query(`UPDATE order_packing_slips SET picture_not_needed = false WHERE id = $1 AND picture_not_needed`, [slipId]);
  } catch (error) {
    console.error("addSlipPicturesAction failed:", error);
    return { ok: false, error: "Could not save the links." };
  }
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: (await getOrderLabel(orderId)) ?? orderId,
    details: `Added ${links.length} order picture link${links.length === 1 ? "" : "s"}`,
    subject: await subjectForOrder(orderId),
  });
  refresh(orderId);
  return { ok: true };
}

/**
 * Mark a packing slip's order pictures not needed, or needed again. A slip
 * marked so is not counted in Packing's "Slip without picture". Only a slip
 * without pictures can be marked.
 */
export async function setSlipPictureNotNeededAction(slipId: string, notNeeded: boolean): Promise<PictureResult> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_packing_slips", id: slipId });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_packing_slips")) return { ok: false, error: "Only Assembly & Packing can say a picture is not needed." };
  if (!UUID_RE.test(slipId)) return { ok: false, error: "Packing slip not found." };
  let row: { order_id: string; packing_slip_no: string | null } | undefined;
  try {
    row = (
      await query<{ order_id: string; packing_slip_no: string | null }>(
        `UPDATE order_packing_slips ps SET picture_not_needed = $2
          WHERE ps.id = $1
            AND ($2 = false OR NOT EXISTS (SELECT 1 FROM order_picture_links pl WHERE pl.packing_slip_id = ps.id))
          RETURNING ps.order_id, ps.packing_slip_no`,
        [slipId, !!notNeeded]
      )
    ).rows[0];
  } catch (error) {
    console.error("setSlipPictureNotNeededAction failed:", error);
    return { ok: false, error: "Could not save." };
  }
  if (!row) return { ok: false, error: notNeeded ? "This slip has pictures: remove them first." : "Packing slip not found." };
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: (await getOrderLabel(row.order_id)) ?? row.order_id,
    details: `Packing slip ${row.packing_slip_no?.trim() || "(blank)"}: order picture ${notNeeded ? "not needed" : "needed again"}`,
    subject: await subjectForOrder(row.order_id),
  });
  refresh(row.order_id);
  return { ok: true };
}

/** Take one of a packing slip's picture links off. */
export async function removeSlipPictureAction(id: string): Promise<PictureResult> {
  const user = await asTesterAdmin(await getCurrentUser(), { table: "order_picture_links", id });
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_packing_slips")) return { ok: false, error: "Only Assembly & Packing can remove the order's pictures." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Link not found." };
  let orderId: string | undefined;
  let link: string | undefined;
  try {
    const gone = await query<{ order_id: string; link: string }>(
      `DELETE FROM order_picture_links pl USING order_packing_slips ps
        WHERE pl.id = $1 AND ps.id = pl.packing_slip_id
        RETURNING ps.order_id, pl.link`,
      [id]
    );
    orderId = gone.rows[0]?.order_id;
    link = gone.rows[0]?.link;
  } catch (error) {
    console.error("removeSlipPictureAction failed:", error);
    return { ok: false, error: "Could not remove the link." };
  }
  if (orderId) {
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: (await getOrderLabel(orderId)) ?? orderId,
      details: `Removed an order picture link: ${link}`,
      subject: await subjectForOrder(orderId),
    });
  }
  refresh(orderId);
  return { ok: true };
}
